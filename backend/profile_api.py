"""Protected profile collections and scoped visit summaries."""

from contextlib import closing
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Literal

from fastapi import Depends, HTTPException, Path, Query, Response

from backend.db import connect
from backend.patient_models import CLINIC_ZONE, ContactCreate, ContactUpdate, MedicationCollection

RecordId = Annotated[int, Path(gt=0, le=2**63 - 1)]
VisitStatus = Literal["scheduled", "arrived", "missed", "cancelled"]


def now():
    return datetime.now(timezone.utc).isoformat(timespec="microseconds")


def contact_dict(row):
    return dict(row) | {"is_emergency_contact": bool(row["is_emergency_contact"])}


def day_boundary(day):
    return datetime.combine(day, time.min, tzinfo=CLINIC_ZONE).astimezone(timezone.utc).isoformat()


def next_day(day):
    try:
        return day + timedelta(days=1)
    except OverflowError:
        raise HTTPException(422, "Date is outside the supported range") from None


def register_profile_routes(app, database_path, current_user, check_patient_access):
    @app.get("/api/records/{patient_id}/contacts")
    def contacts(patient_id: RecordId, identity=Depends(current_user)):
        with closing(connect(database_path)) as db:
            db.execute("BEGIN")
            check_patient_access(db, patient_id, identity[1])
            rows = db.execute("SELECT * FROM patient_contacts WHERE patient_id = ? ORDER BY id", (patient_id,))
            return {"items": [contact_dict(row) for row in rows]}

    @app.post("/api/records/{patient_id}/contacts", status_code=201)
    def create_contact(patient_id: RecordId, payload: ContactCreate, identity=Depends(current_user)):
        values = payload.model_dump(mode="json")
        stamp = now()
        values.update(patient_id=patient_id, created_at=stamp, updated_at=stamp,
                      created_by_user_id=identity[1]["id"], updated_by_user_id=identity[1]["id"])
        with closing(connect(database_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            check_patient_access(db, patient_id, identity[1])
            columns = ", ".join(values)
            cursor = db.execute(f"INSERT INTO patient_contacts ({columns}) VALUES ({', '.join('?' for _ in values)})",
                                tuple(values.values()))
            row = db.execute("SELECT * FROM patient_contacts WHERE id = ?", (cursor.lastrowid,)).fetchone()
        return contact_dict(row)

    @app.patch("/api/records/{patient_id}/contacts/{contact_id}")
    def update_contact(patient_id: RecordId, contact_id: RecordId, payload: ContactUpdate, identity=Depends(current_user)):
        values = payload.model_dump(mode="json", exclude_unset=True)
        values.update(updated_at=now(), updated_by_user_id=identity[1]["id"])
        with closing(connect(database_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            check_patient_access(db, patient_id, identity[1])
            assignments = ", ".join(f"{column} = ?" for column in values)
            cursor = db.execute(f"UPDATE patient_contacts SET {assignments} WHERE id = ? AND patient_id = ?",
                                (*values.values(), contact_id, patient_id))
            if not cursor.rowcount:
                raise HTTPException(404, "Contact not found for patient")
            row = db.execute("SELECT * FROM patient_contacts WHERE id = ?", (contact_id,)).fetchone()
        return contact_dict(row)

    @app.delete("/api/records/{patient_id}/contacts/{contact_id}", status_code=204)
    def delete_contact(patient_id: RecordId, contact_id: RecordId, identity=Depends(current_user)):
        with closing(connect(database_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            check_patient_access(db, patient_id, identity[1])
            cursor = db.execute("DELETE FROM patient_contacts WHERE id = ? AND patient_id = ?", (contact_id, patient_id))
            if not cursor.rowcount:
                raise HTTPException(404, "Contact not found for patient")
        return Response(status_code=204)

    def read_medications(db, patient_id):
        row = db.execute("SELECT medication_collection_status, medications_reported_on, medications_updated_at, "
                         "medications_updated_by_user_id FROM patients WHERE id = ?", (patient_id,)).fetchone()
        items = [dict(item) for item in db.execute("SELECT * FROM patient_medications WHERE patient_id = ? ORDER BY id", (patient_id,))]
        return {"collection_status": row["medication_collection_status"], "reported_on": row["medications_reported_on"],
                "updated_at": row["medications_updated_at"], "updated_by_user_id": row["medications_updated_by_user_id"], "items": items}

    @app.get("/api/records/{patient_id}/medications")
    def medications(patient_id: RecordId, identity=Depends(current_user)):
        with closing(connect(database_path)) as db:
            db.execute("BEGIN")
            check_patient_access(db, patient_id, identity[1])
            return read_medications(db, patient_id)

    @app.put("/api/records/{patient_id}/medications")
    def save_medications(patient_id: RecordId, payload: MedicationCollection, identity=Depends(current_user)):
        stamp = now()
        user_id = identity[1]["id"]
        with closing(connect(database_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            check_patient_access(db, patient_id, identity[1])
            db.execute("DELETE FROM patient_medications WHERE patient_id = ?", (patient_id,))
            db.executemany("INSERT INTO patient_medications (patient_id, medication_name, reported_dose, reported_frequency, recorded_at, recorded_by_user_id) "
                           "VALUES (?, ?, ?, ?, ?, ?)",
                           [(patient_id, item.medication_name, item.reported_dose, item.reported_frequency, stamp, user_id) for item in payload.items])
            db.execute("UPDATE patients SET medication_collection_status = ?, medications_reported_on = ?, "
                       "medications_updated_at = ?, medications_updated_by_user_id = ? WHERE id = ?",
                       (payload.collection_status, payload.reported_on.isoformat() if payload.reported_on else None, stamp, user_id, patient_id))
            result = read_medications(db, patient_id)
        return result

    def visit_query(user, start_date=None, end_date=None, status=None):
        clauses, parameters = [], []
        if user["role"] != "manager":
            clauses.append("p.assigned_volunteer_id = ?")
            parameters.append(user["id"])
        if start_date and end_date and start_date > end_date:
            raise HTTPException(422, "Start date must not follow end date")
        if start_date:
            clauses.append("julianday(v.scheduled_at) >= julianday(?)")
            parameters.append(day_boundary(start_date))
        if end_date:
            clauses.append("julianday(v.scheduled_at) < julianday(?)")
            parameters.append(day_boundary(next_day(end_date)))
        if status:
            clauses.append("v.status = ?")
            parameters.append(status)
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        return " FROM visits v JOIN patients p ON p.id = v.patient_id" + where, parameters

    def visit_items(db, source, parameters, limit, offset=0):
        return [dict(row) for row in db.execute(
            "SELECT v.*, p.first_name AS patient_first_name, p.last_name AS patient_last_name, p.assigned_volunteer_id"
            + source + " ORDER BY julianday(v.scheduled_at), v.id LIMIT ? OFFSET ?", (*parameters, limit, offset))]

    @app.get("/api/visits")
    def list_visits(start_date: date | None = None, end_date: date | None = None, status: VisitStatus | None = None,
                    page: int = Query(1, ge=1), page_size: int = Query(20, ge=1, le=100), identity=Depends(current_user)):
        source, parameters = visit_query(identity[1], start_date, end_date, status)
        with closing(connect(database_path)) as db:
            db.execute("BEGIN")
            total = db.execute("SELECT COUNT(*)" + source, parameters).fetchone()[0]
            items = visit_items(db, source, parameters, page_size, (page - 1) * page_size)
        return {"total": total, "page": page, "items": items}

    @app.get("/api/overview")
    def overview(day: date | None = Query(None, alias="date"), identity=Depends(current_user)):
        day = day or datetime.now(CLINIC_ZONE).date()
        user = identity[1]
        source, parameters = visit_query(user, day, day)
        with closing(connect(database_path)) as db:
            db.execute("BEGIN")
            patient_count = db.execute("SELECT COUNT(*) FROM patients" + ("" if user["role"] == "manager" else " WHERE assigned_volunteer_id = ?"),
                                       () if user["role"] == "manager" else (user["id"],)).fetchone()[0]
            counts = dict.fromkeys(("scheduled", "arrived", "missed", "cancelled"), 0)
            for row in db.execute("SELECT v.status, COUNT(*) AS count" + source + " GROUP BY v.status", parameters):
                counts[row["status"]] = row["count"]
            items = visit_items(db, source, parameters, 5)
        return {"date": day.isoformat(), "timezone": "America/New_York", "patient_count": patient_count,
                "visit_count": sum(counts.values()), "status_counts": counts, "items": items}
