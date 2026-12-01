import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.seed import load_database
from patient_helpers import CONTACT_FIELDS


@pytest.fixture
def clinic(tmp_path):
    path = tmp_path / "clinic.sqlite3"
    load_database(db_path=path)
    app = create_app(path)
    with TestClient(app) as manager, TestClient(app) as volunteer, TestClient(app) as other, TestClient(app) as anonymous:
        for client, username in ((manager, "andy"), (volunteer, "elodie"), (other, "jacob")):
            assert client.post("/api/login", json={"username": username, "password": "password"}).status_code == 200
        patients = {}
        for name, assignment in (("own", 2), ("other", 3), ("unassigned", None)):
            patients[name] = manager.post("/api/records", json={
                "first_name": "Visit", "last_name": name, "birth_date": "1990-02-10",
                **CONTACT_FIELDS,
                "assigned_volunteer_id": assignment,
            }).json()["id"]
        yield path, app, manager, volunteer, other, anonymous, patients


def visit(**overrides):
    return {"scheduled_at": "2026-12-01T09:30:00-05:00", "reason": " Bloodwork ", **overrides}


def url(patient_id, visit_id=None):
    base = f"/api/records/{patient_id}/visits"
    return base if visit_id is None else f"{base}/{visit_id}"


def test_create_update_persist_and_export_visits(clinic):
    path, _, manager, volunteer, _, _, patients = clinic
    patient_id = patients["own"]
    old_export = manager.post("/api/exports").json()
    created = volunteer.post(url(patient_id), json=visit())
    assert created.status_code == 201
    saved = created.json()
    assert saved == {"id": 251, "patient_id": patient_id, "recorded_by_user_id": 2,
                     "scheduled_at": "2026-12-01T09:30:00-05:00", "reason": "Bloodwork", "status": "scheduled"}
    updated = manager.patch(url(patient_id, saved["id"]), json={"status": "arrived"})
    assert updated.status_code == 200
    assert updated.json() == {**saved, "status": "arrived"}
    # Changing status does not replace the original creator or other visit fields.
    assert volunteer.get(f"/api/records/{patient_id}").json()["visits"] == [updated.json()]
    new_export = manager.post("/api/exports").json()
    assert old_export["visit_count"] == 250
    assert len(manager.get(old_export["view_url"]).json()["visits"]) == 250
    assert new_export["visit_count"] == 251
    assert manager.get(new_export["view_url"]).json()["visits"][-1] == updated.json()
    with TestClient(create_app(path)) as restarted:
        restarted.post("/api/login", json={"username": "andy", "password": "password"})
        assert restarted.get(f"/api/records/{patient_id}").json()["visits"] == [updated.json()]


def test_manager_can_manage_any_patient_and_volunteers_are_scoped(clinic):
    _, _, manager, volunteer, other, _, patients = clinic
    for key in ("own", "other", "unassigned"):
        created = manager.post(url(patients[key]), json=visit())
        assert created.status_code == 201
        assert created.json()["recorded_by_user_id"] == 1
        assert manager.patch(url(patients[key], created.json()["id"]), json={"status": "cancelled"}).status_code == 200
        if key != "own":
            assert volunteer.post(url(patients[key]), json=visit()).status_code == 403
            assert volunteer.patch(url(patients[key], created.json()["id"]), json={"status": "arrived"}).status_code == 403
            assert manager.get(f"/api/records/{patients[key]}").json()["visits"] == [{**created.json(), "status": "cancelled"}]
        else:
            # Permission follows patient assignment, not who originally recorded the visit.
            assert volunteer.patch(url(patients[key], created.json()["id"]), json={"status": "arrived"}).status_code == 200
            assert other.post(url(patients[key]), json=visit()).status_code == 403


def test_reassignment_revokes_visit_writes_for_existing_session(clinic):
    _, _, manager, volunteer, other, _, patients = clinic
    patient_id = patients["own"]
    created = volunteer.post(url(patient_id), json=visit()).json()
    assert manager.patch(f"/api/records/{patient_id}", json={"assigned_volunteer_id": 3}).status_code == 200
    assert volunteer.post(url(patient_id), json=visit()).status_code == 403
    assert volunteer.patch(url(patient_id, created["id"]), json={"status": "missed"}).status_code == 403
    assert other.patch(url(patient_id, created["id"]), json={"status": "arrived"}).status_code == 200
    assert other.post(url(patient_id), json=visit()).status_code == 201
    assert manager.patch(f"/api/records/{patient_id}", json={"assigned_volunteer_id": None}).status_code == 200
    assert other.patch(url(patient_id, created["id"]), json={"status": "missed"}).status_code == 403
    assert manager.get(f"/api/records/{patient_id}").json()["visits"][0]["status"] == "arrived"


