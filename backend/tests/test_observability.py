"""In-memory privacy/regression checks; no external collector is used."""

import logging
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
from opentelemetry.trace import StatusCode
from pydantic import ValidationError

from app.core.config import Settings
from app.core.logging import TraceCorrelation
from app.core.observability import (
    LogEvent,
    Telemetry,
    TelemetryMiddleware,
    create_telemetry,
    log_event,
    observed,
)
from tests.auth_helpers import device_connect
from tests.api.test_server_exploration import device, ready


@pytest.fixture
def telemetry(monkeypatch):
    spans = InMemorySpanExporter()
    traces = TracerProvider(shutdown_on_exit=False)
    traces.add_span_processor(SimpleSpanProcessor(spans))
    reader = InMemoryMetricReader()
    runtime = Telemetry(
        traces, MeterProvider(metric_readers=[reader], shutdown_on_exit=False)
    )
    monkeypatch.setattr("app.main.create_telemetry", lambda _: runtime)
    yield runtime, spans, reader
    runtime.shutdown()


@pytest.fixture
def observed_client(telemetry, client):
    return client


def points(reader):
    data = reader.get_metrics_data()
    return [
        (metric.name, point)
        for resource in data.resource_metrics
        for scope in resource.scope_metrics
        for metric in scope.metrics
        for point in metric.data.data_points
    ]


def test_disabled_has_no_exporters_or_worker_threads():
    assert (
        create_telemetry(
            Settings(_env_file=None, otel_enabled=False, otel_logs_enabled=True)
        )
        is None
    )


def test_disabled_middleware_passes_requests_without_a_provider():
    app = FastAPI()
    app.add_middleware(TelemetryMiddleware)

    @app.get("/ping")
    @observed("test.disabled")
    def ping():
        return {"ok": True}

    with TestClient(app) as client:
        assert client.get("/ping").json() == {"ok": True}
    assert not hasattr(app.state, "telemetry")


def test_lifespan_restarts_create_and_close_app_owned_providers(session, monkeypatch):
    from opentelemetry import trace
    from app.main import app

    original = trace.get_tracer_provider()
    created = []

    def factory(_):
        runtime = Telemetry(
            TracerProvider(shutdown_on_exit=False),
            MeterProvider(shutdown_on_exit=False),
        )
        created.append(runtime)
        return runtime

    monkeypatch.setattr("app.main.create_telemetry", factory)
    for _ in range(2):
        with TestClient(app) as client:
            assert client.get("/").status_code == 200
            assert app.state.telemetry is created[-1]
        assert app.state.telemetry is None and created[-1]._closed
    assert len(created) == 2 and created[0] is not created[1]
    assert trace.get_tracer_provider() is original


@pytest.mark.parametrize(
    "endpoint",
    [
        "",
        "grpc://collector:4317",
        "http://user:password@collector",
        "http://collector?token=secret",
        "http://collector/#secret",
    ],
)
def test_invalid_enabled_configuration_is_rejected(endpoint):
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None, otel_enabled=True, otel_exporter_otlp_endpoint=endpoint
        )


def test_http_uses_route_templates_and_only_traceparent(telemetry, observed_client):
    _, exporter, reader = telemetry
    exporter.clear()
    response = observed_client.get(
        "/api/v1/computers/9283?token=private-query",
        headers={
            "Authorization": "Bearer private-credential",
            "X-Private-Header": "private-header",
            "traceparent": "00-11111111111111111111111111111111-2222222222222222-01",
            "tracestate": "vendor=private-state",
            "baggage": "secret=private-baggage",
        },
    )
    assert response.status_code == 404
    spans = exporter.get_finished_spans()
    request = next(
        span for span in spans if span.name == "GET /api/v1/computers/{computer_id}"
    )
    assert request.parent.span_id == int("2222222222222222", 16)
    assert request.context.trace_id == int("1" * 32, 16)
    assert not request.context.trace_state
    assert request.attributes["http.response.status_code"] == 404
    assert request.status.status_code != StatusCode.ERROR
    exporter.clear()
    assert observed_client.get("/").status_code == 200
    assert (
        next(
            span for span in exporter.get_finished_spans() if span.name == "GET /"
        ).parent
        is None
    )
    metric_points = points(reader)
    exported = repr(
        [(span.name, dict(span.attributes), span.events) for span in spans]
        + [(name, point.attributes) for name, point in metric_points]
        + [
            exemplar.filtered_attributes
            for _, point in metric_points
            for exemplar in point.exemplars
        ]
    )
    for secret in (
        "9283",
        "private-query",
        "private-credential",
        "private-header",
        "private-state",
        "private-baggage",
    ):
        assert secret not in exported
    assert any(name == "http.server.request.duration" for name, _ in metric_points)


