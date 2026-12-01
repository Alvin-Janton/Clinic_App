from collections import Counter
from contextlib import closing
from copy import deepcopy
import json
import sqlite3

import pytest

from backend.db import connect
from backend.seed import build_fixture, generate_fixture, load_database, reset_showcase


def write_fixture(path, fixture):
    path.write_text(json.dumps(fixture), encoding="utf-8")
    return path


def snapshot(path):
    with closing(connect(path)) as db:
        return {table: [dict(row) for row in db.execute(f"SELECT * FROM {table} ORDER BY id")]
                for table in ("users", "patients", "visits", "patient_contacts", "patient_medications",
                              "activity_logs", "export_access_logs", "volunteer_account_logs")}


def test_fixture_is_deterministic_complete_and_loads_contacts(tmp_path):
    fixture = build_fixture()
    assert fixture == build_fixture()
    assert len(fixture["patients"]) == 24 and len(fixture["visits"]) == 36
    assert Counter(p["assigned_volunteer_id"] for p in fixture["patients"]) == {2: 8, 3: 8, 4: 8}
    assert len({(p["first_name"], p["last_name"]) for p in fixture["patients"]}) == 24
    assert len({p["address_line_1"] for p in fixture["patients"]}) == 24
    assert {p["phone_number"] for p in fixture["patients"]} == {f"+1305555{n:04d}" for n in range(100, 124)}
    assert {p["email"] is None for p in fixture["patients"]} == {True, False}
    assert all(p["email"] is None or p["email"].endswith("@example.com") for p in fixture["patients"])
    assert all(p["medication_collection_status"] == "not_collected" for p in fixture["patients"])
    assert fixture["contacts"] == fixture["medications"] == []
    fixture_path = tmp_path / "seed.json"
    generate_fixture(fixture_path)
    with pytest.raises(FileExistsError):
        generate_fixture(fixture_path)
    path = tmp_path / "clinic.sqlite3"
    assert load_database(fixture_path, path) == {"users": 4, "patients": 24, "visits": 36}
    rows = snapshot(path)
    for actual, expected in zip(rows["patients"], fixture["patients"]):
        assert {key: actual[key] for key in expected} == expected
    with pytest.raises(FileExistsError):
        load_database(fixture_path, path)


def test_reset_preserves_all_accounts_maps_ids_backs_up_and_clears_old_logs(tmp_path):
    fixture = build_fixture()
    shifted = deepcopy(fixture)
    for user in shifted["users"]:
        user["id"] += 10
    for patient in shifted["patients"]:
        patient["assigned_volunteer_id"] += 10
    for visit in shifted["visits"]:
        visit["recorded_by_user_id"] += 10
    source = write_fixture(tmp_path / "shifted.json", shifted)
    path = tmp_path / "clinic.sqlite3"
    load_database(source, path)
    with closing(connect(path)) as db, db:
        db.execute("INSERT INTO users (id,username,password_hash,first_name,last_name,role,is_active) VALUES (50,'extra','preserve','Extra','Account','volunteer',0)")
        db.execute("UPDATE patients SET first_name = 'Old demo' WHERE id=1")
        db.execute("INSERT INTO patient_contacts VALUES (1,1,'Old','Contact','parent','+13055550199',NULL,1,'2026-01-01','2026-01-01',11,11)")
        db.execute("INSERT INTO patient_medications VALUES (1,1,'Old report',NULL,NULL,'2026-01-01',11)")
        db.execute("UPDATE patients SET medication_collection_status='medications_reported', medications_reported_on='2026-01-01' WHERE id=1")
        db.execute("INSERT INTO activity_logs (occurred_at,event_type,action,status_code,patient_id) VALUES ('2026-01-01','patient','view',200,1)")
        db.execute("INSERT INTO export_access_logs (occurred_at,action,status_code) VALUES ('2026-01-01','create',201)")
        db.execute("INSERT INTO volunteer_account_logs (occurred_at,action,status_code) VALUES ('2026-01-01','create_volunteer',201)")
    before = snapshot(path)
    result = reset_showcase(write_fixture(tmp_path / "seed.json", fixture), path)
    assert snapshot(result["backup"]) == before
    after = snapshot(path)
    assert after["users"] == before["users"]
    assert Counter(p["assigned_volunteer_id"] for p in after["patients"]) == {12: 8, 13: 8, 14: 8}
    assert {v["recorded_by_user_id"] for v in after["visits"]} == {12, 13, 14}
    assert all(p["medication_collection_status"] == "not_collected" for p in after["patients"])
    assert all(after[table] == [] for table in ("patient_contacts", "patient_medications", "activity_logs", "export_access_logs", "volunteer_account_logs"))
    assert (result["patients"], result["visits"]) == (24, 36)


@pytest.mark.parametrize("change", ["duplicate", "phone", "reference", "balance", "medications"])
def test_invalid_fixture_does_not_modify_existing_db_or_create_backup(tmp_path, change):
    path = tmp_path / "clinic.sqlite3"
    load_database(db_path=path)
    before = snapshot(path)
    fixture = build_fixture()
    if change == "duplicate":
        fixture["patients"][1]["id"] = fixture["patients"][0]["id"]
    elif change == "phone":
        fixture["patients"][0]["phone_number"] = "305-123-4567"
    elif change == "reference":
        fixture["visits"][0]["patient_id"] = 999
    elif change == "balance":
        fixture["patients"][0]["assigned_volunteer_id"] = 3
    else:
        fixture["patients"][0]["medication_collection_status"] = "none_reported"
    with pytest.raises(ValueError):
        reset_showcase(write_fixture(tmp_path / "invalid.json", fixture), path)
    assert snapshot(path) == before
    assert not list(tmp_path.glob("*.before-showcase-*.sqlite3"))


def test_inactive_required_account_refuses_reset(tmp_path):
    path = tmp_path / "clinic.sqlite3"
    load_database(db_path=path)
    with closing(connect(path)) as db, db:
        db.execute("UPDATE users SET is_active=0 WHERE username='elodie'")
    before = snapshot(path)
    fixture_path = write_fixture(tmp_path / "seed.json", build_fixture())
    with pytest.raises(ValueError, match="inactive"):
        reset_showcase(fixture_path, path)
    assert snapshot(path) == before
    assert not list(tmp_path.glob("*.before-showcase-*.sqlite3"))


def test_failed_reset_rolls_back_deletions_and_retains_backup(tmp_path):
    path = tmp_path / "clinic.sqlite3"
    load_database(db_path=path)
    before = snapshot(path)
    with closing(connect(path)) as db, db:
        db.execute("CREATE TRIGGER refuse_reset BEFORE INSERT ON patients BEGIN SELECT RAISE(ABORT, 'simulated failure'); END")
    fixture_path = write_fixture(tmp_path / "seed.json", build_fixture())
    with pytest.raises(sqlite3.IntegrityError, match="simulated failure"):
        reset_showcase(fixture_path, path)
    assert snapshot(path) == before
    backups = list(tmp_path.glob("*.before-showcase-*.sqlite3"))
    assert len(backups) == 1 and snapshot(backups[0]) == before
