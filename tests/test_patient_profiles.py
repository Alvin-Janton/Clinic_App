from contextlib import closing
from datetime import datetime, timedelta, timezone
import json

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.db import connect
from backend.migrate import migrate_database
from backend import migrate, seed
from backend.patient_models import CLINIC_ZONE
from backend.patient_schema import PROFILE_SCHEMA
from patient_helpers import CONTACT_FIELDS


@pytest.fixture
def clinic(tmp_path):
    path = tmp_path / "profiles.sqlite3"
    seed.load_database(db_path=path)
    app = create_app(path)
    with TestClient(app) as manager, TestClient(app) as volunteer, TestClient(app) as other, TestClient(app) as anonymous:
        for client, username in ((manager, "andy"), (volunteer, "elodie"), (other, "jacob")):
            assert client.post("/api/login", json={"username": username, "password": "password"}).status_code == 200
        patients = []
        for assignment in (2, 3, None):
            response = manager.post("/api/records", json={
                "first_name": "Profile", "last_name": "Example", "birth_date": "1990-01-01",
                **CONTACT_FIELDS, "assigned_volunteer_id": assignment,
            })
            assert response.status_code == 201, response.text
            patients.append(response.json()["id"])
        yield path, app, manager, volunteer, other, anonymous, patients


def contact(**overrides):
    return {"first_name": "Contact", "last_name": "Example", "relationship": "sister",
            "phone_number": "1 (305) 555-0102", "is_emergency_contact": True, **overrides}


def report(**overrides):
    return {"collection_status": "medications_reported", "reported_on": "2026-01-01",
            "items": [{"medication_name": "Synthetic report", "reported_dose": "as reported", "reported_frequency": ""}], **overrides}


def test_registration_contact_validation_and_legacy_completion(clinic):
    path, _, manager, _, _, _, _ = clinic
    payload = {"first_name": "Household", "last_name": "Example", "birth_date": "1990-01-01", **CONTACT_FIELDS}
    for field in CONTACT_FIELDS:
        omitted = {key: value for key, value in payload.items() if key != field}
        assert manager.post("/api/records", json=omitted).status_code == 422
        assert manager.post("/api/records", json={**payload, field: None}).status_code == 422
        assert manager.post("/api/records", json={**payload, field: " "}).status_code == 422
    for overrides in ({"phone_number": "305-CALL-NOW"}, {"phone_number": "5550101"},
                      {"email": "bad@email"}, {"postal_code": "3311"}, {"postal_code": "331011234"},
                      {"state": "XX"}, {"city": "x" * 101}, {"address_line_1": "x" * 151},
                      {"medication_collection_status": "none_reported"}):
        response = manager.post("/api/records", json={**payload, **overrides})
        assert response.status_code == 422, response.text
        assert all("input" not in issue for issue in response.json()["detail"])
    valid = {**payload, "state": "fl", "postal_code": "01234-5678", "email": " ", "address_line_2": " "}
    one = manager.post("/api/records", json=valid).json()
    two = manager.post("/api/records", json=valid).json()
    assert one["id"] != two["id"]  # Shared household contacts are allowed.
    assert one["phone_number"] == "+13055550101" and one["state"] == "FL"
    assert one["postal_code"] == "01234-5678" and one["email"] is None and one["address_line_2"] is None
    assert one["medication_collection_status"] == "not_collected"
    # Old fixture records are incomplete, not silently invented or rejected on unrelated updates.
    with closing(connect(path)) as db, db:
        db.execute("UPDATE patients SET phone_number = NULL WHERE id = 1")
    assert manager.get("/api/records/1").json()["patient"]["phone_number"] is None
    assert manager.patch("/api/records/1", json={"first_name": "Legacy"}).status_code == 200
    assert manager.patch("/api/records/1", json={"phone_number": None}).status_code == 422
    updated = manager.patch("/api/records/1", json=CONTACT_FIELDS).json()
    assert updated["phone_number"] == "+13055550101"
    with closing(connect(path)) as db:
        assert db.execute("SELECT postal_code FROM patients WHERE id=?", (one["id"],)).fetchone()[0] == "01234-5678"


