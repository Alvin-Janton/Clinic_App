# Clinic management demo

**Backend overhaul review stage:** new patient contact fields, related persons, medication reporting, overview, and global visit APIs are ready for API review. See [the backend contract and migration notes](backend/README.md). The frontend and saved demo fixture are unchanged; the existing registration form will return validation errors until it is extended with the new required phone/address fields. Run `uv sync --dev`, migrate, and restart the backend before reviewing `/docs`.

This local showcase application uses synthetic data to demonstrate patient creation and editing, volunteer assignments, visit creation and status updates, volunteer account management, manager-only JSON exports, and access logging. The React frontend connects to a FastAPI backend with SQLite storage. Volunteers can manage only their assigned patients; managers control assignments, accounts, exports, and log review.

The **English / Español** toggle on the login page and workspace header switches interface labels, notices, common errors, and displayed dates without clearing forms or changing permissions. The browser remembers the preference using `localStorage` (`clinic-language`); open tabs on the same site also follow changes. Names, usernames, passwords, entered visit reasons, and exported JSON stay as written. Spanish interface copy lives in `frontend/src/translations.es.json`; browser-provided date pickers and native validation popups may follow the browser or operating system language.

## Data

`data/seed.json` is the saved, reviewable starting fixture generated once by `backend.seed`. It contains four demo users, 200 patients, and 250 visits dated October 1-7, 2026. The live SQLite database at `data/clinic.sqlite3` also retains records and accounts added through the app. The October dates describe the fixture, not a restriction on new visits. Database files and backups are ignored by Git; rebuilding from the fixture discards subsequent changes, so keep a backup when preserving a demonstration state.

The SQLite tables are `users`, `patients`, `visits`, `export_access_logs`, `activity_logs`, and `volunteer_account_logs`. Sessions and generated JSON exports exist only in backend memory. Restarting the server clears both. Logging out removes the current session and its exports, so an old export URL no longer returns data. All access logs persist in SQLite across logouts and restarts.

Managers can open **Access logs** to filter attempts by type (export, authentication, patient access, or volunteer accounts), actor, target account, action, and outcome, combine these filters, or change between newest and oldest first. Entries record UTC time, authenticated actor ID when available, action, and response status. The screen displays times in the browser's local timezone. Login attempts record a bounded, sanitized username; failed logins are labeled unverified and do not attribute the attempt to the account owner. Logout events use the authentication type and capture the user before removing a valid session. Logout remains idempotent: requests with expired or missing sessions return success and are logged as unauthenticated. Patient access logs cover both the patient list (`list` action, no patient ID) and individual records (`view` action, requested patient ID), including denied and invalid requests. Volunteer-account events separately identify the target account when known. Logs contain no medical details, passwords, session tokens, or export URLs. They share the database's backup and local-file-access limitations; they are not tamper-proof.

Logging for the patient list and logout uses the existing `activity_logs` schema and needs no database rebuild if that table is already present.

For an existing installation, use `uv run python -m backend.migrate` to apply schema updates without reseeding. The migration adds missing account-activity fields and the volunteer-account log table, creates a consistent backup before changes, and preserves records and log history. Fresh databases created with the seed loader already include the current schema.

Restart the backend after schema or backend-code updates. If a required log table is missing or unwritable, requests that require it fail rather than silently proceeding without a log entry. The seed loader is for a fresh database, not an upgrade of an existing demonstration state.

Demo logins are `andy`, `elodie`, `jacob`, and `kwesi`; all use the password `password`. This shared password is intentionally weak and is suitable only for the local synthetic-data demonstration. Passwords are stored as salted hashes, not plaintext, in SQLite.

## Setup and run

For an existing database, apply updates before starting the backend with `uv run python -m backend.migrate`. For a new installation with no database, load the saved fixture once using the seed command below instead.

Start the backend from the repository directory:

```powershell
uv sync --dev
uv run uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

The API documentation is at `http://127.0.0.1:8000/docs`. If the local SQLite file is absent, load it from the saved fixture once:

```powershell
uv run python -m backend.seed load
```

The loader refuses to overwrite an existing database. The fixture generator also refuses to overwrite `data/seed.json`; it is only needed to create a new fixture from scratch:

```powershell
uv run python -m backend.seed generate
```

In a second terminal, start the frontend:

