# File, Edit, View and world backups

The viewport toolbar has **File**, **Edit**, and **View** dropdowns on
the left. The account username and square Minecraft face remain on the right.
Dropdown panels use Radix Primitives with pointer arrows back to their triggers,
rounded corners, soft shadows, and slide/fade animations. Surfaces, text,
highlights, and arrows follow the selected Kanagawa palette. Scrollable menu
items are contained separately so they never clip the arrow. Reduced-motion
preferences disable menu animations.
Clicking outside a dropdown dismisses it without moving focus back to its
trigger. Keyboard dismissal (Escape) still restores visible focus to the button.

- **File → Save As…** saves a JSON backup of **your own map observations and
  explorer folders for the selected world/dimension**. Shared observations owned
  by other accounts are not included, even for administrators.
- **File → Import…** opens a JSON file and shows a server-validated preview.
  Selecting a file never imports it automatically.
- **File → Settings…** has its own section below a separator and opens a large
  themed dialog (roughly 10% margin on all sides) containing the existing working
  account/controller controls. These controls still use lil-gui inside the Radix shell.
- **Edit** contains visibly disabled Undo and Redo; history/undo is not implemented.
- **View** offers Focus explorer, XYZ gizmo labels, and the Kanagawa themes.

## Save As

Browsers supporting the File System Access API show a native Save As picker.
Other browsers, including Firefox, download a `.json` file using their normal
download settings. A failed native write is aborted rather than committed over
an existing file. Canceling the picker does not request or save a backup.

The file contains a format/version marker, export time, source world ID/name,
dimension, block observation records, and folder names. It does **not** contain
passwords, browser sessions, enrollment keys, device credentials, Minecraft skins,
enrolled computers/turtles, device-to-folder assignments, logs, exploration
jobs/visits, or application settings. Air observations are included when stored
in the map. Folder names are flat; their account-specific database IDs are not
portable and are regenerated. Imported folders therefore start empty.

Finish inline folder edits before saving. Pause mapping if you need a quiet,
point-in-time map: observations arriving after the export are not in that file.
This is a portable map/folder backup, not a complete server/database backup.

## Restore and ID collisions

The archive's world ID is compared **only with worlds in your current
organisation**:

- **No matching world ID:** the preview offers Import world. A separate world is
  created, with a fresh local database ID and the backup's world name/dimension.
- **Matching world ID:** a warning names the existing world and shows counts of
  **your own** records that would be replaced. Cancel does nothing. **Overwrite my
  data** explicitly replaces only your map and explorer folders in that dimension.
  The shared world name, other users' records, other dimensions, devices, keys,
  and exploration progress are not replaced.
  Your existing device-to-folder assignments are cleared, returning those devices
  to the explorer root; the preview explicitly warns how many assignments are affected.
- **Create separate copy:** owners/admins can choose this in the collision warning
  instead of overwriting. It always allocates a fresh local world ID.

Archive IDs never force changes to global primary keys or expose another
organisation's world. Matching IDs from different installations are still a
collision: read the target name/dimension carefully before confirming. Newly
created worlds receive local IDs, so subsequent backups of them use those IDs.

Creating a world/copy requires the existing organisation owner/admin permission
and respects the 100-world limit. Members can restore their own records in an
existing authorised world but cannot create a new world through import.

The overwrite preview includes a revision of the target world name and your map/
folders and device-to-folder assignments. If these change before confirmation, restore refuses without deleting
anything; reopen the file and review a fresh preview. Pause mapping first if it
keeps changing. Blocks cannot be restored over your enrolled device positions;
use a separate copy instead. Existing exploration jobs are deliberately not reset
or rewound to match an older map.

After success the app refreshes the world list and selects the restored world/
dimension. Folder data refreshes as well. Read-only world streams reconnect for
fresh snapshots; device connections and credentials are not replaced.

## Validation and safety

- JSON format `cc-controller-world-backup`, scope `account-world-dimension`,
  version **1**. Unknown fields/versions and non-backup JSON are rejected.
- Maximum **64 MiB**, **250,000 block records**, and **100 folders** per file.
  Export refuses an oversized view rather than silently saving a partial backup.
- Coordinates, dimensions, names, duplicate coordinates, and Unicode-normalized
  duplicate folder names are validated before writes. Destination user/org block
  quotas apply, with replacement and copying accounted for differently.
- Overwrites require an explicit flag and matching preview revision. Scoped
  deletes/inserts/new-world creation are one transaction; failures roll back.
  SQLite serializes the revision check with observation/folder writes during restore.
- Browser sessions, CSRF/origin checks, rate limits, and auditing protect the API.
  Archive records cannot supply owner IDs, organisation IDs, device IDs, or keys.
  Exports and previews are private/no-store.

If deployed behind a reverse proxy, its request-body limit must also allow the
chosen backup size (up to 64 MiB plus the small import request envelope).

## API and verification

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/world-backups/export?world_id=…&dimension=…` | Download your current view's archive |
| POST | `/api/v1/world-backups/preview` | Validate `{"backup": archive}` and preview the destination |
| POST | `/api/v1/world-backups/import` | Restore the archive after confirmation |

Import accepts `backup`, `overwrite` (default false), `as_new` (default false), and
`expected_revision` from the preview. Overwrite and as_new cannot both be true.
Neither preview nor a rejected import changes map/folder data.

Rebuild backend and frontend after updating; install updated frontend dependencies
for Radix Alert Dialog. No database reset or turtle update is required.

Tests: `backend/tests/api/test_world_backups.py`,
`tests/frontend/world-backup.test.mjs`, and
`tests/frontend/viewport-menus-smoke.mjs` cover private export, separate worlds,
ID collision warnings, cancel/copy/overwrite, stale previews, quotas, rollback,
native saves, and browser download fallback. Browser fixtures use synthetic data
and do not modify real worlds.
