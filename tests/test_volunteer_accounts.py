from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from backend.app import COOKIE_NAME, create_app
from backend.db import connect, verify_password
from backend.migrate import migrate_database
from backend import seed
from patient_helpers import CONTACT_FIELDS


@pytest.fixture
def clinic(tmp_path):
    path = tmp_path / "clinic.sqlite3"
    seed.load_database(db_path=path)
    app = create_app(path)
    with TestClient(app) as manager, TestClient(app) as volunteer, TestClient(app) as anonymous:
        for client, username in ((manager, "andy"), (volunteer, "elodie")):
            assert client.post("/api/login", json={"username": username, "password": "password"}).status_code == 200
        yield path, app, manager, volunteer, anonymous


def account(**overrides):
    return {"username": " New.Volunteer ", "first_name": " New ", "last_name": "Volunteer",
            "password": "individual-demo-password", **overrides}


def test_manager_creates_volunteer_with_private_hashed_password(clinic):
    path, _, manager, _, anonymous = clinic
    response = manager.post("/api/volunteers", json=account())
    assert response.status_code == 201
    user = response.json()
    assert user == {"id": 5, "username": "new.volunteer", "first_name": "New", "last_name": "Volunteer",
                    "role": "volunteer", "is_active": True}
    with closing(connect(path)) as connection:
        stored = connection.execute("SELECT password_hash FROM users WHERE id = 5").fetchone()[0]
        assert verify_password(account()["password"], stored)
        assert stored != account()["password"]
    assert "password" not in response.text
    assert anonymous.post("/api/login", json={"username": "new.volunteer", "password": "password"}).status_code == 401
    assert anonymous.post("/api/login", json={"username": "NEW.VOLUNTEER", "password": account()["password"]}).json() == user
    assert anonymous.get("/api/me").json() == user
    assigned = manager.post("/api/records", json={
        "first_name": "Assigned", "last_name": "Patient", "birth_date": "1990-01-01", "assigned_volunteer_id": user["id"],
        **CONTACT_FIELDS,
    }).json()
    assert anonymous.get(f"/api/records/{assigned['id']}").status_code == 200
    assert "password_hash" not in manager.get("/api/volunteers?include_inactive=true").text


def test_account_management_is_manager_only(clinic):
    _, _, manager, volunteer, anonymous = clinic
    for client, status in ((anonymous, 401), (volunteer, 403)):
        assert client.post("/api/volunteers", json=account()).status_code == status
        assert client.post("/api/volunteers/3/deactivate").status_code == status
        assert client.get("/api/volunteers?include_inactive=true").status_code == status
    assert len(manager.get("/api/volunteers").json()["items"]) == 3
    assert manager.post("/api/volunteers/1/deactivate").status_code == 400
    assert manager.get("/api/me").json()["is_active"] is True
    assert manager.post("/api/volunteers/99999/deactivate").status_code == 404


def test_duplicate_usernames_include_inactive_and_normalized_names(clinic):
    _, _, manager, _, _ = clinic
    assert manager.post("/api/volunteers", json=account(username=" ANDY ")).status_code == 409
    assert manager.post("/api/volunteers", json=account()).status_code == 201
    assert manager.post("/api/volunteers", json=account(username="NEW.VOLUNTEER")).status_code == 409
    assert manager.post("/api/volunteers/5/deactivate").status_code == 200
    assert manager.post("/api/volunteers", json=account()).status_code == 409


def test_account_validation_never_echoes_password(clinic):
    _, _, manager, _, _ = clinic
    invalid = [
        {"username": "ab"}, {"username": "bad name"}, {"username": "x" * 51}, {"username": ""},
        {"first_name": "   "}, {"last_name": "x" * 101}, {"last_name": None},
        {"password": "short"}, {"password": " " * 8}, {"password": "x" * 129}, {"password": None},
        {"password": 12345678}, {"role": "manager"}, {"is_active": False}, {"id": 99},
    ]
    for overrides in invalid:
        response = manager.post("/api/volunteers", json=account(**overrides))
        assert response.status_code == 422
        assert "input" not in response.json()["detail"][0]
        assert "individual-demo-password" not in response.text
        assert '"short"' not in response.text
    assert len(manager.get("/api/volunteers").json()["items"]) == 3