```powershell
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173/`. Vite forwards `/api` requests to the backend on port 8000. Sign in as `andy` to create and view a JSON export, or as `elodie`, `jacob`, or `kwesi` to see the volunteer view and its denied export attempt. The export URL is temporary: logging out makes it unavailable.

## API

| Method and path | Purpose |
| --- | --- |
| `POST /api/login` | Sign in with `username` and `password`; sets an HTTP-only session cookie. |
| `POST /api/logout` | End the session and remove its in-memory exports. |
| `GET /api/me` | Return the signed-in user's identity and role. |
| `GET /api/records` | Return paginated patients; volunteers see only assigned patients. |
| `GET /api/records/{patient_id}` | Return one permitted patient and their visits. |
| `POST /api/records` | Create a patient; volunteers automatically receive the assignment, while managers may choose a volunteer or leave it empty. |
| `PATCH /api/records/{patient_id}` | Update supplied patient fields; volunteers can edit only their assigned patients, and only managers may supply an assignment. |
| `GET /api/volunteers` | Manager only; return volunteer IDs and names for assignment selection. |
| `POST /api/volunteers` | Manager only; create an active volunteer with a unique username and an individual password. |
| `POST /api/volunteers/{user_id}/deactivate` | Manager only; deactivate a volunteer and revoke their sessions without deleting history. |
| `POST /api/records/{patient_id}/visits` | Create a visit for a permitted patient; record the signed-in user as its creator. |
| `PATCH /api/records/{patient_id}/visits/{visit_id}` | Change only the status of a visit belonging to the permitted patient. |
| `POST /api/exports` | Manager only; create an in-memory JSON export and return its count and view URL. |
| `GET /api/exports/{id}` | Return the JSON only to the manager session that created it. |
| `GET /api/export-access-logs` | Manager only; paginated export attempt history with user, anonymous, action, outcome, and order filters. |
| `GET /api/access-logs` | Manager only; combined history with actor, target account, action, outcome, ordering and pagination filters; `event_type` accepts `export`, `authentication`, `patient`, or `volunteer_account`. |

The export creation response reports a patient count; the JSON view contains `patients` and `visits` arrays. A volunteer's export request returns `403` without a data payload. A new login does not recover exports from an old session.

### Volunteer accounts and migration

The `users` table now includes `is_active INTEGER NOT NULL DEFAULT 1`, constrained to `0` or `1`. New seed databases include this column. For an existing database, run the migration from the repository root before starting the updated backend:

```powershell
uv run python -m backend.migrate
```

The migration adds a missing activity column in place and defaults existing accounts to active only when the column is first added. It also creates the missing volunteer-account log table. It preserves users, password hashes, patients, visits, assignments, and existing logs. Before changing an old schema, it creates a consistent SQLite backup beside the database named `clinic.before-is-active-<timestamp>-<suffix>.sqlite3` or `clinic.before-volunteer-logs-<timestamp>-<suffix>.sqlite3`; these backups match the existing Git ignore rule for `data/*.sqlite3`. It refuses to create a missing database, and rerunning it when the schema is current makes no changes, creates no extra backup, and does not reactivate users. An alternate database can be selected with `--database <path>`. For a new installation, use the seed loader instead. Restart a running backend after updating the code; migration does not restart the server or regenerate data.

Managers can use `POST /api/volunteers` with:

```json
{
  "username": "new.volunteer",
  "first_name": "Sample",
  "last_name": "Volunteer",
  "password": "individual-demo-password"
}
```

Usernames are trimmed, converted to lowercase, and must contain 3-50 characters: ASCII letters, digits, `.`, `_`, or `-`, starting with a letter or digit. Names are trimmed and must contain 1-100 characters. Passwords must contain 8-128 characters and cannot consist only of whitespace; they are not trimmed. Each account has its own selected password, stored only as a salted hash using the existing hashing function. The seeded demo accounts retain their existing passwords. Username conflicts, including inactive accounts and differences in capitalization, return `409`; invalid fields return `422`. Clients cannot set the role or active state during creation. Creation always produces an active volunteer, never a manager.

