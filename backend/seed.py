import argparse
import json
import random
import sqlite3
from collections import Counter
from contextlib import closing
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

from backend.db import DEFAULT_DB_PATH, ROOT, VOLUNTEER_LOG_SCHEMA, connect, hash_password
from backend.patient_schema import apply_profile_schema, profile_schema_pending
from backend.patient_models import CLINIC_ZONE, PatientCreate


FIXTURE_PATH = ROOT / "data" / "seed.json"
FIRST_NAMES = (
    "Camila", "Daniel", "Elena", "Gabriel", "Isabel", "Julian", "Lucia",
    "Mateo", "Nadia", "Omar", "Sofia", "Tomas", "Valeria", "Xavier",
    "Ana", "Bruno", "Carla", "Diego", "Eva", "Felix",
)
LAST_NAMES = (
    "Acosta", "Benitez", "Castillo", "Delgado", "Espinoza", "Fernandez",
    "Garcia", "Herrera", "Iglesias", "Jimenez", "Lopez", "Morales",
    "Navarro", "Ortiz", "Perez", "Quintero", "Rivera", "Sanchez",
    "Torres", "Vega",
)
DEMO_USERS = (
    (1, "andy", "Andy", "Sotomayor", "manager"),
    (2, "elodie", "Elodie", "Coleman", "volunteer"),
    (3, "jacob", "Jacob", "Schnellinger", "volunteer"),
    (4, "kwesi", "Kwesi", "Mcneishie", "volunteer"),
)
STATUSES = ("scheduled", "arrived", "missed", "cancelled")
REASONS = ("vaccine", "bloodwork", "routine checkup")
PATIENT_COUNT = 24
VISIT_COUNT = 36
DEMO_LOCATIONS = (("Miami", "33101"), ("Miami Beach", "33139"),
                  ("Hialeah", "33010"), ("Homestead", "33030"))
DEMO_STREETS = ("Example Palm Lane", "Fictional Sunset Court", "Demo Coral Way",
                "Example Bay Avenue", "Fictional Orchid Drive", "Demo Ocean Road")

SCHEMA = """
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('manager', 'volunteer')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE patients (
    id INTEGER PRIMARY KEY,
    first_name TEXT NOT NULL,
    last_name TEXT NOT NULL,
    birth_date TEXT NOT NULL,
    assigned_volunteer_id INTEGER REFERENCES users(id)
);

CREATE TABLE visits (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    recorded_by_user_id INTEGER NOT NULL REFERENCES users(id),
    scheduled_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('scheduled', 'arrived', 'missed', 'cancelled')),
    reason TEXT NOT NULL
);

CREATE INDEX idx_patients_assigned_volunteer ON patients(assigned_volunteer_id);
CREATE INDEX idx_visits_patient ON visits(patient_id);

CREATE TABLE export_access_logs (
    id INTEGER PRIMARY KEY,
    occurred_at TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    action TEXT NOT NULL,
    status_code INTEGER NOT NULL
);
CREATE INDEX idx_export_logs_time ON export_access_logs(occurred_at, id);

CREATE TABLE activity_logs (
    id INTEGER PRIMARY KEY,
    occurred_at TEXT NOT NULL,
    user_id INTEGER REFERENCES users(id),
    event_type TEXT NOT NULL,
    action TEXT NOT NULL,
    status_code INTEGER NOT NULL,
    attempted_username TEXT,
    patient_id INTEGER
);
CREATE INDEX idx_activity_logs_time ON activity_logs(occurred_at, id);
"""
SCHEMA += ";\n".join(VOLUNTEER_LOG_SCHEMA) + ";\n"


