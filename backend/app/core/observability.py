"""Opt-in, allowlisted telemetry. Never record payloads, headers, SQL or exceptions."""

from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from enum import StrEnum
from functools import wraps
from inspect import iscoroutinefunction
from time import perf_counter
from urllib.parse import unquote

from opentelemetry import trace
from opentelemetry._logs import SeverityNumber
from opentelemetry.trace import SpanKind, StatusCode
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk.metrics.view import ExplicitBucketHistogramAggregation, View
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.sdk.trace.sampling import ParentBased, TraceIdRatioBased

_current: ContextVar["Telemetry | None"] = ContextVar(
    "controller_telemetry", default=None
)
_propagator = TraceContextTextMapPropagator()


class LogEvent(StrEnum):
    CONTROLLER_READY = "controller.ready"
    OIDC_LINKED = "oidc.linked"
    OIDC_LOGIN = "oidc.login"
    OIDC_VERIFICATION_FAILED = "oidc.verification_failed"


class Telemetry:
    """App-owned providers, not process globals (safe across lifespan restarts)."""

    def __init__(self, tracer_provider, meter_provider, logger_provider=None):
        self._closed = False
        self.tracer_provider = tracer_provider
        self.meter_provider = meter_provider
        self.logger_provider = logger_provider
        self._event_logger = (
            logger_provider.get_logger("cc-controller") if logger_provider else None
        )
        self.tracer = tracer_provider.get_tracer("cc-controller")
        meter = meter_provider.get_meter("cc-controller")
        self.http_requests = meter.create_counter(
            "http.server.requests", unit="{request}"
        )
        self.http_duration = meter.create_histogram(
            "http.server.request.duration", unit="s"
        )
        self.http_active = meter.create_up_down_counter(
            "http.server.active_requests", unit="{request}"
        )
        self.ws_active = meter.create_up_down_counter(
            "controller.websocket.active", unit="{connection}"
        )
        self.ws_connections = meter.create_counter(
            "controller.websocket.connections", unit="{connection}"
        )
        self.ws_messages = meter.create_counter(
            "controller.websocket.messages", unit="{message}"
        )
        self.operation_duration = meter.create_histogram(
            "controller.operation.duration", unit="s"
        )

    @contextmanager
    def operation(self, name, *, trace_span=True):
        started, outcome = perf_counter(), "ok"
        context = (
            self.tracer.start_as_current_span(
                name, record_exception=False, set_status_on_exception=False
            )
            if trace_span
            else nullcontext(trace.INVALID_SPAN)
        )
        with context as span:
            try:
                yield
            except BaseException as error:
                status = getattr(error, "status_code", 500)
                outcome = (
                    "rejected" if isinstance(status, int) and status < 500 else "error"
                )
                if outcome == "error":
                    span.set_status(StatusCode.ERROR)
                raise
            finally:
                span.set_attribute("controller.outcome", outcome)
                self.operation_duration.record(
                    perf_counter() - started, {"operation": name, "outcome": outcome}
                )

    def shutdown(self):
        if self._closed:
            return
        self._closed = True
        try:
            if self.logger_provider is not None:
                self.logger_provider.shutdown()
        finally:
            try:
                self.tracer_provider.shutdown()
            finally:
                self.meter_provider.shutdown(timeout_millis=5000)

    def log_event(self, event: LogEvent):
        """Export a fixed event with its current span context and no request data."""
        if self._event_logger is None:
            return
        severity = (
            SeverityNumber.WARN
            if event is LogEvent.OIDC_VERIFICATION_FAILED
            else SeverityNumber.INFO
        )
        self._event_logger.emit(
            body=event.value,
            event_name=event.value,
            severity_number=severity,
            severity_text=severity.name,
        )


def create_telemetry(settings):
    if not settings.otel_enabled:
        return None
    # Lazy imports: the disabled path creates no exporters or worker threads.
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.exporter.otlp.proto.http.metric_exporter import (
        OTLPMetricExporter,
    )

    resource = Resource(
        {
            "service.name": settings.otel_service_name,
            "service.version": settings.app_version,
        }
    )
    endpoint = settings.otel_exporter_otlp_endpoint.rstrip("/")
    headers = {}
    for entry in settings.otel_exporter_otlp_headers.get_secret_value().split(","):
        if entry.strip():
            key, separator, value = entry.partition("=")
            if not separator or not key.strip():
                raise ValueError(
                    "OTEL_EXPORTER_OTLP_HEADERS must contain comma-separated name=value pairs"
                )
            headers[unquote(key.strip())] = unquote(value.strip())
    timeout = settings.otel_exporter_otlp_timeout
    traces = TracerProvider(
        resource=resource,
        sampler=ParentBased(TraceIdRatioBased(settings.otel_traces_sampler_arg)),
        shutdown_on_exit=False,
    )
    traces.add_span_processor(
        BatchSpanProcessor(
            OTLPSpanExporter(
                endpoint=endpoint + "/v1/traces", headers=headers, timeout=timeout
            ),
            max_queue_size=512,
            max_export_batch_size=128,
            export_timeout_millis=int(timeout * 1000),
        )
    )
    reader = PeriodicExportingMetricReader(
        OTLPMetricExporter(
            endpoint=endpoint + "/v1/metrics", headers=headers, timeout=timeout
        ),
        export_interval_millis=settings.otel_metric_export_interval_ms,
        export_timeout_millis=timeout * 1000,
    )
    metrics = MeterProvider(
        resource=resource,
        metric_readers=[reader],
        shutdown_on_exit=False,
        views=[
            View(
                instrument_name=name,
                aggregation=ExplicitBucketHistogramAggregation(
                    boundaries=(
                        0.001,
                        0.005,
                        0.01,
                        0.025,
                        0.05,
                        0.1,
                        0.25,
                        0.5,
                        1,
                        2.5,
                        5,
                        10,
                        30,
                    )
                ),
            )
            for name in (
                "http.server.request.duration",
                "controller.operation.duration",
            )
        ],
    )
    logs = None
    if settings.otel_logs_enabled:
        from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
        from opentelemetry.sdk._logs import LoggerProvider
        from opentelemetry.sdk._logs.export import BatchLogRecordProcessor

        logs = LoggerProvider(resource=resource, shutdown_on_exit=False)
        logs.add_log_record_processor(
            BatchLogRecordProcessor(
                OTLPLogExporter(
                    endpoint=endpoint + "/v1/logs", headers=headers, timeout=timeout
                ),
                max_queue_size=512,
                max_export_batch_size=128,
                schedule_delay_millis=1000,
            )
        )
    return Telemetry(traces, metrics, logs)


