# Controller update controls

An online turtle advertising an available update shows a green download icon
immediately before its status dot in the device tree. Selecting it shows the green
**Update** button, with the same icon, beside **Move to folder**. Multiple selected
outdated turtles can be updated sequentially. No automatic command retries occur.

The turtle compares its installed manifest version with `/manifest` on controller
startup and every five minutes, reporting availability in heartbeat telemetry.
Availability and remote-update support are connection-bound and clear on
disconnect. No database migration or map deletion is needed.

Website installation is owner-only, rate-limited, acknowledged and idle-only.
Pause exploration and exit manual/route control first. The command runs the fixed
`/update.lua` installer in the independent worker; the installer preserves existing
configuration/state and reboots only after successful installation. An accepted
request is not proof of a completed installation: errors remain on the turtle,
and a successfully updated turtle reconnects without the update icon.

Existing controllers need one manual update/reboot to gain the new capability and
report availability to the website. Unsupported controllers never receive an
unrecognised update command. Deploy the frontend/backend changes as well.
The green download icon in an explorer row is also an update button. Click it to
update that turtle or GPS host without selecting the row. It uses the same scoped
request and owner/online/idle checks as the panel button. Repeated clicks while a
request is pending do not send duplicate updates; hover the icon for its result.