The response is `201` with `id`, `username`, `first_name`, `last_name`, `role`, and a boolean `is_active`. Passwords and hashes are excluded from account responses, and validation errors omit submitted values so passwords cannot be echoed. Login and `/api/me` also include `is_active`. `GET /api/volunteers` returns active volunteers by default; managers can use `?include_inactive=true` for all volunteer accounts. Directory items use the same public account fields; no password information is returned.

`POST /api/volunteers/{user_id}/deactivate` returns `200` with the inactive account. Repeated deactivation is allowed. Missing accounts return `404`, and attempts to deactivate a manager return `400`. All management endpoints require a signed-in manager (`401` when unauthenticated, `403` for volunteers). Deactivation removes all of that volunteer's sessions in this process. Every authenticated API request also reads `is_active` from SQLite, blocking inactive users even if another process still holds an old session. Inactive login attempts return the same generic `401` as other invalid credentials. A request already executing when deactivation occurs is not cancelled.

Deactivation preserves historical visits, their creator IDs, patient assignments, and logs. Existing assignments remain for a manager to review and reassign; inactive volunteers disappear from the active assignment directory and cannot receive new assignments. An unchanged existing assignment can still be retained during a patient edit. The manager must unassign or reassign it to remove that association. There are no account deletion, reactivation, password-reset, or manager-creation endpoints in this slice.

Managers have a **Volunteers** workspace tab with an account list and All/Active/Inactive filters. **New volunteer** opens a form for names, a username, a password, and password confirmation. Password fields are masked, are cleared when the form closes or succeeds, and are not displayed in notifications or account lists. A duplicate username shows a recoverable error, including when the existing account is inactive. The page prevents duplicate submissions and temporarily disables navigation/sign-out while an account change is saving. Volunteers do not have this tab; backend role checks remain authoritative.

**Deactivate** opens an inline confirmation naming the volunteer and explaining that existing patient assignments remain. Cancelling does not change the account. Successful deactivation updates the status immediately and removes that account's deactivation action. A signed-in deactivated user returns to the sign-in screen on their next protected request; further login attempts are blocked. The UI does not promise an immediate push notification to other browsers.

New volunteer names are loaded dynamically for the manager's patient list, details, assignment selector, and visit attribution. Newly signed-in volunteers also see their own name correctly. Inactive accounts are labelled in the manager's patient views. A patient's existing inactive assignment remains visible in their edit form with an explanation; the manager can retain, clear, or replace it. Inactive users are not offered for new assignments. The seeded-account shortcuts remain available for the demo; newly created accounts use the regular username/password inputs. The optional preview adapter keeps synthetic accounts and their credentials only in tab memory, resets on reload, and is not suitable for real credentials or security testing.

### Patient creation and editing

All staff can use **Search patients** to find permitted patients by first name, last name, full name, or partial name fragments. Enter a query and choose **Search** or press Enter; **Clear search** removes it. Search accepts up to 100 characters, ignores surrounding/repeated whitespace, and matches every space-separated fragment within the combined name (for example `cam her` finds Camila Herrera). Matching uses SQLite's built-in lowercase behavior, which ignores case for ASCII letters; this demo does not provide accent-insensitive or full Unicode case folding. Punctuation, `%`, and `_` are literal text, not wildcards.

Search runs in the backend across the complete permitted set, combines with the manager's assignment filter, and updates totals and pagination. Volunteers' results and counts include only their assigned patients. Applying or clearing a search returns to page 1. Search does not change JSON export scope. The API is `GET /api/records?search=cam%20her`, optionally combined with assignment and pagination parameters. Application access-log entries record the list attempt without the search text; development-server URL logs may still contain query parameters. No migration or new dependency is required.

Managers can filter the patient list using **Patient assignment**: **All patients**, **Unassigned patients**, or any volunteer, including inactive volunteers with remaining assignments. Filtering runs in the backend so the patient count and pagination reflect the complete matching set. Changing the selection returns to page 1. Saving a reassignment refreshes the list; if the last matching patient leaves the current page, pagination moves to a valid page. A newly created patient that does not match the selected filter still opens in the details panel without changing the filter. JSON exports continue to include all clinic patients.

The API equivalents are `GET /api/records?assigned_volunteer_id=2` and `GET /api/records?unassigned=true`; both accept the existing `page` and `page_size` parameters. Sending both assignment filters together returns `400`. Volunteers have no assignment-filter control and requests to use either filter return `403`; their normal record list remains restricted to their own assigned patients. No schema migration is required for this filter.