def test_contacts_crud_parent_scope_actor_metadata_and_persistence(clinic):
    path, _, manager, volunteer, other, anonymous, (own, foreign, _) = clinic
    base = f"/api/records/{own}/contacts"
    assert anonymous.get(base).status_code == 401
    assert anonymous.post(base, json=contact()).status_code == 401
    assert other.get(base).status_code == 403
    assert other.post(base, json=contact()).status_code == 403
    created = volunteer.post(base, json=contact()).json()
    assert created["patient_id"] == own and created["is_emergency_contact"] is True
    assert created["phone_number"] == "+13055550102"
    assert created["created_by_user_id"] == created["updated_by_user_id"] == 2
    assert datetime.fromisoformat(created["created_at"]).utcoffset().total_seconds() == 0
    item_url = f"{base}/{created['id']}"
    foreign_contact = manager.post(f"/api/records/{foreign}/contacts", json=contact()).json()
    assert volunteer.patch(f"{base}/{foreign_contact['id']}", json={"last_name": "Must not change"}).status_code == 404
    assert volunteer.delete(f"{base}/{foreign_contact['id']}").status_code == 404
    assert other.patch(item_url, json={"last_name": "Denied"}).status_code == 403
    assert other.delete(item_url).status_code == 403
    assert anonymous.patch(item_url, json={"last_name": "Denied"}).status_code == 401
    assert anonymous.delete(item_url).status_code == 401
    for invalid in ({}, {"first_name": None}, {"phone_number": None}, {"is_emergency_contact": None},
                    {"is_emergency_contact": "true"}, {"created_by_user_id": 1}, {"patient_id": foreign}, {"relationship": " "}):
        assert volunteer.patch(item_url, json=invalid).status_code == 422
    updated = manager.patch(item_url, json={"email": "", "relationship": "  caregiver  "}).json()
    assert updated["created_at"] == created["created_at"] and updated["created_by_user_id"] == 2
    assert updated["updated_by_user_id"] == 1 and updated["email"] is None and updated["relationship"] == "caregiver"
    with TestClient(create_app(path)) as restarted:
        restarted.post("/api/login", json={"username": "andy", "password": "password"})
        assert restarted.get(base).json()["items"] == [updated]
    manager.patch(f"/api/records/{own}", json={"assigned_volunteer_id": 3})
    assert volunteer.get(base).status_code == 403
    assert volunteer.patch(item_url, json={"first_name": "Denied"}).status_code == 403
    assert volunteer.delete(item_url).status_code == 403
    assert other.delete(item_url).status_code == 204
    assert other.get(base).json()["items"] == []
    assert manager.get("/api/records/999999/contacts").status_code == 404
    assert manager.get("/api/records/999999999999999999999/contacts").status_code == 422


def test_medication_collection_invariants_and_no_partial_writes(clinic):
    _, _, manager, volunteer, _, _, (own, _, _) = clinic
    url = f"/api/records/{own}/medications"
    before = manager.get(url).json()
    assert before == {"collection_status": "not_collected", "reported_on": None, "updated_at": None, "updated_by_user_id": None, "items": []}
    saved = volunteer.put(url, json=report()).json()
    assert saved["collection_status"] == "medications_reported" and saved["updated_by_user_id"] == 2
    assert saved["items"][0]["recorded_by_user_id"] == 2
    assert saved["items"][0]["reported_frequency"] is None
    assert saved["items"][0]["patient_id"] == own
    tomorrow = (datetime.now(CLINIC_ZONE).date() + timedelta(days=1)).isoformat()
    for invalid in (report(items=[]), report(collection_status="none_reported"), report(reported_on=None),
                    report(reported_on=tomorrow), report(collection_status="not_collected"),
                    report(items=[{"medication_name": "Valid"}, {"medication_name": " "}]),
                    report(items=[{"medication_name": "x" * 151}]),
                    report(items=[{"medication_name": "Test", "recorded_by_user_id": 1}]),
                    {**report(), "patient_id": 5}):
        response = volunteer.put(url, json=invalid)
        assert response.status_code == 422, response.text
        assert manager.get(url).json() == saved
    none = manager.put(url, json={"collection_status": "none_reported", "reported_on": "2026-01-02", "items": []}).json()
    assert none["items"] == [] and none["collection_status"] == "none_reported" and none["updated_by_user_id"] == 1
    cleared = volunteer.put(url, json={"collection_status": "not_collected", "items": []}).json()
    assert cleared["reported_on"] is None and cleared["collection_status"] == "not_collected"
    patient = manager.get(f"/api/records/{own}").json()["patient"]
    assert patient["medication_collection_status"] == "not_collected" and patient["medications_updated_by_user_id"] == 2


