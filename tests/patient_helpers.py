"""Complete synthetic registration input and compact-list projection."""

CONTACT_FIELDS = {
    "phone_number": "(305) 555-0101",
    "address_line_1": "100 Example Street",
    "city": "Miami",
    "state": "FL",
    "postal_code": "33101",
}


def patient_summary(patient):
    return {key: patient[key] for key in ("id", "first_name", "last_name", "birth_date", "assigned_volunteer_id")}
