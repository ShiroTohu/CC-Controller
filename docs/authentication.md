# Authentication and ownership

For using a separately hosted API without leaving the frontend, see
[Server connection](server-connection.md) for login-screen controls, trusted
origins, secure cross-site cookies, and browser limitations.

## Agreed design

- Each user has a user ID and initially belongs to one organisation. Server
  administrators and organisation owners/admins are separate roles.
- Username/password login and optional server-configured OIDC. Server admins
  select password-only, password + OIDC, or OIDC-only.
- Registration supports admin-created accounts (default), invitations, and public
  signup. The same policy applies to first-time OIDC identities.
- Organisation map, turtle visibility, and control sharing are independent and
  default to private. Owners/admins can view all organisation resources; controlling
  another owner's turtle is a separate permission. Server settings are not exposed
  to ordinary organisation admins. Settings use themed Radix primitives.
- Enrollment keys are random, hashed in the database, single-use, and expire in
  30 minutes. The logged-in issuer becomes the turtle owner. Redemption is atomic.
- Successful enrollment returns a server-assigned device ID and a separate,
  persistent, revocable device credential. The turtle stores one small credential
  file and reconnects automatically. Keys are not sent in URLs or logs.
- Browser login uses revocable server-side HttpOnly-cookie sessions, CSRF
  protection, and WebSocket origin checks. OIDC identities use issuer + subject,
  never automatic email linking. Require HTTPS/WSS outside local development.
- User/organisation/world/dimension scope is enforced in API queries and every
  live stream. Revocation or sharing changes close affected streams so clients
  discard previously visible state. Data already seen cannot be made secret again.
- One-time server-side bootstrap creates the first administrator. Back up and
  migrate legacy turtles, terrain, and logs into that administrator's organisation;
  never let the first website visitor claim administration.
- Separate security audit records cover authentication, enrollment, revocation,
  invitations, and policy changes. Turtle-provided logs are not audit records.
- Limit login/enrollment attempts, devices, block uploads, logs, telemetry, message
  sizes, and stored terrain. Start at 300 block observations/minute/device, with
  aggregate user/organisation limits, bounded bursts, and client backoff. Heartbeats
  remain independent of block throttling. Limits reduce volume, not prove truth.

## Explicit implementation defaults

- Public signup creates a private organisation. Invitations specify the target
  organisation. Local accounts without email use administrator-issued short-lived
  password-reset tokens. Reset and invitation tokens are single-use and hashed.
- The initial organisation has a default world and an Overworld dimension. Users
  can create explicit world IDs inside their organisation; enrollment binds the
  turtle to a selected world/dimension. Minecraft computer IDs are metadata only.
- Each user's observations are stored separately, scoped by organisation, world,
  dimension, user and block coordinates. Sharing is a visibility policy, not a
  destructive merge. Shared rendering resolves duplicate cells deterministically.
- Owners/admins manage membership and credentials within their organisation.
  Prevent removal/demotion of the last owner. Account disabling revokes sessions
  and device access. Ownership transfer is not silently inferred from enrollment.
- Persistent turtle credentials are bearer secrets: a reader of the turtle's
  filesystem can copy them. Restrict device capabilities and provide revocation;
  encryption without an external unlock secret cannot remove this limitation.
- Development uses a single API process. Shared rate-limit/pub-sub coordination
  is required before supporting multiple workers. No unauthenticated legacy API or
  ID-only turtle socket is retained after authentication is enabled.

## Implementation sequence and verification

1. Schema/migration, password hashing, sessions, bootstrap and audit foundation.
2. Login/registration/invitations/recovery/OIDC and organisation settings.
3. Atomic enrollment, device revocation, scoped ingestion and rate limits.
4. Scope REST and WebSocket data; invalidate stale permissions/sessions.
5. Login/enrollment/settings frontend and first-boot turtle enrollment/backoff.
6. Tests for cross-user/organisation isolation, sharing, CSRF/origins, token replay,
   expiry/revocation, OIDC verification, quotas, migration and legacy-data adoption.

## Implemented status

The account, enrollment, scoped REST/live-stream, quota, OIDC, turtle-client and
temporary settings paths are implemented on `feat/authentication-and-enrollment`.
The old unauthenticated data API and computer-ID-only socket are no longer usable.
Sign-in, signup, and password recovery use Radix Form primitives inside an
automatically opened Radix Dialog. Enter a username/password and click **Log in**
or press Enter. **Continue with SSO** appears when enabled by server policy.
Account tools expand using Radix Collapsible. The hero image is above the form;
its version badge and the footer version share `APP_VERSION` in
`frontend/src/renderer/src/lib/appVersion.ts`.
Account administration and additional enrollment/revocation controls remain in
the lil-gui Access settings panel, opened using **Account** in the top toolbar.
The explorer's **+ → Add turtle** opens a Radix modal that immediately generates
a single-use, 30-minute key for the current account/world/dimension. A selector
below the key defaults to the active world; choosing another authorised world
generates a new key for that world without changing the workspace. Previous keys
keep their original binding. Use the copy icon inside the field's right edge or
select the key manually, then paste it into the turtle's enrollment prompt. The
same trailing icon appears on generated keys in Account settings; ordinary
read-only fields and password inputs do not gain copy buttons. Closing
or expiry clears the displayed secret; closing does not revoke an issued key.
The username/avatar menu also offers logout. World selection uses the sidebar
pull-up.
Native password/reset-key fields are masked, and secret fields
are cleared on submission or when their panel is closed. Generated keys are
read-only GUI fields that disappear on hide, expiry, or closing settings.
OIDC is verified with signed tokens and a mocked provider in tests; configuring a
real provider and checking actual Minecraft enrollment remain deployment checks.