def build_fixture() -> dict:
    rng = random.Random(20261001)
    patients = []
    visits = []
    visit_id = 1
    week_start = date(2026, 10, 1)

    for patient_id in range(1, PATIENT_COUNT + 1):
        birth_year = rng.randint(1986, 1996)
        last_birthday = date(birth_year, 9, 30) if birth_year == 1996 else date(birth_year, 12, 31)
        birth_day = date(birth_year, 1, 1) + timedelta(
            days=rng.randint(0, (last_birthday - date(birth_year, 1, 1)).days)
        )
        assigned_volunteer_id = (2, 3, 4)[(patient_id - 1) % 3]
        first_name = FIRST_NAMES[(patient_id - 1) % len(FIRST_NAMES)]
        last_name = LAST_NAMES[(patient_id * 7 + (patient_id - 1) // len(FIRST_NAMES)) % len(LAST_NAMES)]
        city, postal_code = DEMO_LOCATIONS[(patient_id - 1) % len(DEMO_LOCATIONS)]
        patients.append(
            {
                "id": patient_id,
                "first_name": first_name,
                "last_name": last_name,
                "birth_date": birth_day.isoformat(),
                "assigned_volunteer_id": assigned_volunteer_id,
                "phone_number": f"+1305555{100 + patient_id - 1:04d}",
                "email": None if patient_id % 3 == 0 else f"{first_name.lower()}.{last_name.lower()}@example.com",
                "address_line_1": f"{100 + patient_id} {DEMO_STREETS[(patient_id - 1) // 4]}",
                "address_line_2": f"Unit {patient_id}" if patient_id % 4 == 0 else None,
                "city": city,
                "state": "FL",
                "postal_code": postal_code,
                "medication_collection_status": "not_collected",
                "medications_reported_on": None,
            }
        )

        for _ in range(2 if patient_id % 2 == 0 else 1):
            visit_day = week_start + timedelta(days=rng.randint(0, 6))
            visit_time = datetime(
                visit_day.year, visit_day.month, visit_day.day,
                rng.randint(8, 16), rng.choice((0, 15, 30, 45)),
            )
            visits.append(
                {
                    "id": visit_id,
                    "patient_id": patient_id,
                    "recorded_by_user_id": assigned_volunteer_id or 1,
                    "scheduled_at": visit_time.isoformat(timespec="minutes") + "-04:00",
                    "status": STATUSES[(visit_id - 1) % len(STATUSES)],
                    "reason": rng.choice(REASONS),
                }
            )
            visit_id += 1

    return {
        "note": "Synthetic demonstration data. Street addresses are fictional, with Miami-Dade cities/ZIPs. Phones use 305-555-0100 through 305-555-0123; emails use example.com. No real patient records, contacts, or medication reports.",
        "users": [
            {
                "id": user_id,
                "username": username,
                "first_name": first_name,
                "last_name": last_name,
                "role": role,
            }
            for user_id, username, first_name, last_name, role in DEMO_USERS
        ],
        "patients": patients,
        "visits": visits,
        "contacts": [],
        "medications": [],
    }


def validate_fixture(fixture: dict) -> dict:
    """Validate the whole showcase before creating or replacing any database rows."""
    from backend.app import VisitCreate

    def unique_ids(rows, label):
        ids = [row["id"] for row in rows]
        if any(type(value) is not int or not 0 < value <= 2**63 - 1 for value in ids) or len(set(ids)) != len(ids):
            raise ValueError(f"Invalid or duplicate {label} IDs")
        return set(ids)

    users, patients, visits = fixture["users"], fixture["patients"], fixture["visits"]
    user_ids = unique_ids(users, "user")
    patient_ids = unique_ids(patients, "patient")
    unique_ids(visits, "visit")
    expected = {username: role for _, username, _, _, role in DEMO_USERS}
    if len(users) != 4 or {row["username"]: row["role"] for row in users} != expected:
        raise ValueError("Fixture must name the four seeded staff accounts")
    volunteer_ids = {row["id"] for row in users if row["role"] == "volunteer"}
    if len(patients) != PATIENT_COUNT or Counter(p["assigned_volunteer_id"] for p in patients) != Counter({key: 8 for key in volunteer_ids}):
        raise ValueError("Showcase requires 24 patients, eight per seeded volunteer")
    if fixture.get("contacts") != [] or fixture.get("medications") != []:
        raise ValueError("Initial contacts and medications must be empty")
    clean_patients = []
    for patient in patients:
        fields = dict(patient)
        patient_id = fields.pop("id")
        if fields.pop("medication_collection_status", "not_collected") != "not_collected" or fields.pop("medications_reported_on", None) is not None:
            raise ValueError("Initial medication state must be not_collected")
        clean = PatientCreate.model_validate(fields).model_dump(mode="json")
        if not clean["phone_number"].startswith("+130555501") or not 100 <= int(clean["phone_number"][-4:]) <= 199:
            raise ValueError("Use fictional 305-555-01xx numbers")
        if clean["email"] and not clean["email"].lower().endswith("@example.com"):
            raise ValueError("Use fictional example.com email addresses")
        if clean["state"] != "FL" or (clean["city"], clean["postal_code"]) not in DEMO_LOCATIONS:
            raise ValueError("Use a planned Miami-Dade demo city/ZIP")
        clean_patients.append({"id": patient_id, **clean})
    addresses = {(p["address_line_1"].casefold(), p["city"].casefold(), p["postal_code"]) for p in clean_patients}
    if len(addresses) != PATIENT_COUNT or len({p["phone_number"] for p in clean_patients}) != PATIENT_COUNT:
        raise ValueError("Showcase addresses and phones must be distinct")
    clean_visits = []
    for visit in visits:
        fields = dict(visit)
        visit_id, patient_id, actor_id = (fields.pop(key) for key in ("id", "patient_id", "recorded_by_user_id"))
        if type(patient_id) is not int or patient_id not in patient_ids or type(actor_id) is not int or actor_id not in user_ids:
            raise ValueError("Invalid visit patient/actor reference")
        parsed = VisitCreate.model_validate(fields)
        if not date(2026, 10, 1) <= parsed.scheduled_at.astimezone(CLINIC_ZONE).date() <= date(2026, 10, 7):
            raise ValueError("Showcase visits must be in October 1-7, 2026")
        clean_visits.append({"id": visit_id, "patient_id": patient_id, "recorded_by_user_id": actor_id, **parsed.model_dump(mode="json")})
    counts = Counter(visit["patient_id"] for visit in clean_visits)
    if len(visits) != VISIT_COUNT or sorted(counts.values()) != [1] * 12 + [2] * 12 or set(counts) != patient_ids:
        raise ValueError("Showcase requires 36 visits, one per patient plus 12 second visits")
    if {v["status"] for v in clean_visits} != set(STATUSES):
        raise ValueError("Showcase must cover all visit statuses")
    return {**fixture, "patients": clean_patients, "visits": clean_visits}


def insert_patient_data(connection, fixture, user_map):
    """Insert only validated patient-dependent data; never overwrite staff accounts."""
    for patient in fixture["patients"]:
        values = {**patient, "assigned_volunteer_id": user_map[patient["assigned_volunteer_id"]]}
        columns = ", ".join(values)
        connection.execute(f"INSERT INTO patients ({columns}) VALUES ({', '.join('?' for _ in values)})", tuple(values.values()))
    connection.executemany(
        "INSERT INTO visits (id, patient_id, recorded_by_user_id, scheduled_at, status, reason) "
        "VALUES (:id, :patient_id, :recorded_by_user_id, :scheduled_at, :status, :reason)",
        [{**visit, "recorded_by_user_id": user_map[visit["recorded_by_user_id"]]} for visit in fixture["visits"]],
    )


def reset_showcase(fixture_path: Path = FIXTURE_PATH, db_path: Path = DEFAULT_DB_PATH) -> dict:
    """Explicit destructive demo reset. Stop the backend first to invalidate sessions/exports."""
    fixture = validate_fixture(json.loads(fixture_path.read_text(encoding="utf-8")))
    if not db_path.is_file():
        raise FileNotFoundError(f"Database not found: {db_path}; use load for a new database")
    with closing(connect(db_path)) as connection:
        if profile_schema_pending(connection):
            raise RuntimeError("Run the schema migration before resetting showcase data")
        def account_map():
            result = {}
            for user in fixture["users"]:
                row = connection.execute("SELECT id, role, is_active FROM users WHERE username = ?", (user["username"],)).fetchone()
                if row is None or row["role"] != user["role"] or not row["is_active"]:
                    raise ValueError(f"Required demo account missing, inactive, or wrong role: {user['username']}")
                result[user["id"]] = row["id"]
            return result
        account_map()
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        backup = db_path.with_name(f"{db_path.stem}.before-showcase-{stamp}-{uuid4().hex[:8]}.sqlite3")
        with closing(sqlite3.connect(backup)) as destination:
            connection.backup(destination)
        with connection:
            connection.execute("BEGIN IMMEDIATE")
            user_map = account_map()  # Recheck under the write lock.
            for table in ("patient_contacts", "patient_medications", "visits", "activity_logs", "export_access_logs", "volunteer_account_logs", "patients"):
                connection.execute(f"DELETE FROM {table}")
            insert_patient_data(connection, fixture, user_map)
            if connection.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or connection.execute("PRAGMA foreign_key_check").fetchall():
                raise RuntimeError("Showcase reset failed integrity checks")
    return {"patients": len(fixture["patients"]), "visits": len(fixture["visits"]), "backup": str(backup)}


def generate_fixture(path: Path = FIXTURE_PATH) -> dict:
    if path.exists():
        raise FileExistsError(f"Fixture already exists: {path}")
    fixture = build_fixture()
    validate_fixture(fixture)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(fixture, indent=2, ensure_ascii=True) + "\n", encoding="utf-8")
    return fixture


def load_database(fixture_path: Path = FIXTURE_PATH, db_path: Path = DEFAULT_DB_PATH) -> dict:
    if db_path.exists():
        raise FileExistsError(f"Database already exists: {db_path}")
    fixture = validate_fixture(json.loads(fixture_path.read_text(encoding="utf-8")))
    db_path.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = db_path.with_suffix(".building.sqlite3")
    if temporary_path.exists():
        raise FileExistsError(f"Temporary database already exists: {temporary_path}")
    connection = connect(temporary_path)
    try:
        connection.executescript(SCHEMA)
        with connection:
            apply_profile_schema(connection)
            connection.executemany(
                "INSERT INTO users (id, username, password_hash, first_name, last_name, role) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                [
                    (user["id"], user["username"], hash_password("password"),
                     user["first_name"], user["last_name"], user["role"])
                    for user in fixture["users"]
                ],
            )
            insert_patient_data(connection, fixture, {user["id"]: user["id"] for user in fixture["users"]})
        integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]
        if integrity != "ok":
            raise RuntimeError(f"SQLite integrity check failed: {integrity}")
    finally:
        connection.close()
    temporary_path.replace(db_path)
    return {
        "users": len(fixture["users"]),
        "patients": len(fixture["patients"]),
        "visits": len(fixture["visits"]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate or load synthetic clinic data")
    parser.add_argument("action", choices=("generate", "load", "reset-showcase"))
    parser.add_argument("--fixture", type=Path, default=FIXTURE_PATH)
    parser.add_argument("--database", type=Path, default=DEFAULT_DB_PATH)
    args = parser.parse_args()
    if args.action == "generate":
        fixture = generate_fixture(args.fixture)
        print(f"Generated {len(fixture['patients'])} patients and {len(fixture['visits'])} visits in {args.fixture}")
    elif args.action == "reset-showcase":
        print(f"Showcase reset complete: {reset_showcase(args.fixture, args.database)}")
    else:
        counts = load_database(args.fixture, args.database)
        print(f"Loaded {counts} into {args.database}")


if __name__ == "__main__":
    main()
