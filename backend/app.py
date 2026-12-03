import secrets
import time
from contextlib import closing
from pathlib import Path
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, SecretStr, StringConstraints, field_validator
from starlette.concurrency import run_in_threadpool

from backend.db import DEFAULT_DB_PATH, connect, hash_password, verify_password
from backend.patient_models import PatientName, PatientCreate, PatientUpdate
from backend.profile_api import register_profile_routes


COOKIE_NAME = "clinic_session"
SESSION_SECONDS = 60 * 60


class LoginInput(BaseModel):
    username: str
    password: str


class VolunteerCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True, min_length=3, max_length=50, pattern=r"^[a-z0-9][a-z0-9._-]*$")]
    first_name: PatientName
    last_name: PatientName
    password: Annotated[SecretStr, Field(min_length=8, max_length=128)]

    @field_validator("username", mode="before")
    @classmethod
    def normalize_username(cls, value):
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("password")
    @classmethod
    def password_not_blank(cls, value):
        if not value.get_secret_value().strip():
            raise ValueError("Password cannot contain only whitespace")
        return value


VisitStatus = Literal["scheduled", "arrived", "missed", "cancelled"]


class VisitCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scheduled_at: AwareDatetime
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    status: VisitStatus = "scheduled"

    @field_validator("scheduled_at", mode="before")
    @classmethod
    def require_timestamp_string(cls, value):
        if not isinstance(value, str):
            raise ValueError("Use an ISO 8601 timestamp with a timezone offset")
        return value


class VisitStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: VisitStatus


