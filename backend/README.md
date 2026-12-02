# Patient-profile backend: review stage

The schema/APIs and 24-patient showcase fixture are implemented. The bilingual frontend and opt-in preview mock now support the expanded profiles, related persons, and current medication reports. The fixture has eight patients per seeded volunteer, 36 October 1-7, 2026 visits, complete synthetic US contact information, and no initial related persons or medications. All medication states begin as `not_collected`. See the repository README for the showcase UI and walkthrough.

## Upgrade and review

From the project root:

```powershell
uv sync --dev
uv run python -m backend.migrate
uv run uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

Restart an already-running backend after updating it. Use `/docs` for the new APIs. The timezone-data dependency supports Eastern-time calendar boundaries on Windows.

Migration creates a consistent, Git-ignored backup before adding columns/tables/indexes and preserves existing accounts, password hashes, active flags, assignments, patients, visits, and logs. It is transactional and safe to rerun. Missing required database tables cause failure rather than reseeding. A current schema needs no changes or extra backup. Fresh loading uses the same profile schema helper.

Existing patients receive nullable contact columns and `not_collected` medication status. No addresses, report dates, or medication reports are invented. New registration requires contact information; unrelated partial updates can leave legacy gaps unchanged. Future full-patient forms will require their completion. Migration is independent of any future explicit showcase reset.

**Frontend limitation:** the old registration form does not supply required phone/address fields and therefore gets `422` until its planned update. Existing record reads, partial demographic edits, visits, accounts, and exports continue to work. New activity labels/filters and profile workflows are available through the API, not yet through the old UI/mock.

## Patient input and responses

New patient input:

```json
{
  "first_name": "Sample",
  "last_name": "Patient",
  "birth_date": "1990-02-10",
  "assigned_volunteer_id": 2,
  "phone_number": "(305) 555-0101",
  "email": "sample@example.com",
  "address_line_1": "100 Example Street",
  "address_line_2": null,
  "city": "Miami",
  "state": "FL",
  "postal_code": "33101"
}
```

Names, birth date, phone, address line 1, city, state, and ZIP are required. `email` and `address_line_2` are optional. Managers may omit/clear assignment; volunteers must omit `assigned_volunteer_id` and receive the assignment automatically. New assignments require an active volunteer.

- US phones accept formatting and an optional leading country code 1, storing `+1` followed by ten national digits. Extensions and international numbers are unsupported; normalization does not verify ownership.
- Names/city: trimmed 1–100 characters. Address lines: up to 150 characters. State: US state/DC code normalized uppercase. ZIP: five digits or ZIP+4, retained as text with leading zeros.
- Email: up to 254 characters, basic syntax validation, no deliverability/DNS check or email sending. Optional whitespace-only fields become `null`.
- Shared household names, phones, emails, and addresses are allowed. Required fields reject explicit null/blank values. Unknown fields and submitted actor/medication metadata are rejected.

`POST /api/records`, `PATCH /api/records/{id}`, patient detail, and exports include the added fields and medication collection metadata. The paginated patient list retains its compact original fields. Medication metadata cannot be edited through the patient PATCH route; use its collection endpoint.

## Related persons

| Method | Route | Response |
| --- | --- | --- |
| GET | `/api/records/{patient_id}/contacts` | `{items: [...]}` |
| POST | `/api/records/{patient_id}/contacts` | `201`, saved contact |
| PATCH | `/api/records/{patient_id}/contacts/{contact_id}` | `200`, saved contact |
| DELETE | `/api/records/{patient_id}/contacts/{contact_id}` | `204`, no response body |

Required creation fields: `first_name`, `last_name`, `relationship`, `phone_number`. Optional: `email`, boolean `is_emergency_contact` (default false). Relationship is trimmed free text up to 50 characters. Multiple emergency contacts are permitted. A related person is not a login account and receives no implicit data-access rights.

Rows in `patient_contacts` have patient ID, creation/update UTC times, and server-assigned creator/updater user IDs. Updates preserve original creator/time. PATCH accepts only supplied fields, allows email clearing, and rejects empty updates or null mandatory values. Both parent and child IDs must match for editing/removal.

## Patient-reported current medications

`GET /api/records/{patient_id}/medications` returns `collection_status`, `reported_on`, `updated_at`, `updated_by_user_id`, and `items`. Item rows include server-assigned ID, patient ID, recording actor/time, medication name, and optional reported dose/frequency.

`PUT` on the same route atomically replaces the entire current collection:

```json
{
  "collection_status": "medications_reported",
  "reported_on": "2026-10-07",
  "items": [
    {"medication_name": "Synthetic example", "reported_dose": null, "reported_frequency": null}
  ]
}
```

| State | Items | Report date |
| --- | --- | --- |
| `not_collected` | Empty | Must be absent/null |
| `none_reported` | Empty | Required, not in the future |
| `medications_reported` | At least one | Required, not in the future |

Names are required, trimmed 1–150 characters. Dose/frequency are optional text up to 100 characters. A collection is capped at 100 entries. Report dates use the clinic's current Eastern date for the future-date check. Invalid collections make no partial writes. Removing the final entry never silently switches to `none_reported`; explicitly submit a consistent state.

Saving creates current rows with server-generated IDs and recording metadata, and updates `medication_collection_status`, `medications_reported_on`, `medications_updated_at`, and `medications_updated_by_user_id` on the patient. Actor references cannot be supplied by clients. IDs do not represent longitudinal medication history. Concurrent saves are last-successful-save-wins. These are unverified patient reports, with no prescribing, dispensing, inventory, history, interactions, dosing advice, or clinical validation.

## Scoped visits and overview

- `GET /api/visits`: optional `start_date`, `end_date`, and `status`; `page` starts at 1, `page_size` defaults to 20 (maximum 100). Response: `total`, `page`, `items`. Status accepts `scheduled`, `arrived`, `missed`, `cancelled`.
- `GET /api/overview?date=2026-10-07`: response has `date`, `timezone`, `patient_count`, `visit_count`, four `status_counts`, and up to five chronological visit summaries for that date. Omitting date uses the current Eastern date.

Visit summaries contain the visit fields plus `patient_first_name`, `patient_last_name`, and `assigned_volunteer_id`, without phone/address. Sort is chronological instant, then ID. Date filters include whole Eastern calendar days; end date is inclusive. They correctly handle 23/25-hour daylight-saving days. An inverted range or unsupported terminal date returns `422`. An empty date honestly returns zero visits. The historical October fixture week is not treated as today's activity.

Managers see all patients/visits; volunteers see only currently assigned patients. Counts, filters, and pagination operate on the authorized subset. The new endpoints do not expose manager assignment-filter overrides.

## Security, logs, exports

All new routes require the existing session/active-account checks. Managers can manage all profiles; volunteers only their currently assigned profiles/collections. Reads use a consistent transaction; each write checks patient ownership inside its write transaction. Reassignment affects subsequent requests. New parent/child route IDs are positive signed-64-bit integers. Errors are `401` unauthenticated/expired, `403` unauthorized, `404` missing/mismatched record, and `422` invalid input. Sanitized validation errors omit submitted input values. Protected profile/summary responses use `Cache-Control: no-store`.

New `/api/access-logs` types/actions:

| Type | Actions |
| --- | --- |
| `contact` | `list_contacts`, `create_contact`, `update_contact`, `delete_contact` |
| `medication` | `view_medications`, `save_medications` |
| `overview` | `view_overview` |
| `visit` | `list_visits` |

They support the existing actor/outcome/action/type/order filters, capture denied/invalid attempts, and retain only metadata: actor, patient ID when applicable, action, status code, and UTC time. Contact values, medication contents, request bodies, and tokens are excluded. Existing legacy export-only logging is unchanged. The existing post-request log persistence is not atomic with the data write and is not a tamper-proof or complete clinical audit trail.

Exports now read `patients`, `visits`, `contacts`, and `medications` within one database read transaction. Creation metadata adds `contact_count`/`medication_count` to existing counts. Credentials/hashes/logs are excluded. Export creation remains manager-only, retrieval is bound to the creating manager session, old snapshots do not change after later edits, and logout/expiry/restart invalidation remains in place.

## Verification

```powershell
uv run python -m pytest -q
```

Tests use temporary databases and cover legacy preservation/backup/idempotence/rollback, required and optional validation, contact parent substitution, ownership/reassignment/deactivation, medication states/atomicity/persistence, scoped counts and pagination across both daylight-saving transitions, export snapshots, and sanitized attempt logs. Showcase-reset tests additionally check whole-fixture validation, unchanged accounts/password hashes/active flags, staff-ID remapping, log clearing, backups, and rollback on insert failure. No test resets the working database; ordinary migration never resets patients.

## Explicit showcase reset

With the backend stopped and schema migrated, run `uv run python -m backend.seed reset-showcase` from the project root. The loader's ordinary `load` action still refuses to overwrite an existing database. Reset first validates the full 24-patient/36-visit fixture, empty initial contacts/medications, synthetic contact formats, IDs/references, and eight-per-volunteer balance. All four seeded staff accounts must exist with the expected roles and be active. Missing/inactive accounts cause failure before mutation; they are never silently recreated or reactivated.

Reset makes a consistent `clinic.before-showcase-<UTC timestamp>-<suffix>.sqlite3` backup, takes a write lock, rechecks staff, clears patient-dependent rows and old activity/export/account demo logs, and inserts the validated fixture in one transaction. User rows, IDs, credentials, and active states are preserved, including extra accounts; fixture references map to existing staff IDs by username. Failed writes roll back all deletions. Restart the backend afterward so old sessions/export snapshots cannot survive the new patient-ID population. This command assumes all backend workers are stopped; it cannot clear another process's in-memory state. Previous fixture JSON is backed up before replacing the saved file during this showcase update.
