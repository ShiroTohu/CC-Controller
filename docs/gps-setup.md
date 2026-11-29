# GPS setup

Prepare four dedicated stationary computers, each with a wireless modem, preferably
an Ender Modem. Keep them loaded in the same dimension as the turtles. Three hosts
can form an L at one height; put the fourth above the first so they are not coplanar.
For example: `(100,70,100)`, `(108,70,100)`, `(100,70,108)`, `(100,78,100)`.
These fit inside one chunk, but must be replaced with your actual coordinates.

On each host's CraftOS shell, using the controller API address reachable by
Minecraft (not the Minecraft multiplayer address), run:

```text
wget run http://YOUR_API_HOST:8000/gps-setup.lua http://YOUR_API_HOST:8000
```

Or download it first:

```text
wget http://YOUR_API_HOST:8000/gps-setup.lua gps-setup.lua
gps-setup http://YOUR_API_HOST:8000
```

Choose **1**. Look directly at that computer with F3 open and enter its **Targeted
Block** X/Y/Z, not player coordinates or modem coordinates. Confirm the values.
The wizard saves `/gps-host.lua`, optionally creates `/startup.lua` if no startup
already exists, and optionally starts hosting immediately. It never replaces an
existing host program, startup file/directory, controller configuration or state.
It refuses host setup on moving turtles. Repeat separately for all four hosts.

Manual equivalent on each host (example host 1):

```text
gps host 100 70 100
```

For auto-start on a dedicated host with no important startup code, run
`edit startup.lua`, add `shell.run("gps", "host", 100, 70, 100)`, save and run
`reboot`. Keep hosts powered, hosting and chunk-loaded.

Equip a turtle with a wireless modem. Quit the controller with **Q**, then run
`gps locate`, or run the wizard and choose **2**. The test prints the fix or
troubleshooting steps and does not move the turtle. Run `reboot` afterwards to
return to the controller.

If there is no fix, check running programs, loaded chunks, exact coordinates,
non-flat host placement, same dimension and modem range. GPS returns position,
not facing. Enrollment does not automatically calibrate the turtle controller;
use **Edit position** separately if needed.

To show GPS hosts in the explorer, generate a separate key for each host in the GPS
setup dialog and choose **y** when asked to link the computer. Paste the key only
at the hidden prompt. The key assigns the owner, world and dimension; it is
single-use. The host saves its credential in `/gps-host.json` and runs the GPS
broadcaster alongside an authenticated presence agent. Hosts appear once under
the built-in **GPS** group in both explorer views, with online/offline status.
This special group cannot be renamed, deleted or used as a normal drag/drop folder.

The wizard is public at `/gps-setup.lua`; its presence agent is at `/gps-agent.lua`.
Both live in `computers/installer` and are excluded from turtle installation.
Unlinked GPS broadcasting remains available without a key; explorer listing
requires enrollment. Connectivity loss does not stop the GPS broadcaster.