def log_event(event: LogEvent):
    telemetry = _current.get()
    if telemetry is not None:
        telemetry.log_event(event)


def observed(name, *, trace_span=True):
    """Instrument only a fixed operation name, never arguments/results/errors."""

    def decorate(function):
        if iscoroutinefunction(function):

            @wraps(function)
            async def asynchronous(*args, **kwargs):
                telemetry = _current.get()
                if telemetry is None:
                    return await function(*args, **kwargs)
                with telemetry.operation(name, trace_span=trace_span):
                    return await function(*args, **kwargs)

            return asynchronous

        @wraps(function)
        def synchronous(*args, **kwargs):
            telemetry = _current.get()
            if telemetry is None:
                return function(*args, **kwargs)
            with telemetry.operation(name, trace_span=trace_span):
                return function(*args, **kwargs)

        return synchronous

    return decorate


def parent_context(scope):
    # Only W3C trace IDs are propagated. Baggage and tracestate may contain PII.
    for name, value in scope.get("headers", []):
        if name.lower() == b"traceparent" and len(value) == 55:
            return _propagator.extract(
                {"traceparent": value.decode("ascii", errors="ignore")}
            )
    return _propagator.extract({})


class TelemetryMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        telemetry = getattr(scope["app"].state, "telemetry", None)
        if telemetry is None or scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        token = _current.set(telemetry)
        try:
            if scope["type"] == "http":
                await self.http(telemetry, scope, receive, send)
            else:
                await self.websocket(telemetry, scope, receive, send)
        finally:
            _current.reset(token)

    async def http(self, telemetry, scope, receive, send):
        method = (
            scope["method"]
            if scope["method"]
            in {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}
            else "OTHER"
        )
        active = {"http.request.method": method}
        started, status = perf_counter(), 500
        telemetry.http_active.add(1, active)
        with telemetry.tracer.start_as_current_span(
            "HTTP " + method,
            context=parent_context(scope),
            kind=SpanKind.SERVER,
            record_exception=False,
            set_status_on_exception=False,
        ) as span:

            async def observed_send(message):
                nonlocal status
                if message["type"] == "http.response.start":
                    status = message["status"]
                await send(message)

            try:
                await self.app(scope, receive, observed_send)
            except BaseException:
                status = 500
                raise
            finally:
                route = getattr(scope.get("route"), "path", "unmatched")
                attrs = {
                    **active,
                    "http.route": route,
                    "http.response.status_code": status,
                }
                span.update_name(method + " " + route)
                span.set_attributes(attrs)
                if status >= 500:
                    span.set_status(StatusCode.ERROR)
                telemetry.http_requests.add(1, attrs)
                telemetry.http_duration.record(perf_counter() - started, attrs)
                telemetry.http_active.add(-1, active)

    async def websocket(self, telemetry, scope, receive, send):
        route = (
            scope["path"]
            if scope["path"] in {"/computer/ws", "/client/ws"}
            else "unmatched"
        )
        attrs = {"http.route": route}
        handshake = telemetry.tracer.start_span(
            "websocket.connect " + route,
            context=parent_context(scope),
            kind=SpanKind.SERVER,
            attributes=attrs,
        )
        finished = False
        telemetry.ws_active.add(1, attrs)

        def finish(outcome):
            nonlocal finished
            if finished:
                return
            finished = True
            handshake.set_attribute("controller.outcome", outcome)
            if outcome == "error":
                handshake.set_status(StatusCode.ERROR)
            handshake.end()
            telemetry.ws_connections.add(1, {**attrs, "outcome": outcome})

        def count(message, direction):
            if message["type"] not in {"websocket.receive", "websocket.send"}:
                return
            telemetry.ws_messages.add(
                1,
                {
                    **attrs,
                    "direction": direction,
                    "frame.type": "text"
                    if message.get("text") is not None
                    else "binary",
                },
            )

        async def observed_receive():
            message = await receive()
            count(message, "receive")
            return message

        async def observed_send(message):
            await send(message)
            if message["type"] == "websocket.accept":
                finish("accepted")
            elif message["type"] in {
                "websocket.close",
                "websocket.http.response.start",
            }:
                finish("rejected")
            count(message, "send")

        try:
            await self.app(scope, observed_receive, observed_send)
        finally:
            finish("error")
            telemetry.ws_active.add(-1, attrs)