def test_unmatched_paths_do_not_create_high_cardinality(telemetry, observed_client):
    _, exporter, reader = telemetry
    exporter.clear()
    for path in ("sensitive-one", "sensitive-two"):
        assert observed_client.get("/not-found/" + path).status_code == 404
    assert [span.name for span in exporter.get_finished_spans()] == [
        "GET unmatched",
        "GET unmatched",
    ]
    assert all("sensitive" not in repr(point.attributes) for _, point in points(reader))


def test_exploration_threadpool_spans_keep_request_parent(
    telemetry, observed_client, session
):
    _, exporter, _ = telemetry
    headers = device(session)
    exporter.clear()
    ready(observed_client, headers)
    spans = exporter.get_finished_spans()
    requests = {
        span.context.span_id
        for span in spans
        if span.name == "POST /api/v1/device/exploration"
    }
    operations = [span for span in spans if span.name == "exploration.control"]
    assert len(operations) == 2
    assert all(span.parent.span_id in requests for span in operations)
    assert any(span.name == "exploration.plan" for span in spans)
    assert all("exploration-test-secret" not in repr(span.attributes) for span in spans)


def test_websocket_counts_frames_without_recording_payloads(telemetry, observed_client):
    _, exporter, reader = telemetry
    exporter.clear()
    with device_connect(observed_client, 123) as socket:
        socket.send_json(
            {
                "message": "register",
                "data": {
                    "x": 0,
                    "y": 63,
                    "z": 0,
                    "direction": "north",
                    "label": "private-turtle-name",
                },
            }
        )
        assert socket.receive_json()["message"] == "registered"
        assert any(
            span.name == "websocket.connect /computer/ws"
            for span in exporter.get_finished_spans()
        ), "Handshake must end while the connection is still open"
    observed_client.get("/")  # Synchronize with connection teardown.
    spans = exporter.get_finished_spans()
    assert any(span.name == "websocket.connect /computer/ws" for span in spans)
    assert not any(span.name.startswith("telemetry.") for span in spans)
    assert any(
        name == "controller.operation.duration"
        and point.attributes["operation"] == "telemetry.computer.update"
        for name, point in points(reader)
    )
    assert all(
        "private-turtle-name" not in repr((span.attributes, span.events))
        for span in spans
    )
    messages = [
        point
        for name, point in points(reader)
        if name == "controller.websocket.messages"
    ]
    assert any(
        point.attributes["direction"] == "receive" and point.value >= 1
        for point in messages
    )
    assert any(
        point.attributes["direction"] == "send" and point.value >= 1
        for point in messages
    )
    active = [
        point for name, point in points(reader) if name == "controller.websocket.active"
    ]
    assert sum(point.value for point in active) == 0


def test_errors_do_not_export_messages_stacktraces_or_bodies(telemetry):
    runtime, exporter, _ = telemetry
    app = FastAPI()
    app.state.telemetry = runtime
    app.add_middleware(TelemetryMiddleware)

    @app.post("/fail")
    @observed("test.failure")
    def fail():
        raise RuntimeError("private-exception-secret")

    @app.get("/reject")
    @observed("test.rejection")
    def reject():
        raise HTTPException(403, "private-rejection-secret")

    with TestClient(app, raise_server_exceptions=False) as client:
        assert (
            client.post(
                "/fail?password=private-query", json={"password": "private-body"}
            ).status_code
            == 500
        )
        assert client.get("/reject").status_code == 403
    spans = exporter.get_finished_spans()
    assert all(not span.events and not span.status.description for span in spans)
    assert all("private-" not in repr((span.name, span.attributes)) for span in spans)
    assert (
        next(span for span in spans if span.name == "test.failure").status.status_code
        == StatusCode.ERROR
    )
    assert (
        next(span for span in spans if span.name == "test.rejection").attributes[
            "controller.outcome"
        ]
        == "rejected"
    )


