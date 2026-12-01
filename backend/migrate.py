"""Apply clinic schema updates without reseeding existing data."""

import argparse
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

from backend.db import DEFAULT_DB_PATH, VOLUNTEER_LOG_SCHEMA, connect
from backend.patient_schema import apply_profile_schema, profile_schema_pending


def migrate_database(path: Path = DEFAULT_DB_PATH) -> Path | None:
    if not path.is_file():
        raise FileNotFoundError(f"Database not found: {path}. Load the seed fixture for a new installation.")
    with closing(connect(path)) as connection:
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(users)")}
        if not columns:
            raise RuntimeError("Database has no users table; refusing to migrate it")
        has_logs = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='volunteer_account_logs'"
        ).fetchone() is not None
        profile_pending = profile_schema_pending(connection)
        if "is_active" in columns and has_logs and not profile_pending:
            return None
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        label = "is-active" if "is_active" not in columns else "volunteer-logs" if not has_logs else "patient-profile"
        backup = path.with_name(f"{path.stem}.before-{label}-{stamp}-{uuid4().hex[:8]}.sqlite3")
        # SQLite's backup API includes committed data even when WAL journaling is used.
        with closing(sqlite3.connect(backup)) as destination:
            connection.backup(destination)
        with connection:
            connection.execute("BEGIN IMMEDIATE")
            # Recheck under the write lock in case another migration process ran first.
            if "is_active" not in {row["name"] for row in connection.execute("PRAGMA table_info(users)")}:
                connection.execute(
                    "ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 "
                    "CHECK (is_active IN (0, 1))"
                )
            for statement in VOLUNTEER_LOG_SCHEMA:
                connection.execute(statement)
            apply_profile_schema(connection)
        return backup


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=DEFAULT_DB_PATH)
    args = parser.parse_args()
    backup = migrate_database(args.database)
    if backup is None:
        print("Database schema is up to date; no changes needed.")
    else:
        print(f"Migration complete. Backup: {backup}")


if __name__ == "__main__":
    main()
