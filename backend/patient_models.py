"""Input validation for synthetic patient profiles; no clinical verification."""

import re
from datetime import date, datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints, field_validator, model_validator

CLINIC_ZONE = ZoneInfo("America/New_York")
PatientName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
VolunteerId = Annotated[int, Field(strict=True, gt=0)]
AddressLine = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
STATE_CODES = set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split())


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("email", "address_line_2", "reported_dose", "reported_frequency", mode="before", check_fields=False)
    @classmethod
    def optional_blank(cls, value):
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("phone_number", check_fields=False)
    @classmethod
    def phone(cls, value):
        if value is None or not re.fullmatch(r"\+?[0-9\s().-]{1,40}", value.strip()):
            raise ValueError("Enter a US phone number with 10 digits and optional country code 1")
        digits = re.sub(r"[^0-9]", "", value)
        if len(digits) == 11 and digits.startswith("1"):
            digits = digits[1:]
        if len(digits) != 10:
            raise ValueError("Enter a US phone number with 10 digits and optional country code 1")
        return "+1" + digits

    @field_validator("email", check_fields=False)
    @classmethod
    def email_syntax(cls, value):
        if value is not None and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", value):
            raise ValueError("Enter a valid email address")
        return value


class PatientInput(ProfileInput):
    @field_validator("first_name", "last_name", "birth_date", "phone_number", "address_line_1", "city", "state", "postal_code", check_fields=False)
    @classmethod
    def required_values(cls, value):
        if value is None:
            raise ValueError("Required patient fields cannot be null")
        if isinstance(value, date) and value > datetime.now(CLINIC_ZONE).date():
            raise ValueError("Birth date cannot be in the future")
        return value

    @field_validator("state", check_fields=False)
    @classmethod
    def state_code(cls, value):
        value = value.upper()
        if value not in STATE_CODES:
            raise ValueError("Enter a US state or DC code")
        return value

    @field_validator("postal_code", check_fields=False)
    @classmethod
    def zip_code(cls, value):
        if not re.fullmatch(r"[0-9]{5}(?:-[0-9]{4})?", value):
            raise ValueError("Enter a five-digit ZIP code or ZIP+4")
        return value


class PatientCreate(PatientInput):
    first_name: PatientName
    last_name: PatientName
    birth_date: date
    assigned_volunteer_id: VolunteerId | None = None
    phone_number: Annotated[str, StringConstraints(max_length=40)]
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] | None = None
    address_line_1: AddressLine
    address_line_2: AddressLine | None = None
    city: PatientName
    state: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=2)]
    postal_code: Annotated[str, StringConstraints(strip_whitespace=True, max_length=10)]


class PatientUpdate(PatientInput):
    first_name: PatientName | None = None
    last_name: PatientName | None = None
    birth_date: date | None = None
    assigned_volunteer_id: VolunteerId | None = None
    phone_number: Annotated[str, StringConstraints(max_length=40)] | None = None
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] | None = None
    address_line_1: AddressLine | None = None
    address_line_2: AddressLine | None = None
    city: PatientName | None = None
    state: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=2)] | None = None
    postal_code: Annotated[str, StringConstraints(strip_whitespace=True, max_length=10)] | None = None

    @model_validator(mode="after")
    def require_changes(self):
        if not self.model_fields_set:
            raise ValueError("Supply at least one patient field to update")
        return self


class ContactCreate(ProfileInput):
    first_name: PatientName
    last_name: PatientName
    relationship: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
    phone_number: Annotated[str, StringConstraints(max_length=40)]
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] | None = None
    is_emergency_contact: StrictBool = False


class ContactUpdate(ProfileInput):
    first_name: PatientName | None = None
    last_name: PatientName | None = None
    relationship: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)] | None = None
    phone_number: Annotated[str, StringConstraints(max_length=40)] | None = None
    email: Annotated[str, StringConstraints(strip_whitespace=True, max_length=254)] | None = None
    is_emergency_contact: StrictBool | None = None

    @model_validator(mode="after")
    def require_changes(self):
        if not self.model_fields_set:
            raise ValueError("Supply at least one contact field to update")
        if any(getattr(self, field) is None for field in self.model_fields_set - {"email"}):
            raise ValueError("Required contact fields cannot be null")
        return self


class MedicationItem(ProfileInput):
    medication_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
    reported_dose: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None = None
    reported_frequency: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None = None


class MedicationCollection(ProfileInput):
    collection_status: Literal["not_collected", "none_reported", "medications_reported"]
    reported_on: date | None = None
    items: Annotated[list[MedicationItem], Field(max_length=100)]

    @model_validator(mode="after")
    def consistent_report(self):
        if self.collection_status == "not_collected":
            if self.items or self.reported_on is not None:
                raise ValueError("Not collected requires no items and no report date")
        elif self.reported_on is None or self.reported_on > datetime.now(CLINIC_ZONE).date():
            raise ValueError("Provide a report date that is not in the future")
        elif bool(self.items) != (self.collection_status == "medications_reported"):
            raise ValueError("Reported medication state must match the list contents")
        return self