def create_app(database_path: Path = DEFAULT_DB_PATH) -> FastAPI:
    app = FastAPI(title="Clinic Management Demo")
    app.state.database_path = database_path
    app.state.sessions = {}
    app.state.exports = {}

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        # Validation errors must not echo passwords or submitted patient data.
        return JSONResponse(status_code=422, content={"detail": [
            {key: issue[key] for key in ("loc", "msg", "type")} for issue in error.errors()
        ]})

    def revoke_sessions(user_id: int):
        tokens = {token for token, session in app.state.sessions.items() if session["user_id"] == user_id}
        for token in tokens:
            app.state.sessions.pop(token, None)
        app.state.exports = {key: value for key, value in app.state.exports.items()
                             if value["session_token"] not in tokens}

    def public_user(row) -> dict:
        return {key: row[key] for key in ("id", "username", "first_name", "last_name", "role")} | {
            "is_active": bool(row["is_active"])
        }

    @app.middleware("http")
    async def log_access(request: Request, call_next):
        path = request.url.path.rstrip("/")
        is_export = path == "/api/exports" or path.startswith("/api/exports/")
        is_login = path == "/api/login" and request.method == "POST"
        is_logout = path == "/api/logout" and request.method == "POST"
        is_records = path == "/api/records" and request.method in ("GET", "POST")
        parts = path.split("/")
        is_profile = (len(parts) >= 5 and parts[:3] == ["", "api", "records"]
                      and parts[4] in ("contacts", "medications")
                      and request.method in ("GET", "POST", "PATCH", "PUT", "DELETE"))
        is_overview = path == "/api/overview" and request.method == "GET"
        is_visit_list = path == "/api/visits" and request.method == "GET"
        is_patient = (len(parts) == 4 and parts[:3] == ["", "api", "records"]
                      and request.method in ("GET", "PATCH"))
        is_account_create = path == "/api/volunteers" and request.method == "POST"
        is_account_deactivate = (len(parts) == 5 and parts[:3] == ["", "api", "volunteers"]
                                 and parts[4] == "deactivate" and request.method == "POST")
        is_account_reactivate = (len(parts) == 5 and parts[:3] == ["", "api", "volunteers"]
                                 and parts[4] == "reactivate" and request.method == "POST")
        is_account = is_account_create or is_account_deactivate or is_account_reactivate
        is_visit = (len(parts) >= 5 and parts[:3] == ["", "api", "records"]
                    and parts[4] == "visits" and request.method in ("POST", "PATCH"))
        if not (is_export or is_login or is_logout or is_records or is_patient or is_visit or is_account
                or is_profile or is_overview or is_visit_list):
            return await call_next(request)
        event_type = "patient"
        if is_login or is_logout:
            event_type, action = "authentication", "login" if is_login else "logout"
        elif is_profile and parts[4] == "contacts":
            event_type = "contact"
            action = {"GET": "list_contacts", "POST": "create_contact", "PATCH": "update_contact",
                      "DELETE": "delete_contact"}.get(request.method, "other")
        elif is_profile:
            event_type = "medication"
            action = {"GET": "view_medications", "PUT": "save_medications"}.get(request.method, "other")
        elif is_overview:
            event_type, action = "overview", "view_overview"
        elif is_visit_list:
            event_type, action = "visit", "list_visits"
        elif is_visit:
            action = "create_visit" if request.method == "POST" else "update_visit_status"
        else:
            action = ("create" if request.method == "POST" else "update" if request.method == "PATCH"
                      else "list" if is_records else "view")
        occurred_at = datetime.now(timezone.utc).isoformat(timespec="microseconds")
        status_code = 500
        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers.setdefault("Cache-Control", "no-store")
            return response
        finally:
            # Capture denied requests too; authentication can fail before a route runs.
            def persist():
                with closing(connect(database_path)) as connection, connection:
                    if is_account:
                        target_id = getattr(request.state, "target_user_id", None)
                        if target_id is None and (is_account_deactivate or is_account_reactivate):
                            raw = parts[3]
                            if raw.isascii() and raw.isdecimal() and len(raw) <= 19:
                                candidate = int(raw)
                                if candidate <= 2**63 - 1:
                                    target_id = candidate
                        connection.execute(
                            "INSERT INTO volunteer_account_logs (occurred_at, user_id, action, status_code, "
                            "target_user_id, target_username) VALUES (?, ?, ?, ?, ?, ?)",
                            (occurred_at, getattr(request.state, "user_id", None),
                             "create_volunteer" if is_account_create else "reactivate_volunteer" if is_account_reactivate else "deactivate_volunteer", status_code,
                             target_id, getattr(request.state, "target_username", None)),
                        )
                        return
                    if not is_export:
                        raw_id = parts[3] if is_visit or is_profile or is_patient else ""
                        patient_id = getattr(request.state, "patient_id", None)
                        if patient_id is None:
                            patient_id = int(raw_id) if raw_id.isascii() and raw_id.isdecimal() and len(raw_id) < 19 else None
                        connection.execute(
                            "INSERT INTO activity_logs (occurred_at, user_id, event_type, action, "
                            "status_code, attempted_username, patient_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                            (occurred_at, getattr(request.state, "user_id", None),
                             event_type, action,
                             status_code, getattr(request.state, "attempted_username", None), patient_id),
                        )
                        return
                    connection.execute(
                        "INSERT INTO export_access_logs (occurred_at, user_id, action, status_code) "
                        "VALUES (?, ?, ?, ?)",
                        (occurred_at, getattr(request.state, "user_id", None),
                         "create" if request.method == "POST" and path == "/api/exports"
                         else "view" if request.method == "GET" and path.startswith("/api/exports/")
                         else "other", status_code),
                    )
            await run_in_threadpool(persist)

    def current_session(request: Request) -> tuple[str, dict]:
        token = request.cookies.get(COOKIE_NAME)
        session = request.app.state.sessions.get(token) if token else None
        if not session or session["expires_at"] <= time.monotonic():
            if token:
                request.app.state.sessions.pop(token, None)
                request.app.state.exports = {
                    key: value
                    for key, value in request.app.state.exports.items()
                    if value["session_token"] != token
                }
            raise HTTPException(status_code=401, detail="Sign in required")
        return token, session

    def current_user(
        request: Request, session_info: tuple[str, dict] = Depends(current_session)
    ) -> tuple[str, dict]:
        token, session = session_info
        with closing(connect(request.app.state.database_path)) as connection:
            row = connection.execute(
                "SELECT id, username, first_name, last_name, role, is_active FROM users WHERE id = ?",
                (session["user_id"],),
            ).fetchone()
        if row is None:
            revoke_sessions(session["user_id"])
            raise HTTPException(status_code=401, detail="Account unavailable")
        request.state.user_id = row["id"]
        if not row["is_active"]:
            revoke_sessions(row["id"])
            raise HTTPException(status_code=401, detail="Account unavailable")
        return token, public_user(row)

    @app.get("/api/access-logs")
    @app.get("/api/export-access-logs")
    def export_access_logs(
        request: Request,
        identity: tuple[str, dict] = Depends(current_user),
        user_id: int | None = Query(None, ge=1),
        anonymous: bool = False,
        outcome: Literal["success", "failure"] | None = None,
        action: Literal["create", "update", "view", "other", "login", "logout", "list",
                        "create_visit", "update_visit_status", "create_volunteer", "deactivate_volunteer", "reactivate_volunteer",
                        "list_contacts", "create_contact", "update_contact", "delete_contact",
                        "view_medications", "save_medications", "view_overview", "list_visits"] | None = None,
        event_type: Literal["export", "authentication", "patient", "volunteer_account", "contact", "medication", "overview", "visit"] | None = None,
        target_user_id: int | None = Query(None, ge=1),
        order: Literal["newest", "oldest"] = "newest",
        page: int = Query(1, ge=1),
        page_size: int = Query(20, ge=1, le=100),
    ):
        if identity[1]["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        clauses, parameters = [], []
        unified = request.url.path == "/api/access-logs"
        source = """(SELECT id, occurred_at, user_id, action, status_code,
            'export' AS event_type, NULL AS attempted_username, NULL AS patient_id,
            NULL AS target_user_id, NULL AS target_username FROM export_access_logs
            UNION ALL SELECT id, occurred_at, user_id, action, status_code,
            event_type, attempted_username, patient_id, NULL AS target_user_id, NULL AS target_username FROM activity_logs
            UNION ALL SELECT id, occurred_at, user_id, action, status_code,
            'volunteer_account' AS event_type, NULL AS attempted_username, NULL AS patient_id,
            target_user_id, target_username FROM volunteer_account_logs)""" if unified else "export_access_logs"
        if target_user_id is not None and unified:
            clauses.append("l.target_user_id = ?")
            parameters.append(target_user_id)
        if event_type and unified:
            clauses.append("l.event_type = ?")
            parameters.append(event_type)
        if user_id is not None:
            clauses.append("l.user_id = ?")
            parameters.append(user_id)
        if anonymous:
            clauses.append("l.user_id IS NULL")
        if outcome:
            clauses.append("l.status_code BETWEEN 200 AND 299" if outcome == "success"
                           else "l.status_code NOT BETWEEN 200 AND 299")
        if action:
            clauses.append("l.action = ?")
            parameters.append(action)
        where = " WHERE " + " AND ".join(clauses) if clauses else ""
        direction = "DESC" if order == "newest" else "ASC"
        with closing(connect(database_path)) as connection:
            total = connection.execute("SELECT COUNT(*) FROM " + source + " l" + where,
                                       parameters).fetchone()[0]
            rows = connection.execute(
                "SELECT l.*, u.first_name, u.last_name FROM " + source + " l "
                "LEFT JOIN users u ON u.id = l.user_id" + where +
                f" ORDER BY l.occurred_at {direction}, l.id {direction} LIMIT ? OFFSET ?",
                (*parameters, page_size, (page - 1) * page_size),
            ).fetchall()
            users = connection.execute("SELECT id, first_name, last_name FROM users ORDER BY first_name").fetchall()
        return JSONResponse({"items": [dict(row) for row in rows], "total": total,
                             "users": [dict(row) for row in users]},
                            headers={"Cache-Control": "no-store"})

    @app.post("/api/login")
    def login(payload: LoginInput, request: Request, response: Response) -> dict:
        username = payload.username.strip().lower()
        request.state.attempted_username = "".join(c for c in username if c.isprintable())[:100]
        with closing(connect(request.app.state.database_path)) as connection:
            row = connection.execute(
                "SELECT id, username, password_hash, first_name, last_name, role, is_active "
                "FROM users WHERE username = ?",
                (username,),
            ).fetchone()
        if row is None or not row["is_active"] or not verify_password(payload.password, row["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid username or password")
        request.state.user_id = row["id"]

        old_token = request.cookies.get(COOKIE_NAME)
        if old_token:
            request.app.state.sessions.pop(old_token, None)
            request.app.state.exports = {
                key: value
                for key, value in request.app.state.exports.items()
                if value["session_token"] != old_token
            }

        token = secrets.token_urlsafe(32)
        request.app.state.sessions[token] = {
            "user_id": row["id"],
            "expires_at": time.monotonic() + SESSION_SECONDS,
        }
        response.set_cookie(
            COOKIE_NAME,
            token,
            max_age=SESSION_SECONDS,
            httponly=True,
            samesite="lax",
            secure=False,  # Local HTTP demo only.
        )
        return public_user(row)

    @app.post("/api/logout")
    def logout(request: Request, response: Response) -> dict:
        token = request.cookies.get(COOKIE_NAME)
        if token:
            session = request.app.state.sessions.pop(token, None)
            if session and session["expires_at"] > time.monotonic():
                request.state.user_id = session["user_id"]
            request.app.state.exports = {
                key: value
                for key, value in request.app.state.exports.items()
                if value["session_token"] != token
            }
        response.delete_cookie(COOKIE_NAME)
        return {"signed_out": True}

    @app.get("/api/me")
    def me(identity: tuple[str, dict] = Depends(current_user)) -> dict:
        return identity[1]

    @app.get("/api/volunteers")
    def list_volunteers(
        include_inactive: bool = False,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        if identity[1]["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        with closing(connect(database_path)) as connection:
            rows = connection.execute(
                "SELECT id, username, first_name, last_name, role, is_active FROM users "
                "WHERE role = 'volunteer' AND (? OR is_active = 1) ORDER BY first_name, last_name, id",
                (include_inactive,),
            ).fetchall()
        return {"items": [public_user(row) for row in rows]}

    @app.post("/api/volunteers", status_code=201)
    def create_volunteer(payload: VolunteerCreate, request: Request, identity: tuple[str, dict] = Depends(current_user)) -> dict:
        request.state.target_username = payload.username
        if identity[1]["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        password_hash = hash_password(payload.password.get_secret_value())
        with closing(connect(database_path)) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            existing = connection.execute("SELECT id FROM users WHERE username = ? COLLATE NOCASE", (payload.username,)).fetchone()
            if existing:
                request.state.target_user_id = existing["id"]
                raise HTTPException(status_code=409, detail="Username already exists")
            cursor = connection.execute(
                "INSERT INTO users (username, password_hash, first_name, last_name, role, is_active) "
                "VALUES (?, ?, ?, ?, 'volunteer', 1)",
                (payload.username, password_hash, payload.first_name, payload.last_name),
            )
            row = connection.execute("SELECT * FROM users WHERE id = ?", (cursor.lastrowid,)).fetchone()
        request.state.target_user_id = row["id"]
        return public_user(row)

    @app.post("/api/volunteers/{user_id}/deactivate")
    def deactivate_volunteer(user_id: int, request: Request, identity: tuple[str, dict] = Depends(current_user)) -> dict:
        if identity[1]["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        with closing(connect(database_path)) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Volunteer not found")
            request.state.target_user_id = row["id"]
            request.state.target_username = row["username"]
            if row["role"] != "volunteer":
                raise HTTPException(status_code=400, detail="Only volunteer accounts can be deactivated")
            connection.execute("UPDATE users SET is_active = 0 WHERE id = ?", (user_id,))
            row = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        revoke_sessions(user_id)
        return public_user(row)

    @app.post("/api/volunteers/{user_id}/reactivate")
    def reactivate_volunteer(user_id: int, request: Request, identity: tuple[str, dict] = Depends(current_user)) -> dict:
        if identity[1]["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        with closing(connect(database_path)) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Volunteer not found")
            request.state.target_user_id = row["id"]
            request.state.target_username = row["username"]
            if row["role"] != "volunteer":
                raise HTTPException(status_code=400, detail="Only volunteer accounts can be reactivated")
            was_inactive = not row["is_active"]
            connection.execute("UPDATE users SET is_active = 1 WHERE id = ?", (user_id,))
            row = connection.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if was_inactive:
            revoke_sessions(user_id)
        return public_user(row)

    def check_assignment(connection, volunteer_id: int | None):
        if volunteer_id is not None:
            volunteer = connection.execute(
                "SELECT id FROM users WHERE id = ? AND role = 'volunteer' AND is_active = 1", (volunteer_id,)
            ).fetchone()
            if volunteer is None:
                raise HTTPException(status_code=422, detail="Assigned user must be an active volunteer")

    @app.post("/api/records", status_code=201)
    def create_record(
        payload: PatientCreate,
        request: Request,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        user = identity[1]
        if user["role"] != "manager" and "assigned_volunteer_id" in payload.model_fields_set:
            raise HTTPException(status_code=403, detail="Only managers can set volunteer assignments")
        volunteer_id = payload.assigned_volunteer_id if user["role"] == "manager" else user["id"]
        values = payload.model_dump(mode="json")
        values["assigned_volunteer_id"] = volunteer_id
        with closing(connect(database_path)) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            check_assignment(connection, volunteer_id)
            columns = ", ".join(values)
            placeholders = ", ".join("?" for _ in values)
            cursor = connection.execute(
                f"INSERT INTO patients ({columns}) VALUES ({placeholders})", tuple(values.values()),
            )
            row = connection.execute("SELECT * FROM patients WHERE id = ?", (cursor.lastrowid,)).fetchone()
        request.state.patient_id = row["id"]
        return dict(row)

    @app.patch("/api/records/{patient_id}")
    def update_record(
        patient_id: int,
        payload: PatientUpdate,
        request: Request,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        user = identity[1]
        if user["role"] != "manager" and "assigned_volunteer_id" in payload.model_fields_set:
            raise HTTPException(status_code=403, detail="Only managers can set volunteer assignments")
        changes = payload.model_dump(mode="json", exclude_unset=True)
        with closing(connect(database_path)) as connection, connection:
            # Keep the ownership check and write together, including during reassignment.
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Patient not found")
            if user["role"] != "manager" and row["assigned_volunteer_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="Patient not assigned to user")
            if ("assigned_volunteer_id" in changes
                    and changes["assigned_volunteer_id"] != row["assigned_volunteer_id"]):
                check_assignment(connection, changes["assigned_volunteer_id"])
            # Field names come only from the validated model; all values are parameters.
            assignments = ", ".join(f"{field} = ?" for field in changes)
            connection.execute(
                f"UPDATE patients SET {assignments} WHERE id = ?", (*changes.values(), patient_id)
            )
            updated = connection.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        return dict(updated)

    @app.get("/api/records")
    def list_records(
        request: Request,
        page: int = Query(1, ge=1),
        page_size: int = Query(20, ge=1, le=100),
        assigned_volunteer_id: int | None = Query(None, ge=1),
        unassigned: bool = False,
        search: str = Query("", max_length=100),
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        user = identity[1]
        if user["role"] != "manager" and (assigned_volunteer_id is not None or unassigned):
            raise HTTPException(status_code=403, detail="Only managers can filter patient assignments")
        if assigned_volunteer_id is not None and unassigned:
            raise HTTPException(status_code=400, detail="Choose a volunteer or unassigned patients, not both")
        restriction = "" if user["role"] == "manager" else " WHERE assigned_volunteer_id = ?"
        parameters = () if user["role"] == "manager" else (user["id"],)
        if user["role"] == "manager":
            if assigned_volunteer_id is not None:
                restriction, parameters = " WHERE assigned_volunteer_id = ?", (assigned_volunteer_id,)
            elif unassigned:
                restriction = " WHERE assigned_volunteer_id IS NULL"
        for term in search.lower().split():
            restriction += (" AND " if restriction else " WHERE ") + "instr(lower(first_name || ' ' || last_name), ?) > 0"
            parameters = (*parameters, term)
        with closing(connect(request.app.state.database_path)) as connection:
            total = connection.execute(
                "SELECT COUNT(*) FROM patients" + restriction, parameters
            ).fetchone()[0]
            rows = connection.execute(
                "SELECT id, first_name, last_name, birth_date, assigned_volunteer_id "
                "FROM patients" + restriction + " ORDER BY id LIMIT ? OFFSET ?",
                (*parameters, page_size, (page - 1) * page_size),
            ).fetchall()
        return {"total": total, "page": page, "items": [dict(row) for row in rows]}

    @app.get("/api/records/{patient_id}")
    def get_record(
        patient_id: int,
        request: Request,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        user = identity[1]
        with closing(connect(request.app.state.database_path)) as connection:
            connection.execute("BEGIN")
            row = connection.execute(
                "SELECT * FROM patients WHERE id = ?",
                (patient_id,),
            ).fetchone()
            if row is None:
                raise HTTPException(status_code=404, detail="Patient not found")
            if user["role"] != "manager" and row["assigned_volunteer_id"] != user["id"]:
                raise HTTPException(status_code=403, detail="Patient not assigned to user")
            visits = connection.execute(
                "SELECT id, patient_id, recorded_by_user_id, scheduled_at, status, reason "
                "FROM visits WHERE patient_id = ? ORDER BY julianday(scheduled_at), id",
                (patient_id,),
            ).fetchall()
        return {"patient": dict(row), "visits": [dict(visit) for visit in visits]}

    def check_patient_access(connection, patient_id: int, user: dict):
        patient = connection.execute(
            "SELECT assigned_volunteer_id FROM patients WHERE id = ?", (patient_id,)
        ).fetchone()
        if patient is None:
            raise HTTPException(status_code=404, detail="Patient not found")
        if user["role"] != "manager" and patient["assigned_volunteer_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="Patient not assigned to user")

    register_profile_routes(app, database_path, current_user, check_patient_access)

    @app.post("/api/records/{patient_id}/visits", status_code=201)
    def create_visit(
        patient_id: int,
        payload: VisitCreate,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        user = identity[1]
        with closing(connect(database_path)) as connection, connection:
            # Lock before checking assignment so reassignment cannot race the write.
            connection.execute("BEGIN IMMEDIATE")
            check_patient_access(connection, patient_id, user)
            cursor = connection.execute(
                "INSERT INTO visits (patient_id, recorded_by_user_id, scheduled_at, status, reason) "
                "VALUES (?, ?, ?, ?, ?)",
                (patient_id, user["id"], payload.scheduled_at.isoformat(), payload.status, payload.reason),
            )
            row = connection.execute("SELECT * FROM visits WHERE id = ?", (cursor.lastrowid,)).fetchone()
        return dict(row)

    @app.patch("/api/records/{patient_id}/visits/{visit_id}")
    def update_visit_status(
        patient_id: int,
        visit_id: int,
        payload: VisitStatusUpdate,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> dict:
        with closing(connect(database_path)) as connection, connection:
            connection.execute("BEGIN IMMEDIATE")
            check_patient_access(connection, patient_id, identity[1])
            # Both IDs must match: an owned patient ID cannot authorize another patient's visit.
            cursor = connection.execute(
                "UPDATE visits SET status = ? WHERE id = ? AND patient_id = ?",
                (payload.status, visit_id, patient_id),
            )
            if cursor.rowcount == 0:
                raise HTTPException(status_code=404, detail="Visit not found for patient")
            row = connection.execute("SELECT * FROM visits WHERE id = ?", (visit_id,)).fetchone()
        return dict(row)

    @app.post("/api/exports", status_code=201)
    def create_export(
        request: Request, identity: tuple[str, dict] = Depends(current_user)
    ) -> dict:
        token, user = identity
        if user["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        with closing(connect(request.app.state.database_path)) as connection:
            connection.execute("BEGIN")
            patients = [
                dict(row)
                for row in connection.execute(
                    "SELECT * FROM patients ORDER BY id"
                )
            ]
            contacts = [dict(row) | {"is_emergency_contact": bool(row["is_emergency_contact"])}
                        for row in connection.execute("SELECT * FROM patient_contacts ORDER BY id")]
            medications = [dict(row) for row in connection.execute("SELECT * FROM patient_medications ORDER BY id")]
            visits = [
                dict(row)
                for row in connection.execute(
                    "SELECT id, patient_id, recorded_by_user_id, scheduled_at, status, reason "
                    "FROM visits ORDER BY id"
                )
            ]
        export_id = secrets.token_urlsafe(18)
        request.app.state.exports[export_id] = {
            "session_token": token,
            "payload": {"patients": patients, "visits": visits, "contacts": contacts, "medications": medications},
        }
        return {
            "id": export_id,
            "patient_count": len(patients),
            "visit_count": len(visits),
            "contact_count": len(contacts),
            "medication_count": len(medications),
            "view_url": f"/api/exports/{export_id}",
        }

    @app.get("/api/exports/{export_id}")
    def view_export(
        export_id: str,
        request: Request,
        identity: tuple[str, dict] = Depends(current_user),
    ) -> JSONResponse:
        token, user = identity
        if user["role"] != "manager":
            raise HTTPException(status_code=403, detail="Manager role required")
        export = request.app.state.exports.get(export_id)
        if export is None or export["session_token"] != token:
            raise HTTPException(status_code=404, detail="Export not found")
        return JSONResponse(export["payload"], headers={"Cache-Control": "no-store"})

    return app


app = create_app()
