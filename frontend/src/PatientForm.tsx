import { t, message } from './i18n'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleAlert, LoaderCircle, Save } from 'lucide-react'
import { api, ApiError, type PatientProfile, type PatientInput, type User, type Volunteer } from './api'
import { useUnsavedChanges } from './navigation'
import { today } from './ui'

export default function PatientForm({ patient, user, onSaved, onCancel, onExpired, onBusy }: {
  patient: PatientProfile | null
  user: User
  onSaved: (patient: PatientProfile) => void
  onCancel: () => void
  onExpired: () => void
  onBusy: (busy: boolean) => void
}) {
  const [firstName, setFirstName] = useState(patient?.first_name ?? '')
  const [lastName, setLastName] = useState(patient?.last_name ?? '')
  const [birthDate, setBirthDate] = useState(patient?.birth_date ?? '')
  const [assignment, setAssignment] = useState(patient?.assigned_volunteer_id?.toString() ?? '')
  const [contact, setContact] = useState({ phone_number: patient?.phone_number ?? '', email: patient?.email ?? '', address_line_1: patient?.address_line_1 ?? '', address_line_2: patient?.address_line_2 ?? '', city: patient?.city ?? '', state: patient?.state ?? 'FL', postal_code: patient?.postal_code ?? '' })
  const [saved, setSaved] = useState(false)
  const values = JSON.stringify([firstName, lastName, birthDate, assignment, contact])
  const initial = useRef(values)
  useUnsavedChanges(!saved && values !== initial.current)
  const [volunteers, setVolunteers] = useState<Volunteer[]>([])
  const [directoryLoading, setDirectoryLoading] = useState(user.role === 'manager')
  const [directoryError, setDirectoryError] = useState('')
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const firstInput = useRef<HTMLInputElement>(null)
  const submitting = useRef(false)
  const isManager = user.role === 'manager'

  useEffect(() => { firstInput.current?.focus() }, [])

  useEffect(() => {
    if (!isManager) return
    let cancelled = false
    setDirectoryLoading(true)
    setDirectoryError('')
    api.volunteers(true).then(data => { if (!cancelled) setVolunteers(data.items) }).catch((cause: unknown) => {
      if (cancelled) return
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setDirectoryError(cause instanceof Error ? cause.message : "Unable to load volunteers.")
    }).finally(() => { if (!cancelled) setDirectoryLoading(false) })
    return () => { cancelled = true }
  }, [isManager, revision, onExpired])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current || directoryLoading || directoryError) return
    setError('')
    if (!firstName.trim() || !lastName.trim()) {
      setError('Enter a first and last name. Names cannot contain only spaces.')
      return
    }
    const payload: PatientInput = { first_name: firstName.trim(), last_name: lastName.trim(), birth_date: birthDate, ...contact, email: contact.email.trim() || null, address_line_2: contact.address_line_2.trim() || null }
    if (isManager) payload.assigned_volunteer_id = assignment ? Number(assignment) : null
    submitting.current = true
    setBusy(true)
    onBusy(true)
    try {
      const saved = patient ? await api.updatePatient(patient.id, payload) : await api.createPatient(payload)
      setSaved(true)
      onSaved(saved)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(cause instanceof Error ? cause.message : "Unable to save patient. Please try again.")
    } finally {
      submitting.current = false
      setBusy(false)
      onBusy(false)
    }
  }

  return (
    <form onSubmit={submit} aria-label={patient ? t("Edit patient") : t("New patient")} className="space-y-5 px-5 py-6 sm:px-6">
      <div>
        <h2 id="patient-panel-title" className="text-xl font-semibold text-[#102a36]">{patient ? t("Edit patient") : t("New patient")}</h2>
        <p className="mt-1 text-sm text-slate-500">{patient ? t("Update patient details and save your changes.") : t("Add a patient to the clinic records.")}</p>
      </div>
      <fieldset disabled={busy} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">{t("First name")}<input ref={firstInput} className="field mt-1.5" autoComplete="off" required maxLength={100} value={firstName} onChange={e => setFirstName(e.target.value)} /></label>
          <label className="block text-sm font-medium">{t("Last name")}<input className="field mt-1.5" autoComplete="off" required maxLength={100} value={lastName} onChange={e => setLastName(e.target.value)} /></label>
        </div>
        <label className="block text-sm font-medium">{t("Date of birth")}<input type="date" className="field mt-1.5" required max={today()} value={birthDate} onChange={e => setBirthDate(e.target.value)} /></label>
        <h3 className="section-heading">{t('Contact information')}</h3>
        <p className="muted text-sm">{t('Required fields are marked *. US phone numbers and addresses only.')}</p>
        <div className="form-grid">
          {([
            ['phone_number', 'Phone number', true, 'tel', 30], ['email', 'Email address (optional)', false, 'email', 254],
            ['address_line_1', 'Street address', true, 'text', 150], ['address_line_2', 'Apartment or unit (optional)', false, 'text', 150],
            ['city', 'City', true, 'text', 100], ['state', 'State', true, 'text', 2], ['postal_code', 'ZIP code', true, 'text', 10],
          ] as const).map(([key, label, required, type, max]) => <label key={key}>{t(label)}{required && ' *'}<input className="field mt-1.5" type={type} required={required} maxLength={max} pattern={key === 'postal_code' ? '[0-9]{5}(-[0-9]{4})?' : key === 'state' ? '[A-Za-z]{2}' : undefined} value={contact[key]} onChange={e => setContact({ ...contact, [key]: e.target.value })} /></label>)}
        </div>
        {isManager ? (
          <div>
            <label className="block text-sm font-medium">{t("Assigned volunteer")}
              <select className="field mt-1.5" disabled={directoryLoading || !!directoryError} value={assignment} onChange={e => setAssignment(e.target.value)}>
                <option value="">{directoryLoading ? t("Loading volunteers…") : t("Unassigned")}</option>
                {volunteers.filter(volunteer => volunteer.is_active || volunteer.id === patient?.assigned_volunteer_id).map(volunteer => <option key={volunteer.id} value={volunteer.id} disabled={!volunteer.is_active}>{volunteer.first_name} {volunteer.last_name}{volunteer.is_active ? '' : t(" (inactive)")}</option>)}
              </select>
            </label>
            <p className="mt-2 text-xs text-slate-500">{t("Only managers can change assignments. Unassigned patients are visible only to managers.")}</p>
            {volunteers.some(volunteer => volunteer.id === patient?.assigned_volunteer_id && !volunteer.is_active) && <p className="mt-2 text-xs text-amber-800">{t("The assigned volunteer is inactive. You may keep the existing assignment, unassign it, or select an active volunteer.")}</p>}
            {directoryError && <div role="alert" className="mt-2 text-sm text-rose-800">{message(directoryError)} <button type="button" className="font-semibold underline" onClick={() => setRevision(v => v + 1)}>{t("Retry loading volunteers")}</button></div>}
          </div>
        ) : <p className="rounded-md border border-teal-100 bg-teal-50 p-3 text-sm text-teal-800">{patient ? t("You can edit details for patients assigned to you. Contact a manager to change their assignment.") : t("This patient will automatically be assigned to you.")}</p>}
      </fieldset>
      {error && <div role="alert" className="flex gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><CircleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0" />{message(error)}</div>}
      <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-5">
        <button type="button" disabled={busy} onClick={onCancel} className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50">{t("Cancel")}</button>
        <button type="submit" disabled={busy || directoryLoading || !!directoryError} className="primary-button">{busy ? <LoaderCircle size={17} aria-hidden="true" className="animate-spin" /> : <Save size={17} aria-hidden="true" />}{busy ? t("Saving…") : patient ? t("Save changes") : t("Create patient")}</button>
      </div>
    </form>
  )
}
