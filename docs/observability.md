# Backend OpenTelemetry

Backend observability is **opt-in and disabled by default**. It exports traces,
metrics, and optionally selected application log events over **OTLP/HTTP
protobuf**. For a bundled Collector and Grafana, see the
[local integration lab](development-lab.md).

## Enable

Add these settings to the root `.env` used by Docker Compose:

```dotenv
OTEL_ENABLED=true
# OTEL_LOGS_ENABLED=true
OTEL_SERVICE_NAME=cc-controller-backend
OTEL_EXPORTER_OTLP_ENDPOINT=http://your-collector:4318
OTEL_TRACES_SAMPLER_ARG=0.1
OTEL_METRIC_EXPORT_INTERVAL_MS=60000
```

The endpoint is a **base URL**: the backend appends `/v1/traces`, `/v1/metrics`,
and, when log export is enabled, `/v1/logs`.
Use port 4318 (HTTP), not 4317 (gRPC). An optional reverse-proxy path is supported.
The collector must accept the enabled signals. Use HTTPS when sending telemetry
outside a trusted local network. Credentials, query strings, and fragments are not
allowed in the endpoint URL.

The address must be reachable **from the backend container**. `localhost` inside
that container refers to the backend itself, not a collector on the host. Use a
collector service name on a shared Docker network, or an explicitly configured
host address; this change does not expose additional application ports.

Rebuild after installing these new Python dependencies, and recreate the backend
to apply environment changes:

```sh
docker compose up -d --build backend
```

For local Python development, run `uv sync` in `backend/` and set the same
environment variables before starting Uvicorn. Settings can also be read from a
`.env` in that working directory. Do not use real credentials in committed files.

### Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `OTEL_ENABLED` | `false` | Enable this backend's instrumentation/exporters |
| `OTEL_LOGS_ENABLED` | `false` | Also export the fixed application events listed below |
| `OTEL_SERVICE_NAME` | `cc-controller-backend` | Exported service name |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | empty | Required HTTP(S) collector base URL when enabled |
| `OTEL_EXPORTER_OTLP_HEADERS` | empty | Optional comma-separated, percent-encoded `name=value` collector-auth headers |
| `OTEL_EXPORTER_OTLP_TIMEOUT` | `5` | Per-export timeout in seconds, greater than zero and at most 30 |
| `OTEL_TRACES_SAMPLER_ARG` | `0.1` | Root trace sampling probability, from 0 to 1 |
| `OTEL_METRIC_EXPORT_INTERVAL_MS` | `60000` | Metric export interval, at least 1000 ms |

For example, a collector authorization header can be set privately as
`OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20YOUR_TOKEN`. These are credentials
**for your collector**, not browser cookies or turtle credentials. They are not
added to span attributes or resources. Header values are masked in the settings
representation.

Tracing uses parent-based ratio sampling. Incoming sampled/unsampled W3C
`traceparent` decisions are respected; the probability applies to new root traces,
not to parented requests. Set the probability to `1` for temporary investigation.
Metrics are recorded independently of trace sampling. These are the supported
configuration variables; this is not blanket SDK auto-configuration. In particular,
gRPC, per-signal endpoint overrides, and automatic resource discovery are unsupported.

## What is captured

- **HTTP server spans**: normalized method, registered route template, response
  status, and duration. A route such as `/api/v1/computers/{computer_id}` does not
  include the actual ID. Unknown paths are grouped as `unmatched`.
- **Exploration spans**: `exploration.control` and `exploration.plan`, including
  work dispatched to the thread pool. These remain children of the incoming
  request trace. Initial live-stream snapshots have `stream.snapshot.devices`
  and `stream.snapshot.terrain` spans; legacy combined loads also have a
  `stream.snapshot` parent span.
- **WebSocket handshake spans**: `/computer/ws` and `/client/ws`. They end at
  transport accept/rejection, not hours later when the socket closes. An accepted
  handshake means the ASGI transport was accepted, **not** successful authentication:
  existing authentication failures can accept briefly to send an error and close.
- **Application log correlation**: existing stdout application logs include
  `trace_id` and `span_id` while executing in a span, or `-` without one. Unsampled
  trace IDs can still appear in logs. Existing Uvicorn access-log formatting is
  unchanged. With `OTEL_LOGS_ENABLED=true`, the backend separately exports
  `controller.ready`, `oidc.linked`, `oidc.login`, and
  `oidc.verification_failed` as OTLP logs with their current trace context.
  These records contain fixed event names, severity, and timestamps rather than
  stdout log bodies or user details.

### Metrics

| Instrument | Labels | Unit |
| --- | --- | --- |
| `http.server.requests` | `http.request.method`, `http.route`, `http.response.status_code` | requests |
| `http.server.request.duration` | same as above | seconds |
| `http.server.active_requests` | `http.request.method` | requests |
| `controller.websocket.active` | `http.route` | connections, including pending handshakes |
| `controller.websocket.connections` | `http.route`, `outcome` (`accepted`, `rejected`, `error`) | completed handshakes |
| `controller.websocket.messages` | `http.route`, `direction` (`send`, `receive`), `frame.type` (`text`, `binary`) | ASGI data frames, including invalid uploads |
| `controller.operation.duration` | fixed `operation`, `outcome` (`ok`, `rejected`, `error`) | seconds |

Operation durations cover exploration control/planning, snapshot generation,
computer updates, block storage, and live event publication. High-rate ingestion
and fan-out use **metrics only**, not a new trace span for every uploaded frame.
The histogram's count also provides the number of operations. Handshake counters
and active-connection values should not be interpreted as counts of enrolled or
authorized devices.
Duration histogram buckets range from 1 ms to 30 s (plus overflow), rather than
using multi-second default buckets that hide typical request latencies.

## Privacy and failure behavior

Instrumentation deliberately allowlists metadata. It does **not** capture:

- Authorization/cookie headers, enrollment keys, passwords, request/response bodies,
  URL query strings, full URLs, or arbitrary unmatched paths.
- Turtle labels, IDs, coordinates, fuel readings, world data, logs, or file contents.
- SQL text/parameters, outbound OIDC requests, exception messages, or stack traces.
- Incoming `baggage` or `tracestate`; only W3C `traceparent` IDs are propagated.

Errors are indicated with span status and bounded outcomes, without exception
events. Metrics use fixed operations/route templates rather than per-device or
per-user labels. Resource attributes contain the configured service name and app
version, without automatic host/user identification. Review any collector-side
enrichment, and do not layer blanket auto-instrumentation on top if you need these
privacy guarantees. Existing application logs retain their existing contents;
automatically shipping stdout logs is a separate decision requiring review.

When disabled, no telemetry providers, export workers, or collector connections
are created. When enabled, spans and logs are each exported asynchronously from a
bounded 512-record queue in batches of at most 128. Collector outages can cause
telemetry to be dropped and exporter warnings to be logged; they do not block
request handling.
Providers are application-owned, shut down/flushed with the lifespan, and recreated
on reload instead of overwriting global SDK providers. Metrics are not persisted
across backend restarts. Turning telemetry off does not remove already exported
data from your collector; configure its retention/access controls separately.

## Verification

```sh
cd backend
uv run pytest tests/test_observability.py -q
```

Tests use in-memory exporters and a private localhost receiver. They check disabled
behavior, route/template privacy, parent propagation, thread-pool spans, WebSocket
handshake lifetime and frame counters, correlation IDs, provider cleanup/restart,
protobuf export and shutdown flush, and continued request handling when the test
collector returns HTTP 503. No test exports to an external telemetry service.
