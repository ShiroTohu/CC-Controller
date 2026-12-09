# CC-Controller

> [!IMPORTANT]  
> **AI disclosure:** This project is developed with substantial AI assistance alongside manual contributions. The original codebase was largely created with Claude Sonnet 4.5; ongoing recovery, planning, and implementation also use OpenAI models through OpenCode. AI-generated code may contain errors and should be reviewed and tested before use.

<img width="2556" height="1308" alt="screenshot" src="https://github.com/user-attachments/assets/cf4d4995-94a0-4b78-ae33-6a3c098fb9b7" />

**CC-Controller** is a frontend that allows for users to control a [turtle](https://tweaked.cc/module/turtle.html) from the [CC:Tweaked](https://tweaked.cc/) mod. It provides the user a view of the minecraft world from their browser and allows them to interact with it.

The model of the world is built on the information gained by the turtle/s. This includes the blocks found infront, above, and below it. It supports multiple turtles concurrently.

## Recovery plan

The project is being rebuilt from an older backup after repository files were lost.
See [the recovery plan](docs/recovery-plan.md) for remembered features, current
priorities, and decisions still to be made. Planned features are not necessarily
available in this backup.

## Live device explorer and logs

Turtles boot into an idle status/log dashboard and report position, direction,
heartbeats, block observations, and colored diagnostic logs. The browser renders
the turtle model and updates the right-side device tree and bottom log panel live. See
[setup, controls, and limitations](docs/turtle-telemetry.md).
The [device explorer](docs/device-explorer.md) lists enrolled turtles and computers,
with diagnostics for the selected device beneath the tree. Peripherals and files
are not browsable yet.
The bottom footer shows block, turtle, and vertex counts for the current camera view.

Planned: **Logs / Terminal** tabs with a fully interactive ComputerCraft shell on
the selected turtle. See the [interactive terminal TODO](docs/TODO.md#interactive-turtle-terminal)
for agreed requirements and outstanding decisions; it is not implemented yet.

## Autonomous exploration

Press **R** on the turtle to start/resume server-led, non-destructive 3D exploration.
The server stores progress and plans A* routes using permitted shared world data;
the turtle executes one checked step at a time, with fuel-aware return. **X** pauses.
You can also select an updated turtle in the sidebar, choose **World explorer**
under **Run program**, and click **Run** or **Pause** remotely. Owner/shared-control
permission is required; offline commands are not queued.
The old local 4,096-cell cap is removed from the default controller; legacy progress
can be imported without deleting its checkpoint. See [upgrade and recovery](docs/exploration.md).

The browser uses [greedy terrain surface meshing](docs/terrain-meshing.md) to remove
hidden internal faces and merge matching exposed faces, while keeping per-block hover.

## Set up Mine

Mining jobs are opt-in and require a configured chunk loader. Verify that your
Minecraft and CC:Tweaked setup keeps the turtle's chunks loaded with players
away, then set `MINING_CHUNK_LOADERS` in the root `.env` to a JSON array of the
exact equipped item IDs you verified. The default `[]` disables Mine. Apply
the Compose configuration with
`docker compose up -d backend`.

Install or update the controller on the enrolled turtle. Equip a vanilla diamond
pickaxe and a configured chunk loader on opposite sides, then lock the loader
side in the turtle's equipment controls. Park the turtle at the intended home.
Select a turtle and choose **Mining** from the mode dropdown at the top-left of
the viewport. **Ctrl+Tab** opens the mode wheel at your pointer where the app
receives that shortcut. Move toward a mode and click to switch. In Mining Mode
you can add cubes, paint mapped blocks, or use **Chunk Select** to paint whole
chunks. **Ctrl+Shift+R** starts Loop Cut.
Press **Enter** to add painted chunks as editable shapes. Click any visible
editable area to work on it; selecting a submitted job in the Explorer opens
its status and controls.

Use **Search** or **Quarry** in the Mining panel for the selected area. Search
can transfer exact ore targets into that area. Review the targets and choose
**Confirm and start** to assign the job to the selected turtle. Each turtle
can have one unfinished mining job. For one mapped block, right-click it and
choose **Mine** instead. Optional access corridors still require approval.

The blue **Set deposit point** tool picks an unloading container in the
viewport. Enter **X, Y, Z** in the Mining panel if it isn't mapped. Without a
deposit point, the turtle returns home for manual unloading and refuelling;
choose **Resume** after servicing. For new ore discovery, see
[autonomous ore prospecting](docs/autonomous-prospecting.md).

**Pathfinding** includes [bounded exploration and Fill Mode](docs/exploration-regions.md).
**Build** lets you plan [holograms from inventory and confirm a build](docs/build-workflow-integration.md).

Mine, Search, Quarry, and access corridors are implemented; real in-game
verification is still pending. Shulker packing and temporary tool swaps are
not implemented. Avoid concurrent world edits in the work area: Minecraft
cannot make block inspection and the subsequent dig atomic. See the
[mining plan](docs/mining-plan.md) for scope and recovery details.

## Accounts and turtle enrollment

See [authentication setup and security boundaries](docs/authentication.md).
Accounts default to administrator-created only. After starting the upgraded API,
bootstrap the first administrator locally:

```sh
docker compose exec backend python -m app.cli bootstrap --username admin
```

Use **Login** at the right of the sidebar's top strip, then **Account** to open
access settings and issue a 30-minute, single-use
turtle enrollment key. For restored turtles, select their existing record and use
a replacement key. The API and live streams now enforce ownership; ID-only turtle
connections no longer work. Optional OIDC and organisation sharing are documented
in the authentication guide. Keep development ports local.

## Run locally with Docker

Requires Docker Engine and Docker Compose, with permission to access the Docker daemon.
From the repository root:

```sh
docker compose up --build -d
```

- Frontend: http://localhost:5173
- API documentation: http://localhost:8000/docs
- Turtle installer (run in the turtle terminal): `wget run http://localhost:8000/install.lua`

Docker serves the compiled web frontend. The browser API, live updates, and
turtle installer links generated by the frontend use the same address.
Rebuild the frontend after changing its source or dependencies:

```sh
docker compose up -d --build frontend
```

For frontend development with automatic source reloads, use the development
override:

```sh
docker compose -f compose.yaml -f compose.dev.yaml up --build -d
```

Lua files are served directly from `computers/`. Run `docker compose restart backend`
to load backend Python changes unless you enabled `BACKEND_RELOAD=true`.

The Compose stack uses PostgreSQL and stores its data in the `postgres-data`
volume. A fresh install has no SQLite data to import.

When upgrading an existing SQLite installation, use the same Compose project name
so the backend can find the old `backend-data` volume. Stop any other instances
writing to that SQLite database before upgrading. On its first PostgreSQL startup,
the backend copies and verifies the existing SQLite tables in one transaction,
preserving IDs, accounts, enrollment credentials, and exploration history.
Orphaned links that should have cascaded after a parent was deleted are omitted
from the import. The SQLite volume is mounted read-only and retained. A populated
PostgreSQL database without a completed import marker is rejected instead of
being overwritten.

Set `POSTGRES_PASSWORD` in `.env` before creating the PostgreSQL volume if this
stack is deployed beyond local development. To use an existing PostgreSQL service,
set `DATABASE_URL` to a `postgresql+psycopg://` URL; the default Compose PostgreSQL
service does not expose its database port to the host.
The services are bound to localhost for local development only. For Minecraft on
another computer, deliberately configure network access and update the hardcoded
addresses in `computers/installer/install.lua` and
`computers/main/controller/config.lua`. CC:Tweaked must allow HTTP and WebSocket
requests to the server address.

```sh
docker compose logs -f
docker compose exec backend python -m pytest
docker compose -f compose.yaml -f compose.dev.yaml run --build --rm --no-deps frontend yarn typecheck
docker compose down
```

`docker compose down` preserves the database; adding `--volumes` deletes it.
If Docker reports permission denied for its socket, run these commands with your
existing administrator access or ask your administrator to configure Docker access.

## Backend observability

The backend can export OpenTelemetry traces, metrics, and selected log events to an
OTLP/HTTP collector. Export is disabled by default. See the
[observability settings and privacy boundaries](docs/observability.md).
For a separate test stack with Grafana, the Collector, and Authentik, see the
[local integration lab](docs/development-lab.md).

## Repository Structure
The repository is split up into three parts:
| Folder    | Description                                                                         |
|-----------|-------------------------------------------------------------------------------------|
| Frontend  | The frontend client used to display the world and provide functionality to the user |
| Backend   | The API that allows communication between the turtles and the database.             |
| Computers | The folder that is uploaded to the turtle                                           |

## Architecture
<img width="692" height="261" alt="Software Architecture-Overview" src="https://github.com/user-attachments/assets/32666e8b-a2bc-47f7-b612-f0ae356a1d0f" />

This is the architecture diagram that I came up with pre-development. Currently as of typing this the middleware is closely coupled in the codebase and needs some refactoring to be treated as individual microservices.

Both "manager" services are websocket services that allow for real time communication.