Creation requires `first_name`, `last_name`, `birth_date`, `phone_number`, `address_line_1`, `city`, `state`, and `postal_code`. `email` and `address_line_2` are optional. See the [backend profile contract](backend/README.md) for validation and legacy-record behavior. Unknown fields are rejected. Creation returns `201` with the saved patient object; updates return `200`. New patients start with no visits and medication state `not_collected`.

A manager can create a patient with an optional `assigned_volunteer_id`, change an existing assignment, or explicitly send `null` to remove one. A new non-null assignment must refer to an active user whose role is `volunteer`; managers, nonexistent accounts, and inactive volunteers are rejected with `422`. For example:

```json
{
  "first_name": "Sample",
  "last_name": "Patient",
  "birth_date": "1990-02-10",
  "phone_number": "(305) 555-0101",
  "address_line_1": "100 Example Street",
  "city": "Miami",
  "state": "FL",
  "postal_code": "33101",
  "assigned_volunteer_id": 2
}
```

Permission policy for this slice: volunteers can create patients, which are automatically assigned to the signed-in volunteer, and edit demographic fields on patients currently assigned to them. Volunteers must omit `assigned_volunteer_id` completely on both creation and editing; supplying it returns `403`, including when its value is their own ID or `null`. Only managers control assignments. Reassignment immediately changes read and edit access for existing sessions.

`PATCH` changes only supplied fields. Omitted fields are preserved, explicit `null` is permitted only for `assigned_volunteer_id`, and an empty update is rejected with `422`. Missing patients return `404`; unauthenticated writes return `401`. Successful writes persist in SQLite and appear in subsequent record reads and new exports. Previously generated exports remain snapshots.

Patient creation and update attempts are recorded as patient events with `create` and `update` actions, including failures. Successful creation records the generated patient ID; update attempts record the requested ID. Logs retain event metadata, not submitted names or birth dates. These actions can be queried through `GET /api/access-logs?event_type=patient&action=update`. No schema change or database reload is required.

In the frontend, choose **New patient** from the patient workspace, or open a patient's details and choose **Edit patient**. Managers get a volunteer selector with an **Unassigned** option; volunteers see an explanation of automatic self-assignment or their editing permissions instead. The selector loads the current volunteer list from the backend. Saving is blocked if that list cannot be loaded, with a retry control, so an existing assignment cannot accidentally be cleared. Saving refreshes both patient details and the list; creation takes you to the last page to show the new record. Cancel leaves the record unchanged. The Access logs action filter includes patient creation and updates. Restart an older backend process before trying the forms; it must expose the new patient-write and volunteer-list routes.

The optional Lovable preview adapter also supports the forms using in-memory synthetic records. It remains a visual preview, does not persist changes across reloads, and does not replace backend validation or authorization.

### Visit creation and status updates

Use `POST /api/records/{patient_id}/visits` to add a visit. Supply `scheduled_at` as an ISO 8601 timestamp string with an explicit timezone (`Z` or an offset), and `reason` as 1-200 characters after trimming whitespace. `status` is optional and defaults to `scheduled`; accepted values are `scheduled`, `arrived`, `missed`, and `cancelled`. For example:

```json
{
  "scheduled_at": "2026-12-01T09:30:00-05:00",
  "reason": "bloodwork",
  "status": "scheduled"
}
```

Creation returns `201` with the saved visit object: `id`, `patient_id`, `recorded_by_user_id`, `scheduled_at`, `status`, and `reason`. The server sets the patient from the URL and the creator from the current session. Clients cannot supply or override either ID. Past and future visits are accepted; the October seed-data week is not an application restriction. Date-only values and timestamps without timezones are rejected to avoid ambiguous appointment times. The patient-detail response lists visits in chronological order, accounting for timezone offsets.

Use `PATCH /api/records/{patient_id}/visits/{visit_id}` with a body such as `{"status":"arrived"}` to change a status. It returns `200` with the saved visit. This endpoint accepts only `status`, preserves the original creator, scheduled time, reason, and patient, and rejects empty updates, null statuses, unknown fields, and invalid status values with `422`. Any of the four statuses may be selected, including corrections to an earlier status; this demo does not enforce a clinical transition policy. Reapplying the same status is allowed.