def test_medications_ownership_deactivation_expiry_and_export_snapshot(clinic):
    path, app, manager, volunteer, other, anonymous, (own, foreign, unassigned) = clinic
    url = f"/api/records/{own}/medications"
    for client, expected in ((anonymous, 401), (other, 403)):
        assert client.get(url).status_code == expected
        assert client.put(url, json=report()).status_code == expected
    for patient in (foreign, unassigned):
        assert volunteer.put(f"/api/records/{patient}/medications", json=report()).status_code == 403
    assert manager.put(url, json=report()).status_code == 200
    assert manager.post(f"/api/records/{own}/contacts", json=contact()).status_code == 201
    exported = manager.post("/api/exports").json()
    assert exported["contact_count"] == exported["medication_count"] == 1
    snapshot = manager.get(exported["view_url"]).json()
    assert snapshot["contacts"][0]["patient_id"] == own and snapshot["medications"][0]["patient_id"] == own
    assert next(p for p in snapshot["patients"] if p["id"] == own)["phone_number"] == "+13055550101"
    manager.put(url, json=report(collection_status="none_reported", items=[]))
    assert manager.get(exported["view_url"]).json() == snapshot
    assert volunteer.get(exported["view_url"]).status_code == 403
    manager.patch(f"/api/records/{own}", json={"assigned_volunteer_id": 3})
    assert volunteer.put(url, json=report()).status_code == 403
    manager.post("/api/volunteers/3/deactivate")
    assert other.get(url).status_code == other.put(url, json=report()).status_code == 401
    for session in app.state.sessions.values():
        if session["user_id"] == 2:
            session["expires_at"] = 0
    assert volunteer.get("/api/overview").status_code == 401
    manager.post("/api/logout")
    assert manager.get(exported["view_url"]).status_code == 401
    with TestClient(create_app(path)) as restarted:
        restarted.post("/api/login", json={"username": "andy", "password": "password"})
        assert restarted.get(url).json()["collection_status"] == "none_reported"


@pytest.mark.parametrize("day,timestamps", [
    ("2026-03-08", ["2026-03-08T04:59:59Z", "2026-03-08T05:00:00Z", "2026-03-09T03:59:59Z", "2026-03-09T04:00:00Z"]),
    ("2026-11-01", ["2026-11-01T03:59:59Z", "2026-11-01T04:00:00Z", "2026-11-02T04:59:59Z", "2026-11-02T05:00:00Z"]),
])
def test_overview_visit_lists_scope_dates_pagination_and_dst(clinic, day, timestamps):
    path, _, manager, volunteer, _, anonymous, (own, foreign, _) = clinic
    with closing(connect(path)) as db, db:
        for patient in (own, foreign):
            for index, stamp in enumerate(timestamps):
                db.execute("INSERT INTO visits (patient_id, recorded_by_user_id, scheduled_at, status, reason) VALUES (?,1,?,?,?)",
                           (patient, stamp, "scheduled" if index % 2 else "arrived", "synthetic"))
    assert anonymous.get("/api/overview").status_code == anonymous.get("/api/visits").status_code == 401
    params = {"start_date": day, "end_date": day, "page_size": 1}
    visits = volunteer.get("/api/visits", params=params).json()
    second = volunteer.get("/api/visits", params={**params, "page": 2}).json()
    assert visits["total"] == second["total"] == 2
    assert visits["items"][0]["scheduled_at"] == timestamps[1]
    assert second["items"][0]["scheduled_at"] == timestamps[2]
    assert all(v["patient_id"] == own for v in visits["items"] + second["items"])
    assert "phone_number" not in visits["items"][0]
    assert manager.get("/api/visits", params=params).json()["total"] == 4
    filtered = volunteer.get("/api/visits", params={**params, "status": "scheduled"}).json()
    assert filtered["total"] == 1
    summary = volunteer.get("/api/overview", params={"date": day}).json()
    assert summary["visit_count"] == 2 and summary["timezone"] == "America/New_York"
    assert summary["status_counts"] == {"scheduled": 1, "arrived": 1, "missed": 0, "cancelled": 0}
    assert summary["patient_count"] == volunteer.get("/api/records").json()["total"]
    assert manager.get("/api/overview", params={"date": day}).json()["visit_count"] == 4
    manager.patch(f"/api/records/{own}", json={"assigned_volunteer_id": 3})
    assert volunteer.get("/api/overview", params={"date": day}).json()["visit_count"] == 0
    assert volunteer.get("/api/visits", params=params).json()["items"] == []
    assert manager.get("/api/visits?start_date=2026-12-02&end_date=2026-12-01").status_code == 422
    assert manager.get("/api/visits?status=invalid").status_code == 422
    assert manager.get("/api/overview?date=9999-12-31").status_code == 422
    assert manager.get("/api/overview?date=1900-01-01").json()["visit_count"] == 0


