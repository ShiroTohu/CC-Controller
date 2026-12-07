# Autonomous ore prospecting

Select a turtle, open Mining, and use **Autonomous ore prospecting**. Choose one
exact integer Y, ore block IDs (ordinary and deepslate variants are independent),
and a radius. No mapped ore targets, scanner, draft, or separate assignment is
required. Start authorizes ordinary approved host rock as well as those ores.
Player-placed host rock cannot be distinguished from natural rock.

The default radius is 8, editable from 1 to 16. It is an inclusive square in X/Z
centered on the turtle's confirmed home. The turtle first checks an air approach
to the chosen Y, within that radius and between home Y and search Y. It can open
host rock **at the chosen Y only**; it does not implicitly authorize a shaft on
other levels. If no safe approach exists, move it to an accessible passage and
start a new job after cancelling the old one.

Live inspections discover new ore; matching ore takes priority, and checked
host-rock digs open new search faces. Other ores, containers, devices, fluids,
gravity blocks, hazards, and protected blocks do not grant dig permission.
All movement and digs use the existing durable Mine action journal and checked
native executor, with the existing ownership, gear/loader locks, fuel,
inventory, one-job-per-turtle, scope, and reservation rules.

Progress is a normal Mine job: total is the bounded single-Y area, mined includes
host rock, and skipped includes verified air and excluded blocks. It uses the
selected turtle's deposit point when configured, and returns through verified
air for fuel or for manual service without a deposit point. Inaccessible
remaining cells or survey/fuel limits pause for review; they are not silently
declared surveyed. Pause, Cancel, reconnect/restart
recovery, and ambiguous-action resolution are the existing Mine controls.

## Integration seams

- `CreateProspecting` / `prospecting_plan` create a normal `MinePlan` with a
  server-only `prospecting` policy. No database kind/constraint migration and
  no Lua protocol extension are needed.
- `/mining/prospecting/jobs` uses `_confirm` / `create_mine` and existing checks.
- `choose_prospecting_step` is isolated in `services/mining_prospecting.py`;
  runtime changes only dispatch its planner and validate its dig permission.
- `MiningProspectingPanel` takes the selected turtle and existing mining service.
  `Map.tsx` mounts it in the Mining panel and enables readiness polling without a
  draft; selected-turtle/deposit UI work can retain this panel independently.
- `MiningStart` broadens only the service's start/submit input, keeping the
  existing draft-review `MiningConfirmation` union unchanged. Deposit service
  behavior can extend the common runtime without special prospecting transport.