Managers can create and update visits for any patient, including unassigned patients. Volunteers can do so only for patients currently assigned to them, regardless of who created the visit. The assignment check and write share a database transaction so reassignment cannot occur between them. Reassignment or unassignment removes the former volunteer's write access even if their session remains active. Changing a visit ID while retaining an allowed patient ID cannot bypass this rule: the visit must belong to the patient in the URL. Unauthorized patients return `403`; missing patients or a visit not belonging to the requested, permitted patient return `404`. Missing or expired sessions return `401`.

Writes persist in the existing SQLite tables, appear in patient details and new exports, and require no database rebuild. Old exports remain snapshots. Creation and status-change attempts, including denials and invalid requests, use patient-type activity logs with `create_visit` and `update_visit_status` actions and the requested patient ID. Logs do not store visit reasons or submitted payloads; the status-change actor is recorded in the log while the visit's creator stays unchanged. For example, query `GET /api/access-logs?event_type=patient&action=update_visit_status` to review attempts. The existing log schema does not identify the individual visit ID or retain before/after statuses, so this is access-attempt history rather than a complete clinical change history.

In the frontend, open a patient record and choose **Add visit**. Enter a date and time, a reason, and an initial status. The form explicitly shows the device timezone used for entry, converts the time to a timestamp with a timezone, and displays saved visits in clinic time (Eastern, including the year and EST/EDT). Invalid local times during the spring daylight-saving gap are rejected. During the repeated fall hour, the device's timezone rules select the first occurrence; choosing the second occurrence is outside this demo's form capabilities.

Each visit has an **Update status** control. It saves only the selected status and preserves the original creator and other fields. Cancel discards the edit; saving is disabled until the status changes. Both forms show validation and service errors, prevent duplicate submissions, and refresh the timeline on success without reloading the page. While a save is in progress, other visit actions and the panel's close/edit controls are disabled.

Visit controls are shown only to managers or the patient's assigned volunteer, and every save is still authorized by the backend. If a manager reassigns a patient while a volunteer has the record open, the next attempted visit save is denied; the frontend clears those patient details, displays an access-restricted message, and refreshes the patient list. The Access logs screen includes **Create visit** and **Update visit status** filters and descriptive labels. The optional preview adapter mirrors visit permissions with in-memory data but is not a security boundary. Restart an older backend process before using the forms, or review the routes in its API documentation at `http://127.0.0.1:8000/docs`.

### Volunteer account logs

Volunteer creation and deactivation attempts are stored in `volunteer_account_logs` as `create_volunteer` and `deactivate_volunteer` actions under the `volunteer_account` log type. Each entry records UTC time, the authenticated actor when available, response status, and the target account ID and username when known. Invalid, denied, missing-account, duplicate-username, and repeated deactivation attempts are included. A malformed or unauthenticated creation may have no target metadata because the route did not process a validated account. Requested usernames without an account ID are labelled as requests rather than confirmed accounts. No passwords, hashes, names from form payloads, or session tokens are logged. Existing accounts do not receive retroactive creation events.

The Access logs page offers **Volunteer accounts**, **Create volunteer**, and **Deactivate volunteer** filters, separate **Actor** and **Target account** selectors, and existing outcome/sort controls. All filters combine. The **Target account** column shows the stored username and account ID; non-account events have no target. For API review, use `/api/access-logs?event_type=volunteer_account&action=deactivate_volunteer&target_user_id=2`. Historical entries remain available after deactivation. Attempt logging follows the app's existing middleware design: a failed log write can return an error after an account operation has already committed, so these logs do not provide an atomic transaction audit trail.

## Verification

```powershell
uv run python -m pytest -q
```

The tests check fixture counts and dates, volunteer export denial, assigned-record visibility, export removal on logout, persisted success and failure logs, manager-only monitoring, and combined filters and pagination. Patient-write tests cover creation and editing, input validation, assignment permissions, immediate access changes on reassignment, persistence across app restarts, inclusion in exports, and write-attempt logs. Visit-write tests cover manager and volunteer permissions, assignment revocation, substituting another patient's visit ID, missing/expired sessions, timestamp and status validation, creator preservation, timezone-aware ordering, persistence, export snapshots, and attempt logs. They use temporary databases and do not modify `data/clinic.sqlite3`.
