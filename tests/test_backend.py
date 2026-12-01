from datetime import date, datetime

import pytest
from fastapi.testclient import TestClient

from backend.app import create_app
from backend.seed import FIXTURE_PATH, load_database
from patient_helpers import CONTACT_FIELDS, patient_summary


@pytest.fixture
def clients(tmp_path):
    db_path = tmp_path / "test.sqlite3"
    load_database(FIXTURE_PATH, db_path)
    app = create_app(db_path)
    with TestClient(app) as manager, TestClient(app) as volunteer:
        yield manager, volunteer


def login(client, username):
    response = client.post("/api/login", json={"username": username, "password": "password"})
    assert response.status_code == 200
    return response.json()


def test_manager_patient_assignment_filters_and_pagination(clients):
    manager, _ = clients
    login(manager, "andy")
    patients = manager.get(manager.post("/api/exports").json()["view_url"]).json()["patients"]
    for assignment in (None, 2, 3, 4):
        query = "unassigned=true" if assignment is None else f"assigned_volunteer_id={assignment}"
        expected = [patient for patient in patients if patient["assigned_volunteer_id"] == assignment]
        found = []
        for page in range(1, (len(expected) + 6) // 7 + 1):
            response = manager.get(f"/api/records?{query}&page_size=7&page={page}")
            assert response.status_code == 200
            assert response.json()["total"] == len(expected)
            found.extend(response.json()["items"])
        assert found == [patient_summary(patient) for patient in expected]
    assert manager.get("/api/records?assigned_volunteer_id=99999").json()["total"] == 0
    assert manager.get("/api/records?assigned_volunteer_id=0").status_code == 422
    assert manager.get("/api/records?assigned_volunteer_id=2&unassigned=true").status_code == 400
    # Deactivation preserves assignments, so managers can still locate them for reassignment.
    manager.post("/api/volunteers/2/deactivate")
    assert manager.get("/api/records?assigned_volunteer_id=2").json()["total"] == sum(p["assigned_volunteer_id"] == 2 for p in patients)
    assert manager.get("/api/records").json()["total"] == 200


def test_volunteers_cannot_override_their_patient_scope_with_filters(clients):
    _, volunteer = clients
    assert volunteer.get("/api/records?unassigned=true").status_code == 401
    login(volunteer, "elodie")
    for query in ("assigned_volunteer_id=2", "assigned_volunteer_id=3", "unassigned=true"):
        response = volunteer.get(f"/api/records?{query}")
        assert response.status_code == 403
        assert "items" not in response.json()
    result = volunteer.get("/api/records?page_size=100").json()
    assert result["total"] > 0
    assert all(patient["assigned_volunteer_id"] == 2 for patient in result["items"])


def test_patient_name_search_combines_with_assignment_and_pagination(clients):
    manager, _ = clients
    login(manager, "andy")
    patients = manager.get(manager.post("/api/exports").json()["view_url"]).json()["patients"]
    for query in ("CAMILA", "herrera", "  cam  HER  ", "a", " "):
        for assignment in ("all", "unassigned", "2"):
            expected = [p for p in patients if
                        all(term in f"{p['first_name']} {p['last_name']}".lower() for term in query.lower().split())
                        and (assignment == "all" or p["assigned_volunteer_id"] == (None if assignment == "unassigned" else 2))]
            params = {"search": query, "page_size": 7}
            if assignment == "unassigned":
                params["unassigned"] = "true"
            elif assignment != "all":
                params["assigned_volunteer_id"] = assignment
            found = []
            for page in range(1, max(1, (len(expected) + 6) // 7) + 1):
                response = manager.get("/api/records", params={**params, "page": page})
                assert response.status_code == 200
                assert response.json()["total"] == len(expected)
                found.extend(response.json()["items"])
            assert found == [patient_summary(patient) for patient in expected]
    assert manager.get("/api/records", params={"search": "x" * 101}).status_code == 422


def test_name_search_treats_punctuation_and_sql_as_literal_text(clients):
    manager, _ = clients
    login(manager, "andy")
    patient = manager.post("/api/records", json={
        "first_name": "Anne-Marie", "last_name": "O'Neil_%", "birth_date": "1990-01-01",
        **CONTACT_FIELDS,
    }).json()
    for search in ("anne o'neil", "%", "_"):
        response = manager.get("/api/records", params={"search": search}).json()
        assert response["items"] == [patient_summary(patient)]
        assert response["total"] == 1
    assert manager.get("/api/records", params={"search": "' OR 1=1 --"}).json()["total"] == 0
    assert manager.get("/api/records").json()["total"] == 201


def test_volunteer_name_search_cannot_reveal_other_patients_or_counts(clients):
    manager, volunteer = clients
    assert volunteer.get("/api/records", params={"search": "Private"}).status_code == 401
    login(manager, "andy")
    login(volunteer, "elodie")
    for assignment in (None, 2, 3):
        manager.post("/api/records", json={
            "first_name": "Private", "last_name": "SearchExample", "birth_date": "1990-01-01",
            **CONTACT_FIELDS,
            "assigned_volunteer_id": assignment,
        })
    assert manager.get("/api/records", params={"search": "PRIVATE search"}).json()["total"] == 3
    response = volunteer.get("/api/records", params={"search": "PRIVATE search"}).json()
    assert response["total"] == 1
    assert len(response["items"]) == 1
    assert response["items"][0]["assigned_volunteer_id"] == 2
    assert volunteer.get("/api/records", params={"search": "PRIVATE", "assigned_volunteer_id": 3}).status_code == 403


def test_search_text_is_not_stored_in_access_logs(clients):
    manager, _ = clients
    login(manager, "andy")
    assert manager.get("/api/records", params={"search": "SensitiveSearchToken"}).json()["total"] == 0
    response = manager.get("/api/access-logs?event_type=patient&action=list").json()
    assert response["total"] == 1
    assert response["items"][0]["status_code"] == 200
    assert "SensitiveSearchToken" not in str(response)


def test_fixture_ranges_and_count(clients):
    manager, _ = clients
    login(manager, "andy")
    response = manager.post("/api/exports")
    assert response.status_code == 201
    assert response.json()["patient_count"] == 200
    assert response.json()["visit_count"] == 250
    payload = manager.get(response.json()["view_url"]).json()
    assert len(payload["patients"]) == 200
    assert len(payload["visits"]) == 250
    assert all(date(1986, 1, 1) <= date.fromisoformat(p["birth_date"]) <= date(1996, 9, 30)
               for p in payload["patients"])
    assert all(date(2026, 10, 1) <= datetime.fromisoformat(v["scheduled_at"]).date() <= date(2026, 10, 7)
               for v in payload["visits"])


def test_volunteer_cannot_create_or_view_export(clients):
    manager, volunteer = clients
    login(manager, "andy")
    login(volunteer, "elodie")
    view_url = manager.post("/api/exports").json()["view_url"]

    denied = volunteer.post("/api/exports")
    assert denied.status_code == 403
    assert "patients" not in denied.json()
    assert volunteer.get(view_url).status_code == 403


def test_exports_disappear_on_logout_and_new_login(clients):
    manager, _ = clients
    login(manager, "andy")
    view_url = manager.post("/api/exports").json()["view_url"]
    assert manager.get(view_url).status_code == 200
    assert manager.post("/api/logout").status_code == 200
    assert manager.get(view_url).status_code == 401
    login(manager, "andy")
    assert manager.get(view_url).status_code == 404


def test_volunteer_records_are_scoped(clients):
    manager, volunteer = clients
    login(manager, "andy")
    login(volunteer, "elodie")
    all_count = manager.get("/api/records").json()["total"]
    assigned = volunteer.get("/api/records?page_size=100").json()
    assert all_count == 200
    assert 0 < assigned["total"] < 200
    assert all(row["assigned_volunteer_id"] == 2 for row in assigned["items"])
    unassigned_patient = next(
        row["id"] for row in manager.get("/api/records?page_size=100").json()["items"]
        if row["assigned_volunteer_id"] != 2
    )
    assert volunteer.get(f"/api/records/{unassigned_patient}").status_code == 403