## First start / upgrading the existing development environment

Stop using the old unauthenticated instance before upgrading. Preserve the Docker
database volume: **do not use `docker compose down --volumes`**.

```sh
docker compose up --build -d
docker compose exec backend python -m app.cli bootstrap --username admin --organisation "My organisation"
```

The bootstrap command prompts twice for a password (12–256 characters); passwords
are not command-line arguments. It runs only when there are no users. Visit
<http://localhost:5173>, log in, and open **Access settings**.

On the first upgraded start, legacy SQLite computer/block tables are rebuilt in
a transaction with organisation/user/world/dimension keys. Existing IDs and logs
are retained. A consistent `database.db.pre-auth-<UTC timestamp>.bak` is created
beside the database with owner-only filesystem permissions. Bootstrap assigns
unowned legacy records to the initial administrator and their default world.
Backups contain private data; protect them and do not commit them. Other database
engines do not have an automatic legacy migration in this release.

### Enroll a turtle

1. Open **Access settings**, select the correct world/dimension in its lil-gui
   folder, and choose **Apply world / dimension**.
2. For a **new** turtle, choose **Generate turtle key (30 min)**. For a restored
   legacy turtle, select its existing record under **Turtle credentials** and
   choose **Replacement enrollment key**. This preserves its device ID/history
   and avoids creating a second turtle in the same cell.
3. Reinstall the Lua files and reboot the turtle. On first boot, a wireless or
   Ender modem enables a stationary GPS lookup (up to five seconds). A valid fix
   supplies X/Y/Z automatically; no modem, a wired modem or an unavailable/invalid
   fix falls back to manual coordinates. Confirm facing in either case, then paste
   the enrollment key into the masked prompt. Existing saved positions are preserved.
4. It saves `credentials.json` and reconnects automatically afterward. That is the
   only new runtime file; no log files are created. Treat it as a password.

If a credential is revoked, the dashboard displays **Enrollment required (E)**.
Press **E** while idle and enter a fresh replacement key. It never silently claims
another owner. Copying files cannot securely distinguish a cloned turtle; a
duplicate connection replaces the old connection and creates an audit event.

A dropped enrollment response can consume the key without delivering credentials.
Use a replacement key for the resulting website record rather than repeatedly
creating new records. Enrollment is not keyed by Minecraft computer ID: those
IDs can collide across worlds.

## Account and organisation administration

- Server policy defaults to **admin-created accounts, password login**. A server
  administrator can create users in an existing organisation or leave organisation
  ID blank to create a private organisation for that user.
- Enable `invite` or `public` registration in the temporary lil-gui server panel.
  Organisation owners/admins can then issue invitations. Invitations last seven
  days, are single-use, and assign the invited account to that organisation.
- Public signup without an invitation creates a private organisation. Existing
  accounts do not silently switch organisations by redeeming an invitation;
  membership/ownership transfers are not implemented.
- Organisation owners/admins change map visibility and turtle/log visibility.
  Control sharing is independent, but requires turtle visibility. Owners/admins
  always see organisation data; they do not automatically gain another user's
  control permission. No sharing crosses organisation boundaries.
  Edit the GUI values, then use **Save sharing settings** or **Save server policy**
  to apply staged changes; changing a controller alone does not save it.
- Map observations remain per-user in storage, with world/dimension scope.
  Shared maps resolve duplicate cells by highest observation row ID. Turning
  sharing off does not delete private observations. Active streams are closed
  and clients discard their old state before resynchronizing.
- Owners manage administrator roles. The last enabled organisation owner and
  last enabled server administrator cannot be disabled. Disabling an account
  revokes its browser sessions and device credentials; re-enrollment is required
  after re-enabling it.
- Device revocation also cancels pending replacement keys for that device. Use
  **Cancel my unclaimed turtle keys** if an unused enrollment key may have leaked.
  Token redemption rechecks the issuer's current permissions, and password reset
  invalidates that account's pending keys as well as its browser sessions.
- Use **Issue password-reset key** for manual recovery without email. The user
  opens **Account tools → Reset password** on the login screen and enters that
  30-minute key in the masked lil-gui field.
  Password reset revokes browser sessions. No existing password is revealed.

Local operator recovery (not an unauthenticated web endpoint):

```sh
docker compose exec backend python -m app.cli enable-password-login
docker compose exec backend python -m app.cli reset-password --username admin
```

## Optional OIDC