def test_new_activity_logs_cover_denials_validation_and_no_sensitive_values(clinic):
    _, _, manager, volunteer, other, anonymous, (own, _, _) = clinic
    base = f"/api/records/{own}"
    created = volunteer.post(base + "/contacts", json=contact(first_name="SECRET_CONTACT", email="private@example.com")).json()
    volunteer.patch(base + f"/contacts/{created['id']}", json={"relationship": "SECRET_RELATIONSHIP"})
    volunteer.delete(base + f"/contacts/{created['id']}")
    other.post(base + "/contacts", json=contact())
    anonymous.get(base + "/contacts")
    volunteer.put(base + "/medications", json=report(items=[{"medication_name": "SECRET_MEDICATION"}]))
    other.put(base + "/medications", json=report())
    volunteer.put(base + "/medications", json=report(items=[]))
    volunteer.get(base + "/medications")
    volunteer.get("/api/overview")
    volunteer.get("/api/visits")
    logs = manager.get("/api/access-logs?page_size=100").json()["items"]
    contacts = [r for r in logs if r["event_type"] == "contact"]
    assert sorted(r["status_code"] for r in contacts) == [200, 201, 204, 401, 403]
    assert all(r["patient_id"] == own for r in contacts)
    assert {r["action"] for r in contacts} == {"create_contact", "update_contact", "delete_contact", "list_contacts"}
    assert [r["status_code"] for r in manager.get("/api/access-logs?event_type=medication&action=save_medications&order=oldest").json()["items"]] == [200, 403, 422]
    assert manager.get("/api/access-logs?event_type=overview&action=view_overview").json()["total"] == 1
    assert manager.get("/api/access-logs?event_type=visit&action=list_visits").json()["total"] == 1
    text = json.dumps(logs)
    assert all(secret not in text for secret in ("SECRET_CONTACT", "SECRET_RELATIONSHIP", "SECRET_MEDICATION", "private@example.com", "305"))
    assert manager.get(base + "/contacts").headers["cache-control"] == "no-store"


def make_legacy(path):
    # Real pre-profile schema, rather than the upgraded fresh loader.
    with closing(connect(path)) as db, db:
        db.executescript(seed.SCHEMA)
        db.execute("INSERT INTO users (id,username,password_hash,first_name,last_name,role,is_active) VALUES (1,'old','unchanged','Old','Manager','manager',0)")
        db.execute("INSERT INTO patients VALUES (1,'Legacy','Example','1990-01-01',NULL)")
        db.execute("INSERT INTO visits VALUES (1,1,1,'2026-10-01T09:00:00-04:00','scheduled','Preserve')")
        db.execute("INSERT INTO activity_logs (occurred_at,user_id,event_type,action,status_code,patient_id) VALUES ('2026-01-01',1,'patient','view',200,1)")


def test_profile_migration_preserves_rows_backup_idempotence_and_indexes(tmp_path):
    path = tmp_path / "legacy.sqlite3"
    make_legacy(path)
    tables = ("users", "patients", "visits", "activity_logs", "export_access_logs", "volunteer_account_logs")
    with closing(connect(path)) as db:
        before = {table: [dict(row) for row in db.execute(f"SELECT * FROM {table}")] for table in tables}
    backup = migrate_database(path)
    assert backup and backup.is_file() and "before-patient-profile" in backup.name
    with closing(connect(path)) as db:
        for table in tables:
            rows = [dict(row) for row in db.execute(f"SELECT * FROM {table}")]
            if before[table]:
                assert [{k: row[k] for k in before[table][0]} for row in rows] == before[table]
            else:
                assert rows == []
        row = db.execute("SELECT * FROM patients").fetchone()
        assert row["phone_number"] is None and row["medication_collection_status"] == "not_collected"
        assert db.execute("PRAGMA foreign_key_check").fetchall() == []
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    with closing(connect(backup)) as db:
        assert "phone_number" not in {row["name"] for row in db.execute("PRAGMA table_info(patients)")}
    assert migrate_database(path) is None
    assert len(list(tmp_path.glob("*.before-*.sqlite3"))) == 1
    with closing(connect(path)) as db, db:
        db.execute("DROP INDEX idx_patient_contacts_patient")
    assert migrate_database(path) is not None
    assert migrate_database(path) is None


def test_failed_profile_migration_rolls_back_all_schema_changes(tmp_path, monkeypatch):
    path = tmp_path / "legacy.sqlite3"
    make_legacy(path)
    def fail(db):
        db.execute("ALTER TABLE patients ADD COLUMN phone_number TEXT")
        db.execute(PROFILE_SCHEMA[0])
        raise RuntimeError("Simulated migration failure")
    monkeypatch.setattr(migrate, "apply_profile_schema", fail)
    with pytest.raises(RuntimeError, match="Simulated"):
        migrate_database(path)
    with closing(connect(path)) as db:
        assert "phone_number" not in {row["name"] for row in db.execute("PRAGMA table_info(patients)")}
        assert not db.execute("SELECT name FROM sqlite_master WHERE name='patient_contacts'").fetchone()
        assert db.execute("SELECT COUNT(*) FROM patients").fetchone()[0] == 1
    assert len(list(tmp_path.glob("*.before-*.sqlite3"))) == 1