def test_deactivation_revokes_all_sessions_and_preserves_history(clinic):
    path, app, manager, volunteer, _ = clinic
    with TestClient(app) as second_session:
        second_session.post("/api/login", json={"username": "elodie", "password": "password"})
        tokens = {token for token, session in app.state.sessions.items() if session["user_id"] == 2}
        assert len(tokens) == 2
        own = volunteer.get("/api/records").json()["items"][0]
        detail = volunteer.get(f"/api/records/{own['id']}").json()
        visits = detail["visits"]
        with closing(connect(path)) as connection:
            original_hash = connection.execute("SELECT password_hash FROM users WHERE id=2").fetchone()[0]
            visit_count = connection.execute("SELECT COUNT(*) FROM visits").fetchone()[0]
            log_count = connection.execute("SELECT COUNT(*) FROM activity_logs").fetchone()[0]
        result = manager.post("/api/volunteers/2/deactivate")
        assert result.status_code == 200
        assert result.json()["is_active"] is False
        assert not tokens.intersection(app.state.sessions)
        assert manager.post("/api/volunteers/2/deactivate").json() == result.json()
        for client in (volunteer, second_session):
            assert client.get("/api/me").status_code == 401
            assert client.get("/api/records").status_code == 401
            assert client.post(f"/api/records/{own['id']}/visits", json={
                "scheduled_at": "2026-12-01T09:00:00Z", "reason": "Denied",
            }).status_code == 401
            assert client.patch(f"/api/records/{own['id']}/visits/{visits[0]['id']}", json={"status": "arrived"}).status_code == 401
            assert client.post("/api/login", json={"username": "elodie", "password": "password"}).status_code == 401
        assert manager.get(f"/api/records/{own['id']}").json() == detail
        assert 2 not in {row["id"] for row in manager.get("/api/volunteers").json()["items"]}
        inactive = next(row for row in manager.get("/api/volunteers?include_inactive=true").json()["items"] if row["id"] == 2)
        assert inactive["is_active"] is False
        assert manager.post("/api/records", json={
            "first_name": "Denied", "last_name": "Assignment", "birth_date": "1990-01-01", "assigned_volunteer_id": 2,
            **CONTACT_FIELDS,
        }).status_code == 422
        other_patient = next(row for row in manager.get("/api/records").json()["items"] if row["assigned_volunteer_id"] != 2)
        assert manager.patch(f"/api/records/{other_patient['id']}", json={"assigned_volunteer_id": 2}).status_code == 422
        # Keeping an existing assignment is allowed; new assignments to an inactive user are not.
        assert manager.patch(f"/api/records/{own['id']}", json={"assigned_volunteer_id": 2, "first_name": "Updated"}).status_code == 200
        assert manager.patch(f"/api/records/{own['id']}", json={"assigned_volunteer_id": 3}).status_code == 200
        with closing(connect(path)) as connection:
            assert connection.execute("SELECT password_hash FROM users WHERE id=2").fetchone()[0] == original_hash
            assert connection.execute("SELECT COUNT(*) FROM visits").fetchone()[0] == visit_count
            assert connection.execute("SELECT COUNT(*) FROM activity_logs").fetchone()[0] >= log_count
    with TestClient(create_app(path)) as restarted:
        assert restarted.post("/api/login", json={"username": "elodie", "password": "password"}).status_code == 401


def test_active_check_blocks_stale_session_even_without_endpoint_revocation(clinic):
    path, app, _, volunteer, _ = clinic
    # Simulate another process deactivating an account while this worker retains its sessions.
    token = volunteer.cookies.get(COOKIE_NAME)
    with closing(connect(path)) as connection, connection:
        connection.execute("UPDATE users SET is_active=0 WHERE id=2")
    assert token in app.state.sessions
    assert volunteer.get("/api/me").status_code == 401
    assert token not in app.state.sessions


def test_reactivation_restores_login_and_assignments_without_reviving_sessions(clinic):
    path, app, manager, volunteer, _ = clinic
    original_token = volunteer.cookies.get(COOKIE_NAME)
    own = volunteer.get("/api/records").json()["items"][0]
    detail = manager.get(f"/api/records/{own['id']}").json()
    with closing(connect(path)) as connection:
        original_hash = connection.execute("SELECT password_hash FROM users WHERE id=2").fetchone()[0]
    assert manager.post("/api/volunteers/2/deactivate").status_code == 200
    assert volunteer.post("/api/login", json={"username": "elodie", "password": "password"}).status_code == 401
    result = manager.post("/api/volunteers/2/reactivate")
    assert result.status_code == 200
    assert result.json()["is_active"] is True
    assert "password_hash" not in result.text
    assert manager.post("/api/volunteers/2/reactivate").json() == result.json()
    assert original_token not in app.state.sessions
    assert volunteer.get("/api/me").status_code == 401
    assert volunteer.post("/api/login", json={"username": "elodie", "password": "password"}).status_code == 200
    fresh_token = volunteer.cookies.get(COOKIE_NAME)
    assert fresh_token != original_token
    # Repeating activation of an already-active account must not interrupt its new session.
    assert manager.post("/api/volunteers/2/reactivate").status_code == 200
    assert fresh_token in app.state.sessions
    assert volunteer.get(f"/api/records/{own['id']}").json() == detail
    assert 2 in {row["id"] for row in manager.get("/api/volunteers").json()["items"]}
    with closing(connect(path)) as connection:
        assert connection.execute("SELECT password_hash FROM users WHERE id=2").fetchone()[0] == original_hash
    with TestClient(create_app(path)) as restarted:
        assert restarted.post("/api/login", json={"username": "elodie", "password": "password"}).status_code == 200