Copy `.env.example` to `.env` and configure `OIDC_ISSUER`, `OIDC_CLIENT_ID`, and
`OIDC_CLIENT_SECRET` for the provider. These secrets are never exposed by the
settings API. Set `PUBLIC_BASE_URL` to the website origin. Register this callback:

```text
<PUBLIC_BASE_URL>/api/v1/auth/oidc/callback
```

Recreate the backend after environment changes. Set login mode to `both`, then
use **Link my OIDC identity** while logged in. Only after verifying that login
should an administrator select `oidc`-only mode; the server refuses that switch
until the current administrator has a linked identity. Administrators can bind
a verified provider **subject**, not an email, to a pre-created user.

OIDC uses authorization code + PKCE, a short-lived one-use server-side state flow,
nonce, signature verification (RS256/ES256), issuer/audience/expiry checks, and
explicit linking. Unknown OIDC identities obey the same admin/invite/public
provisioning policy as password accounts. Matching email addresses never link
accounts. Provider availability and its logout behavior are provider-specific;
application logout revokes the application session, not the provider's SSO session.

## Browser/transport security and deployment boundaries

- Browser sessions are opaque, revocable server records, capped at ten per user;
  password hashes use Argon2id. Cookies are HttpOnly/SameSite=Lax, and unsafe
  browser requests need both an allowed Origin and a session-bound CSRF header.
  Secure deployments use host-only `__Host-` cookie names. Live sockets validate
  Origin, session expiry, and per-event data access, including queued-state resets.
- Outside loopback development, use HTTPS/WSS, set `PUBLIC_BASE_URL=https://...`
  and `SECURE_COOKIES=true`, and keep the backend port private behind a trusted
  reverse proxy. Route `/api/`, `/client/ws`, `/computer/ws`, and public installer
  paths appropriately. Configure trusted proxy addresses so client-IP limits
  cannot be spoofed and do not treat every user as the proxy itself.
- Set `CORS_ORIGINS` to only the trusted website origins for deployment. Installer,
  manifest, and Lua-code downloads remain public; they contain no device secrets.
- The packaged Electron client must use `CC_CONTROLLER_URL` pointing to the hosted
  website. `file://` authentication and trusting arbitrary `Origin: null` are
  intentionally unsupported. Development Electron can use its proxied web origin.
- Single API worker only. Limiters, live fan-out, and active-device ownership are
  in-process. Multiple workers need shared rate-limit/pub-sub coordination.
- Live browser connections are limited to eight per user, with connection-rate
  limits. Permission changes invalidate existing streams instead of trusting a
  stale client-side role or retaining a queued private snapshot.
- This is a development implementation, not a substitute for an independent
  security review before public deployment. Remote Lua execution remains a
  separate feature and returns HTTP 501 after permission checks.

## Abuse/storage defaults

- Block observations: 300/minute/device with a 10-observation burst; aggregate
  user/organisation limits are 5×/20× that rate, with bounded bursts.
- Logs: 120/minute/device plus user/organisation aggregate limits. The turtle
  client paces block/log uploads and respects `throttled` backoff without pausing
  heartbeats. Repeated invalid/excessive uploads close the device connection.
- Independent telemetry/frame limits, 16 KiB request/frame limits, and bounded
  HTTP-body read time. Login, registration, enrollment and key issuance are limited.
- Devices: 32/user and 256/organisation. Terrain storage is unlimited by default.
  Server administrators can set per-user and per-organisation terrain caps in
  Server policy (`0` means unlimited). On upgrade, caps matching the former
  defaults (1,000,000/user and 5,000,000/organisation) become unlimited once.
- At most 100 active single-use keys of each kind per issuing user. Expired and
  consumed token rows are pruned. Turtle diagnostic retention remains 1,000/device;
  security audit retention defaults to 10,000 global events (`AUDIT_RETENTION`).
- Organisation admins can read `/api/v1/auth/audit`; server admins can read
  `/api/v1/auth/server/audit`, including failed login/enrollment events. These
  contain metadata, not turtle log payloads or credentials.

Limits constrain volume, not the truthfulness of block observations. A trusted
Minecraft-side integration would be needed to prove world contents.

## Verification

The automated suite covers anonymous/ID-only denial, CSRF/Origin/session checks,
tenant/world/dimension isolation, sharing and control boundaries, atomic claim
races, expiry/replay/revocation, quotas, safe migration/adoption, OIDC signatures
and claims, mocked authorization-code exchange/linking, and restricted provisioning.
Lua mocks cover masked enrollment, credential storage, authenticated reconnect,
revocation, bounded queues, and the existing dashboard/movement behavior.

The browser smoke test now requires `SMOKE_USERNAME` and `SMOKE_PASSWORD` for a
disposable account/database. Set the isolated API's `PUBLIC_BASE_URL` to the test
website origin; it exercises Radix-form login, lil-gui enrollment, device/live
updates, reconnect snapshots, and clearing private data on logout.
It also creates an account through native lil-gui controllers and checks that
administration/recovery no longer use custom forms, passwords stay masked, and
closing/reopening account tools discards entered reset keys.
Sign-in checks also verify there are no HTML forms, passwords remain masked,
failed attempts clear the password, and Enter submits a successful login.
