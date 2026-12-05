# Minecraft face in the viewport toolbar

The far right of the viewport toolbar shows your **website sign-in username**
followed by a **square, pixel-scaled Minecraft face**. Without a cached skin it
uses the supplied Steve texture. The Minecraft name never replaces your website
username.

The face and **website username** form one continuous button, including the gap
between them. Click anywhere on it (or focus it and press Enter) to
open the account menu, which contains only **Account settings** and **Log out**.
Choose **Account settings**, then expand **Minecraft appearance**, the section
directly below **Account**:

1. Enter a Java Edition Minecraft username or UUID (with or without UUID hyphens).
2. Press **Update skin** to resolve the identity, download its skin, and save the
   PNG to your account in the database. This is always a manual action—login,
   reload, world switches, and ordinary cache reads do not contact Mojang.
3. Toggle **Show hat layer** to include/exclude the transparent head overlay.
   This preference is saved to your account without downloading another skin.
4. **Use Steve** clears the stored Minecraft identity and skin, without changing
    your login or the hat preference. It does not modify your real Minecraft skin.
The top-right menu's theme-red **Log out** action ends your website session and returns to Login, clearing private
   world data and editor drafts/previews. The button prevents duplicate requests
   while pending. A failed logout reports an error and keeps the current session
    and draft intact so you can retry. Account settings still offer logout too.

Appearance changes update the toolbar face immediately without reopening the
menu. Separate profile instances synchronize only for the current account;
late responses cannot update another account's face.

Escape returns focus to the grouped account button. Clicking outside
closes it without moving focus back to the toolbar.

The editor shows the resolved Minecraft username and UUID. Subsequent updates
refresh a known name by its stored UUID, so a renamed/reassigned username does not
silently change your associated identity. Editing the input to a different name
or UUID explicitly selects a different appearance. Mojang lookup failures,
timeouts, and invalid images leave the previous database cache intact. If the
cached image cannot be loaded in the browser, the face falls back to Steve.

This is **appearance only**, not Microsoft/Minecraft authentication or proof that
you own the chosen account. No Minecraft password or access token is requested.
Bedrock/Xbox identities and arbitrary image URLs are not supported.

## Storage and network safety

- `minecraftprofile` is an additive table keyed by the signed-in user. It stores
  the resolved UUID, current name, sanitized PNG bytes, update time, and hat flag.
  Startup does not reset existing accounts, maps, folders, or exploration jobs.
- Only the current account can read or modify its profile/cache, including when
  the user is an organisation/server administrator. Skin responses are private,
  authenticated, `no-store` PNGs; the browser never contacts Mojang directly.
- The backend uses Mojang's public username lookup on
  `api.minecraftservices.com` and UUID profile lookup on
  `sessionserver.mojang.com`. Images may only come from validated texture-hash
  paths on `textures.minecraft.net`, always fetched over HTTPS. Redirects, ports,
  credentials, extra URL parameters, and arbitrary hosts are rejected.
- Lookups are rate-limited and audited without placing names, URLs, or image
  bytes in audit events. JSON is limited to 64 KiB and PNG downloads to 256 KiB,
  with connection/read deadlines and a 20-second total lookup deadline.
- Pillow verifies and rewrites single-frame PNGs. Only 64×64 or legacy 64×32
  atlases are accepted; legacy images are normalized to a 64×64 transparent canvas.
  The face uses atlas pixels `(8,8)` to `(15,15)`, with the hat at `(40,8)` to
  `(47,15)`. Other atlas regions are clipped, never shown as the avatar.

## API

All routes are account-private and require the normal browser session. Mutations
also require the normal CSRF token and allowed origin.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/auth/minecraft-profile` | Read cached metadata/settings, without a Mojang request |
| PUT | `/api/v1/auth/minecraft-profile` | Manual update with `{"identity":"username-or-uuid"}` |
| PATCH | `/api/v1/auth/minecraft-profile` | Save `{"show_hat":true}` without a skin download |
| DELETE | `/api/v1/auth/minecraft-profile` | Clear the identity/cache and use Steve |
| GET | `/api/v1/auth/minecraft-profile/skin` | Read the current account's cached PNG |

Metadata includes `uuid`, `username`, `show_hat`, `has_skin`, opaque `skin_version`,
and `updated_at`; PNG bytes are not embedded in JSON. The optional version query
on the image URL is a browser refresh hint, not an account identifier.

## Updating and verification

Rebuild **both backend and frontend** after updating. The backend adds Pillow;
for a local development environment run `uv sync` in `backend`. No turtle update
is required. The original provided texture is preserved byte-for-byte in
`frontend/src/renderer/src/assets/source/steve_texture.webp`, using its actual
format's extension. The frontend bundles the converted PNG at
`frontend/src/renderer/src/assets/steve_texture.png`.

`backend/tests/api/test_minecraft_profile.py` mocks all Mojang calls and checks
private persistence, manual-only fetches, rate limits, CSRF, failed-update
preservation, UUID stability, PNG validation, and unsafe URLs.
`tests/frontend/minecraft-profile-smoke.mjs` checks the square face crop, login
name, actual hat rendering, cached reloads, update failure, reset, and stale
responses when switching accounts. It uses a synthetic test skin and makes no
real Mojang requests.