def test_reactivation_permissions_and_attempt_logs(clinic):
    path, _, manager, volunteer, anonymous = clinic
    assert volunteer.post("/api/volunteers/3/reactivate").status_code == 403
    assert anonymous.post("/api/volunteers/3/reactivate").status_code == 401
    assert manager.post("/api/volunteers/1/reactivate").status_code == 400
    assert manager.post("/api/volunteers/99999/reactivate").status_code == 404
    assert manager.post("/api/volunteers/not-a-number/reactivate").status_code == 422
    assert manager.post("/api/volunteers/3/deactivate").status_code == 200
    assert manager.post("/api/volunteers/3/reactivate").status_code == 200
    assert manager.post("/api/volunteers/3/reactivate").status_code == 200
    query = "/api/access-logs?event_type=volunteer_account&action=reactivate_volunteer&order=oldest"
    logs = manager.get(query).json()
    assert [row["status_code"] for row in logs["items"]] == [403, 401, 400, 404, 422, 200, 200]
    assert logs["items"][0]["user_id"] == 2
    assert logs["items"][1]["user_id"] is None
    assert logs["items"][-1]["target_user_id"] == 3
    assert logs["items"][-1]["target_username"] == "jacob"
    assert manager.get(query + "&outcome=success&user_id=1&target_user_id=3").json()["total"] == 2
    assert volunteer.get("/api/access-logs?action=reactivate_volunteer").status_code == 403
    with TestClient(create_app(path)) as restarted:
        restarted.post("/api/login", json={"username": "andy", "password": "password"})
        assert restarted.get(query).json()["total"] == 7


