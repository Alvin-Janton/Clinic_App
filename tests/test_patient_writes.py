from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.seed import load_database
from patient_helpers import CONTACT_FIELDS, patient_summary


@pytest.fixture
def clinic(tmp_path):
    path = tmp_path / "clinic.sqlite3"
    load_database(db_path=path)
    app = create_app(path)
    with TestClient(app) as manager, TestClient(app) as volunteer, TestClient(app) as anonymous:
        for client, username in ((manager, "andy"), (volunteer, "elodie")):
            assert client.post("/api/login", json={"username": username, "password": "password"}).status_code == 200
        yield path, manager, volunteer, anonymous


def patient(**overrides):
    return {"first_name": " New ", "last_name": "Patient", "birth_date": "1990-02-10", **CONTACT_FIELDS, **overrides}


def test_patient_writes_require_login(clinic):
    _, _, _, anonymous = clinic
    assert anonymous.post("/api/records", json=patient()).status_code == 401
    assert anonymous.patch("/api/records/1", json={"first_name": "Changed"}).status_code == 401
    assert anonymous.get("/api/volunteers").status_code == 401


def test_manager_creates_edits_and_persists_patient(clinic):
    path, manager, _, _ = clinic
    created = manager.post("/api/records", json=patient(assigned_volunteer_id=2))
    assert created.status_code == 201
    record = created.json()
    assert patient_summary(record) == {"id": 201, "first_name": "New", "last_name": "Patient",
                      "birth_date": "1990-02-10", "assigned_volunteer_id": 2}
    assert record["phone_number"] == "+13055550101"
    assert manager.get("/api/records/201").json() == {"patient": record, "visits": []}
    assert manager.get("/api/records").json()["total"] == 201
    updated = manager.patch("/api/records/201", json={"last_name": " Updated ", "birth_date": "1988-02-29"})
    assert updated.status_code == 200
    assert updated.json() == {**record, "last_name": "Updated", "birth_date": "1988-02-29"}
    export = manager.post("/api/exports").json()
    assert export["patient_count"] == 201
    assert manager.get(export["view_url"]).json()["patients"][-1] == updated.json()
    with TestClient(create_app(path)) as restarted:
        restarted.post("/api/login", json={"username": "andy", "password": "password"})
        assert restarted.get("/api/records/201").json()["patient"] == updated.json()


def test_volunteer_creation_and_edit_are_scoped(clinic):
    _, manager, volunteer, _ = clinic
    created = volunteer.post("/api/records", json=patient())
    assert created.status_code == 201
    record = created.json()
    assert record["assigned_volunteer_id"] == 2
    url = f"/api/records/{record['id']}"
    assert volunteer.patch(url, json={"first_name": "Edited"}).status_code == 200
    assert manager.get(url).json()["patient"]["first_name"] == "Edited"
    assert manager.patch(url, json={"assigned_volunteer_id": 3}).status_code == 200
    # An existing session loses both read and write access immediately on reassignment.
    assert volunteer.get(url).status_code == 403
    assert volunteer.patch(url, json={"last_name": "Unauthorized"}).status_code == 403
    assert manager.get(url).json()["patient"]["last_name"] == "Patient"
    assert all(p["id"] != record["id"] for p in volunteer.get("/api/records?page_size=100").json()["items"])
    assert manager.patch(url, json={"assigned_volunteer_id": None}).json()["assigned_volunteer_id"] is None
    assert volunteer.patch(url, json={"last_name": "Unauthorized"}).status_code == 403
    assert manager.post("/api/records", json=patient()).json()["assigned_volunteer_id"] is None


@pytest.mark.parametrize("assignment", [None, 2, 3])
def test_volunteer_cannot_set_assignment_even_to_self_or_null(clinic, assignment):
    _, manager, volunteer, _ = clinic
    assert volunteer.post("/api/records", json=patient(assigned_volunteer_id=assignment)).status_code == 403
    own = volunteer.get("/api/records").json()["items"][0]
    response = volunteer.patch(f"/api/records/{own['id']}", json={
        "first_name": "Must not change", "assigned_volunteer_id": assignment,
    })
    assert response.status_code == 403
    assert patient_summary(manager.get(f"/api/records/{own['id']}").json()["patient"]) == own
    assert manager.get("/api/records").json()["total"] == 200


@pytest.mark.parametrize("assignment", [1, 9999, 0, -1, True, "2"])
def test_invalid_assignments_do_not_change_database(clinic, assignment):
    _, manager, _, _ = clinic
    before = manager.get("/api/records/1").json()["patient"]
    assert manager.post("/api/records", json=patient(assigned_volunteer_id=assignment)).status_code == 422
    assert manager.patch("/api/records/1", json={
        "first_name": "Must not change", "assigned_volunteer_id": assignment,
    }).status_code == 422
    assert manager.get("/api/records/1").json()["patient"] == before
    assert manager.get("/api/records").json()["total"] == 200


def test_validation_and_missing_patient(clinic):
    _, manager, _, _ = clinic
    tomorrow = (datetime.now(timezone.utc).date() + timedelta(days=1)).isoformat()
    invalid_fields = [
        {"first_name": "  "}, {"last_name": "x" * 101}, {"first_name": None},
        {"last_name": None}, {"birth_date": None}, {"birth_date": "1990-02-30"},
        {"birth_date": tomorrow}, {"id": 999}, {"role": "manager"},
    ]
    before = manager.get("/api/records/1").json()["patient"]
    for fields in invalid_fields:
        assert manager.post("/api/records", json=patient(**fields)).status_code == 422
        assert manager.patch("/api/records/1", json=fields).status_code == 422
    assert manager.post("/api/records", json={"first_name": "Missing"}).status_code == 422
    assert manager.patch("/api/records/1", json={}).status_code == 422
    assert manager.patch("/api/records/9999", json={"first_name": "Missing"}).status_code == 404
    assert manager.get("/api/records/1").json()["patient"] == before
    assert manager.get("/api/records").json()["total"] == 200


def test_volunteer_directory_is_manager_only(clinic):
    _, manager, volunteer, _ = clinic
    assert volunteer.get("/api/volunteers").status_code == 403
    directory = manager.get("/api/volunteers").json()["items"]
    assert {row["id"] for row in directory} == {2, 3, 4}
    assert all(set(row) == {"id", "username", "first_name", "last_name", "role", "is_active"} for row in directory)
    assert all(row["role"] == "volunteer" and row["is_active"] is True for row in directory)


def test_patient_write_logs_include_success_and_denial_without_patient_fields(clinic):
    _, manager, volunteer, anonymous = clinic
    created = manager.post("/api/records", json=patient(assigned_volunteer_id=3)).json()
    url = f"/api/records/{created['id']}"
    assert manager.patch(url, json={"last_name": "SecretMedicalName"}).status_code == 200
    assert volunteer.patch(url, json={"last_name": "Denied"}).status_code == 403
    assert anonymous.post("/api/records", json=patient()).status_code == 401
    creates = manager.get("/api/access-logs?event_type=patient&action=create&order=oldest").json()["items"]
    updates = manager.get("/api/access-logs?event_type=patient&action=update&order=oldest").json()["items"]
    assert [(r["user_id"], r["patient_id"], r["status_code"]) for r in creates] == [
        (1, created["id"], 201), (None, None, 401),
    ]
    assert [(r["user_id"], r["patient_id"], r["status_code"]) for r in updates] == [
        (1, created["id"], 200), (2, created["id"], 403),
    ]
    assert "SecretMedicalName" not in manager.get("/api/access-logs").text