def test_logging_correlates_only_ids(telemetry):
    runtime, _, _ = telemetry
    record = logging.LogRecord("app.test", logging.INFO, "", 0, "A local log", (), None)
    correlation = TraceCorrelation()
    with runtime.tracer.start_as_current_span("local") as span:
        assert correlation.filter(record)
        assert record.trace_id == format(span.get_span_context().trace_id, "032x")
        assert record.span_id == format(span.get_span_context().span_id, "016x")
        assert record.getMessage() == "A local log"
    correlation.filter(record)
    assert record.trace_id == record.span_id == "-"


@pytest.mark.parametrize(
    "collector_status, logs_enabled", [(200, False), (200, True), (503, True)]
)
def test_real_otlp_http_exports_enabled_signals_on_shutdown(
    collector_status, logs_enabled
):
    # A private localhost receiver verifies wire format/auth/flush, not an external service.
    received = []

    class Receiver(BaseHTTPRequestHandler):
        def do_POST(self):
            received.append(
                (
                    self.path,
                    self.headers.get("Authorization"),
                    self.rfile.read(int(self.headers["Content-Length"])),
                )
            )
            self.send_response(collector_status)
            self.send_header("Content-Length", "0")
            self.end_headers()

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Receiver)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    runtime = create_telemetry(
        Settings(
            _env_file=None,
            otel_enabled=True,
            otel_logs_enabled=logs_enabled,
            otel_exporter_otlp_endpoint=f"http://127.0.0.1:{server.server_port}",
            otel_exporter_otlp_headers="Authorization=Bearer%20collector-secret",
            otel_traces_sampler_arg=1,
            otel_exporter_otlp_timeout=0.1,
        )
    )
    try:
        app = FastAPI()
        app.state.telemetry = runtime
        app.add_middleware(TelemetryMiddleware)

        @app.get("/ping")
        def ping():
            log_event(LogEvent.OIDC_VERIFICATION_FAILED)
            return {"ok": True}

        with TestClient(app) as client:
            trace_id = "1" * 32
            response = client.get(
                "/ping?secret=do-not-export",
                headers={"traceparent": f"00-{trace_id}-{'2' * 16}-01"},
            )
            assert response.status_code == 200
            runtime.tracer_provider.force_flush(timeout_millis=2000)
            assert client.get("/ping").status_code == 200
        runtime.shutdown()
        from opentelemetry.proto.collector.logs.v1.logs_service_pb2 import (
            ExportLogsServiceRequest,
        )
        from opentelemetry.proto.collector.metrics.v1.metrics_service_pb2 import (
            ExportMetricsServiceRequest,
        )
        from opentelemetry.proto.collector.trace.v1.trace_service_pb2 import (
            ExportTraceServiceRequest,
        )

        decoders = {
            "/v1/traces": ExportTraceServiceRequest,
            "/v1/metrics": ExportMetricsServiceRequest,
        }
        logged_trace_ids = set()
        if logs_enabled:
            decoders["/v1/logs"] = ExportLogsServiceRequest
        assert {path for path, _, _ in received} == set(decoders)
        for path, authorization, body in received:
            assert authorization == "Bearer collector-secret"
            message = decoders[path].FromString(body)
            decoded = str(message)
            assert "do-not-export" not in decoded and "collector-secret" not in decoded
            assert "cc-controller-backend" in decoded
            if path == "/v1/metrics":
                durations = [
                    metric
                    for resource in message.resource_metrics
                    for scope in resource.scope_metrics
                    for metric in scope.metrics
                    if metric.name == "http.server.request.duration"
                ]
                assert durations[0].histogram.data_points[0].explicit_bounds[0] == 0.001
            if path == "/v1/logs":
                for resource in message.resource_logs:
                    for scope in resource.scope_logs:
                        for record in scope.log_records:
                            assert (
                                record.body.string_value == "oidc.verification_failed"
                            )
                            assert record.event_name == record.body.string_value
                            assert record.severity_text == "WARN"
                            assert record.span_id and not record.attributes
                            logged_trace_ids.add(record.trace_id.hex())
        if logs_enabled:
            assert trace_id in logged_trace_ids
    finally:
        runtime.shutdown()
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
