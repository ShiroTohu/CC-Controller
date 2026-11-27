# Authentication and ownership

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
  to ordinary organisation admins. Temporary settings UI uses lil-gui.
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

Implementation status and operating instructions will be added as each increment
is verified. This document records the design, not a claim of completed features.