def test_migration_preserves_existing_data_and_creates_backup(tmp_path, monkeypatch):
    path = tmp_path / "legacy.sqlite3"
    old_schema = seed.SCHEMA.replace(
        ",\n    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))", ""
    )
    monkeypatch.setattr(seed, "SCHEMA", old_schema)
    seed.load_database(db_path=path)
    with closing(connect(path)) as connection, connection:
        connection.execute("INSERT INTO activity_logs (occurred_at,user_id,event_type,action,status_code) VALUES ('2026-01-01',2,'patient','list',200)")
        connection.execute("INSERT INTO export_access_logs (occurred_at,user_id,action,status_code) VALUES ('2026-01-01',1,'create',201)")
        tables = ("users", "patients", "visits", "activity_logs", "export_access_logs")
        original = {table: [tuple(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY id")] for table in tables}
    backup = migrate_database(path)
    assert backup is not None and backup.is_file()
    with closing(connect(path)) as connection:
        for table in tables:
            rows = [tuple(row) for row in connection.execute(f"SELECT * FROM {table} ORDER BY id")]
            assert ([row[:-1] for row in rows] if table == "users" else rows) == original[table]
        assert all(row[0] == 1 for row in connection.execute("SELECT is_active FROM users"))
        assert connection.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
    with closing(connect(backup)) as connection:
        assert "is_active" not in {row["name"] for row in connection.execute("PRAGMA table_info(users)")}
        assert [tuple(row) for row in connection.execute("SELECT * FROM users ORDER BY id")] == original["users"]
    assert migrate_database(path) is None
    assert len(list(tmp_path.glob("*.before-is-active-*.sqlite3"))) == 1
    with TestClient(create_app(path)) as client:
        assert client.post("/api/login", json={"username": "andy", "password": "password"}).status_code == 200


def test_migration_does_not_reactivate_users_or_create_missing_database(clinic, tmp_path):
    path, _, manager, _, _ = clinic
    manager.post("/api/volunteers/2/deactivate")
    assert migrate_database(path) is None
    with closing(connect(path)) as connection:
        assert connection.execute("SELECT is_active FROM users WHERE id=2").fetchone()[0] == 0
    missing = tmp_path / "missing.sqlite3"
    with pytest.raises(FileNotFoundError):
        migrate_database(missing)
    assert not missing.exists()


def test_account_attempt_logging_targets_filters_and_persistence(clinic):
    path, _, manager, volunteer, anonymous = clinic
    created = manager.post("/api/volunteers", json=account()).json()
    target = created["id"]
    assert manager.post("/api/volunteers", json=account()).status_code == 409
    assert volunteer.post("/api/volunteers", json=account(username="denied.volunteer")).status_code == 403
    assert anonymous.post("/api/volunteers", json=account()).status_code == 401
    assert manager.post("/api/volunteers", json=account(password="invalid-secret")).status_code == 409
    assert manager.post("/api/volunteers", json=account(password="short")).status_code == 422
    assert manager.post(f"/api/volunteers/{target}/deactivate").status_code == 200
    assert manager.post(f"/api/volunteers/{target}/deactivate").status_code == 200
    assert volunteer.post("/api/volunteers/3/deactivate").status_code == 403
    assert anonymous.post("/api/volunteers/3/deactivate").status_code == 401
    assert manager.post("/api/volunteers/99999/deactivate").status_code == 404
    assert manager.post("/api/volunteers/1/deactivate").status_code == 400
    assert manager.post("/api/volunteers/not-a-number/deactivate").status_code == 422
    logs = manager.get("/api/access-logs?event_type=volunteer_account&order=oldest&page_size=100").json()
    assert logs["total"] == 13
    assert [row["status_code"] for row in logs["items"]] == [201, 409, 403, 401, 409, 422, 200, 200, 403, 401, 404, 400, 422]
    assert logs["items"][0]["user_id"] == 1
    assert logs["items"][0]["target_user_id"] == target
    assert logs["items"][0]["target_username"] == "new.volunteer"
    assert logs["items"][2]["user_id"] == 2
    assert logs["items"][2]["target_username"] == "denied.volunteer"
    assert logs["items"][2]["target_user_id"] is None
    assert logs["items"][3]["user_id"] is None
    assert logs["items"][5]["target_username"] is None
    assert logs["items"][-1]["target_user_id"] is None
    assert all(row["patient_id"] is None for row in logs["items"])
    query = f"/api/access-logs?event_type=volunteer_account&user_id=1&target_user_id={target}&action=deactivate_volunteer&outcome=success"
    assert manager.get(query).json()["total"] == 2
    assert manager.get("/api/access-logs?event_type=volunteer_account&anonymous=true").json()["total"] == 2
    assert manager.get("/api/access-logs?event_type=volunteer_account&outcome=success").json()["total"] == 3
    page = manager.get("/api/access-logs?event_type=volunteer_account&order=oldest&page_size=2&page=2").json()
    assert [row["status_code"] for row in page["items"]] == [403, 401]
    assert manager.get("/api/access-logs?target_user_id=0").status_code == 422
    assert volunteer.get("/api/access-logs?event_type=volunteer_account").status_code == 403
    text = manager.get("/api/access-logs?event_type=volunteer_account&page_size=100").text
    assert "individual-demo-password" not in text
    assert "invalid-secret" not in text
    assert "password_hash" not in text
    with TestClient(create_app(path)) as restarted:
        restarted.post("/api/login", json={"username": "andy", "password": "password"})
        assert restarted.get("/api/access-logs?event_type=volunteer_account").json()["total"] == 13


def test_volunteer_log_migration_preserves_inactive_accounts_and_existing_logs(clinic):
    path, _, manager, _, _ = clinic
    manager.post("/api/volunteers/2/deactivate")
    with closing(connect(path)) as connection, connection:
        connection.execute("DROP TABLE volunteer_account_logs")
        existing_users = [tuple(row) for row in connection.execute("SELECT * FROM users ORDER BY id")]
        existing_logs = [tuple(row) for row in connection.execute("SELECT * FROM activity_logs ORDER BY id")]
    backup = migrate_database(path)
    assert backup is not None and ".before-volunteer-logs-" in backup.name
    with closing(connect(path)) as connection:
        assert [tuple(row) for row in connection.execute("SELECT * FROM users ORDER BY id")] == existing_users
        assert [tuple(row) for row in connection.execute("SELECT * FROM activity_logs ORDER BY id")] == existing_logs
        assert connection.execute("SELECT COUNT(*) FROM volunteer_account_logs").fetchone()[0] == 0
    with closing(connect(backup)) as connection:
        assert not connection.execute("SELECT 1 FROM sqlite_master WHERE name='volunteer_account_logs'").fetchone()
    manager.post("/api/volunteers/3/deactivate")
    assert migrate_database(path) is None
    assert manager.get("/api/access-logs?event_type=volunteer_account").json()["total"] == 1