def test_visit_id_cannot_be_used_under_different_patient(clinic):
    _, _, manager, volunteer, _, _, patients = clinic
    foreign_visit = manager.post(url(patients["other"]), json=visit()).json()
    # Attack: substitute an allowed patient ID while retaining someone else's visit ID.
    for client in (volunteer, manager):
        response = client.patch(url(patients["own"], foreign_visit["id"]), json={"status": "arrived"})
        assert response.status_code == 404
    assert manager.get(f"/api/records/{patients['other']}").json()["visits"] == [foreign_visit]
    assert volunteer.patch(url(patients["own"], 99999), json={"status": "arrived"}).status_code == 404
    assert manager.post(url(99999), json=visit()).status_code == 404
    assert manager.patch(url(99999, foreign_visit["id"]), json={"status": "arrived"}).status_code == 404


def test_visit_writes_require_live_session(clinic):
    _, app, manager, volunteer, _, anonymous, patients = clinic
    created = manager.post(url(patients["own"]), json=visit()).json()
    for client in (anonymous, volunteer):
        if client is volunteer:
            for session in app.state.sessions.values():
                if session["user_id"] == 2:
                    session["expires_at"] = 0
        assert client.post(url(patients["own"]), json=visit()).status_code == 401
        assert client.patch(url(patients["own"], created["id"]), json={"status": "arrived"}).status_code == 401


def test_visit_validation_and_status_changes(clinic):
    _, _, manager, _, _, _, patients = clinic
    base = url(patients["own"])
    invalid = [
        {"reason": "   "}, {"reason": "x" * 201}, {"reason": None},
        {"scheduled_at": "not-a-date"}, {"scheduled_at": "2026-02-30T09:00:00Z"},
        {"scheduled_at": "2026-12-01T09:00:00"}, {"scheduled_at": "2026-12-01"},
        {"scheduled_at": 1796117400}, {"scheduled_at": None},
        {"status": "completed"}, {"status": None}, {"recorded_by_user_id": 3},
        {"patient_id": patients["other"]}, {"id": 9999},
    ]
    for fields in invalid:
        assert manager.post(base, json=visit(**fields)).status_code == 422
    assert manager.post(base, json={"reason": "Missing time"}).status_code == 422
    assert manager.post(base, json={"scheduled_at": "2026-12-01T09:00:00Z"}).status_code == 422
    assert manager.get(f"/api/records/{patients['own']}").json()["visits"] == []
    created = manager.post(base, json=visit(status="missed")).json()
    target = url(patients["own"], created["id"])
    for payload in ({}, {"status": None}, {"status": "completed"}, {"status": 1},
                    {"status": "arrived", "recorded_by_user_id": 3},
                    {"status": "arrived", "patient_id": patients["other"]},
                    {"status": "arrived", "reason": "Changed"},
                    {"status": "arrived", "scheduled_at": "2026-12-02T09:00:00Z"}):
        assert manager.patch(target, json=payload).status_code == 422
    assert manager.get(f"/api/records/{patients['own']}").json()["visits"] == [created]
    for status in ("scheduled", "arrived", "missed", "cancelled", "cancelled"):
        updated = manager.patch(target, json={"status": status})
        assert updated.status_code == 200
        assert updated.json() == {**created, "status": status}


def test_visit_order_respects_timezone_offsets(clinic):
    _, _, manager, _, _, _, patients = clinic
    patient_id = patients["own"]
    later = manager.post(url(patient_id), json=visit(scheduled_at="2026-12-01T09:00:00-05:00")).json()
    earlier = manager.post(url(patient_id), json=visit(scheduled_at="2026-12-01T10:00:00Z")).json()
    assert manager.get(f"/api/records/{patient_id}").json()["visits"] == [earlier, later]


def test_visit_attempt_logs_contain_metadata_not_visit_content(clinic):
    _, _, manager, volunteer, _, anonymous, patients = clinic
    patient_id = patients["other"]
    created = manager.post(url(patient_id), json=visit(reason="SensitiveVisitReason")).json()
    assert manager.patch(url(patient_id, created["id"]), json={"status": "arrived"}).status_code == 200
    assert volunteer.post(url(patient_id), json=visit()).status_code == 403
    assert volunteer.patch(url(patient_id, created["id"]), json={"status": "missed"}).status_code == 403
    assert anonymous.post(url(patient_id), json=visit()).status_code == 401
    assert manager.post(url(patient_id), json=visit(reason="")).status_code == 422
    creates = manager.get("/api/access-logs?event_type=patient&action=create_visit&order=oldest").json()["items"]
    updates = manager.get("/api/access-logs?event_type=patient&action=update_visit_status&order=oldest").json()["items"]
    assert [(r["user_id"], r["status_code"]) for r in creates] == [(1, 201), (2, 403), (None, 401), (1, 422)]
    assert [(r["user_id"], r["status_code"]) for r in updates] == [(1, 200), (2, 403)]
    assert all(r["patient_id"] == patient_id for r in creates + updates)
    assert "SensitiveVisitReason" not in manager.get("/api/access-logs").text
