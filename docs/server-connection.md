# Connecting this frontend to another API

On the login screen, expand **Server connection**, enter an API server address
(hostname/IP with optional port, or an HTTP(S) origin), then press **Connect**.
The `/api/v1` suffix is optional. Leave the field blank, or use **Use this
website’s API**, to restore the normal same-origin API.

Connect checks public login options without sending cookies, passwords, or CSRF
tokens to the candidate server. Only a successful check saves the address. The
frontend then reloads at its existing URL, clearing old workspace/editor data,
open dialogs, and sockets. The selected origin is fixed for that page lifetime;
changes made in another tab do not silently reroute an active session. Only the
address is saved in local storage; passwords, session tokens and CSRF tokens are
not. Connection controls also remain available when the current API is offline.

API requests, world WebSockets, backup exports, profile skins, and default turtle
installer commands all use the selected server. Frontend assets stay on this
website. Only connect to an API you trust with your credentials.

## API administrator configuration

The API must explicitly trust the frontend's exact origin (including port):

```dotenv
PUBLIC_BASE_URL=https://api.example.com
CORS_ORIGINS=["https://controller.example.org"]
SECURE_COOKIES=true
COOKIE_SAMESITE=none
FRONTEND_BASE_URL=https://controller.example.org
```

`PUBLIC_BASE_URL` is the API's public origin; it is also used for OIDC callback
URLs. `FRONTEND_BASE_URL` is optional and changes the destination after SSO back
to this frontend; it must also be a trusted CORS origin. Register
`https://api.example.com/api/v1/auth/oidc/callback` with the identity provider.
API server updates/configuration are required for remote CSRF-header support.
Compose forwards these settings, but changing them requires an administrator to
recreate/restart the backend; the frontend Connect action never does so.

For different origins on the **same site** (for example two localhost ports),
the default `COOKIE_SAMESITE=lax` can remain. Different sites generally require
`none`, which requires secure cookies and HTTPS. The API keeps its existing
HttpOnly session cookies, CSRF checks, exact origin checks, permissions and
WebSocket authentication. CSRF tokens are returned in an exposed response header
after login and `/auth/me`, because one origin cannot read another's cookies.
Wildcard trusted origins are rejected.

## Browser limitations

- An HTTPS frontend cannot use an HTTP API: mixed-content requests are blocked.
  IP-based HTTPS needs a certificate valid for that IP and trusted by the browser.
- Cross-site cookies must be allowed for the selected API. Some browsers block
  third-party cookies despite `SameSite=None`; permit them for this deployment or
  use frontend/API origins on the same site. A failed session check reports this
  rather than showing a falsely authenticated workspace.
- A remote website contacting LAN/loopback IPs may require browser local-network
  permission. CORS configuration alone cannot override browser network policy.
- `file://` Electron pages are not supported as browser-auth origins. Open the
  hosted frontend using `CC_CONTROLLER_URL`, then choose its API here.
- Custom reverse-proxy path prefixes are not supported; use an origin serving
  `/api/v1` and `/client/ws`. Browser storage must be available to remember it.

## Verification

Run the isolated test API with
`backend/.venv/bin/python tests/frontend/remote-api-server.py`, Vite on 15173,
and Chromium debugging on 19222; then
`node tests/frontend/remote-api-smoke.mjs`. This uses a temporary SQLite database
under `/tmp/opencode`, never the normal application database, and verifies real
cross-origin cookies/CORS/CSRF, writes and WebSocket routing on loopback ports.
It does not bypass or simulate browser third-party-cookie policies.
