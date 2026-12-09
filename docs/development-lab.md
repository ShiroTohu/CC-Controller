# Local integration lab

The `cc-controller-lab` Compose project runs a separate Controller and database
for testing OpenTelemetry and OIDC. It uses its own volumes, credentials, and
browser origin. It requires Bash, Docker Compose 2.24.4 or newer, and OpenSSL.

## Start the lab

```sh
scripts/lab.sh init
scripts/lab.sh up -d --build
```

`init` creates `.env.lab` and the local HTTPS certificate without overwriting
existing credentials. Import `.lab/tls/ca.crt` as a trusted certificate authority
in your test browser profile, then open <https://cc-lab.localhost:15443>.

On a fresh lab database, create a separate Controller administrator:

```sh
scripts/lab.sh exec backend python -m app.cli bootstrap \
  --username lab-admin --organisation "CC-Controller Lab"
```

To start just one integration, choose one of these commands. Both use the same
lab project and Controller database, and `--remove-orphans` stops services from
the other integration if you were running it before.

```sh
scripts/lab.sh --observability up -d --build --remove-orphans
scripts/lab.sh --oidc up -d --build --remove-orphans
```

`scripts/lab.sh down` stops the lab and retains its named volumes. If a host
port is occupied, set `LAB_WEB_PORT`, `LAB_GRAFANA_PORT`, or
`LAB_AUTHENTIK_PORT` in `.env.lab` and recreate the lab services. Changing the
Authentik port changes its issuer, so any previously linked account needs to
be linked again.

## Check telemetry in Grafana

Open <http://127.0.0.1:13000>, sign in as `admin` with `LAB_GRAFANA_PASSWORD`
from `.env.lab`, and select **Explore → Loki**. Search for the backend startup
event:

```logql
{service_name="cc-controller-lab"} |= "controller.ready"
```

The bundled Collector receives OTLP on the lab network at `http://lgtm:4318`
and sends logs to Loki, traces to Tempo, and metrics to Prometheus. The Grafana
data sources are preconfigured. Requests to the lab Controller generate traces
and metrics. In Prometheus, try `http_server_requests_total{job="cc-controller-lab"}`.
Successful OIDC linking and sign-in add `oidc.linked` and `oidc.login` records
in Loki. Open one of those records and use its `trace_id` to find the request
in Tempo.

## Check OIDC with Authentik

On first start, wait for the
[OIDC discovery endpoint](https://authentik.localhost:19443/application/o/cc-controller/.well-known/openid-configuration)
to return JSON. Authentik runs database migrations and installs the
**CC-Controller Lab** application and provider from `lab/authentik-blueprint.yaml`.

1. Sign in to the lab Controller as `lab-admin`. Under **File → Settings… →
   Server policy**, set **Login methods** to `both` and save.
2. Switch to **Account** and choose **Link my OIDC identity**. At Authentik,
   sign in as `akadmin` with `LAB_AUTHENTIK_PASSWORD` from `.env.lab`.
3. Log out of the Controller, then choose **Continue with SSO**. You should
   land back in the Controller as `lab-admin`.

The configured issuer is
`https://authentik.localhost:19443/application/o/cc-controller/`. The browser
reaches it on loopback; the backend resolves the same hostname to the gateway
on the lab network and trusts the lab CA. The provider registers
`https://cc-lab.localhost:15443/api/v1/auth/oidc/callback` and uses an RSA signing
key for ID tokens.
