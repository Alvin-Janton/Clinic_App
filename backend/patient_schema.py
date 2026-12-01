"""Shared additive schema for fresh databases and non-destructive upgrades."""

PATIENT_COLUMNS = {
    "phone_number": "TEXT",
    "email": "TEXT",
    "address_line_1": "TEXT",
    "address_line_2": "TEXT",
    "city": "TEXT",
    "state": "TEXT",
    "postal_code": "TEXT",
    "medication_collection_status": "TEXT NOT NULL DEFAULT 'not_collected' CHECK (medication_collection_status IN ('not_collected', 'none_reported', 'medications_reported'))",
    "medications_reported_on": "TEXT",
    "medications_updated_at": "TEXT",
    "medications_updated_by_user_id": "INTEGER REFERENCES users(id)",
}

PROFILE_SCHEMA = (
    """CREATE TABLE IF NOT EXISTS patient_contacts (
        id INTEGER PRIMARY KEY,
        patient_id INTEGER NOT NULL REFERENCES patients(id),
        first_name TEXT NOT NULL,
        last_name TEXT NOT NULL,
        relationship TEXT NOT NULL,
        phone_number TEXT NOT NULL,
        email TEXT,
        is_emergency_contact INTEGER NOT NULL DEFAULT 0 CHECK (is_emergency_contact IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        created_by_user_id INTEGER NOT NULL REFERENCES users(id),
        updated_by_user_id INTEGER NOT NULL REFERENCES users(id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_patient_contacts_patient ON patient_contacts(patient_id)",
    """CREATE TABLE IF NOT EXISTS patient_medications (
        id INTEGER PRIMARY KEY,
        patient_id INTEGER NOT NULL REFERENCES patients(id),
        medication_name TEXT NOT NULL,
        reported_dose TEXT,
        reported_frequency TEXT,
        recorded_at TEXT NOT NULL,
        recorded_by_user_id INTEGER NOT NULL REFERENCES users(id)
    )""",
    "CREATE INDEX IF NOT EXISTS idx_patient_medications_patient ON patient_medications(patient_id)",
)


def apply_profile_schema(connection):
    existing = {row["name"] for row in connection.execute("PRAGMA table_info(patients)")}
    if not existing:
        raise RuntimeError("Database has no patients table; refusing to migrate it")
    for name, declaration in PATIENT_COLUMNS.items():
        if name not in existing:
            connection.execute(f"ALTER TABLE patients ADD COLUMN {name} {declaration}")
    for statement in PROFILE_SCHEMA:
        connection.execute(statement)


def profile_schema_pending(connection):
    columns = {row["name"] for row in connection.execute("PRAGMA table_info(patients)")}
    tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    indexes = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='index'")}
    return (not PATIENT_COLUMNS.keys() <= columns
            or not {"patient_contacts", "patient_medications"} <= tables
            or not {"idx_patient_contacts_patient", "idx_patient_medications_patient"} <= indexes)
