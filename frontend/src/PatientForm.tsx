import { t, message } from './i18n'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleAlert, LoaderCircle, Save } from 'lucide-react'
import { api, ApiError, type Patient, type PatientInput, type User, type Volunteer } from './api'

export default function PatientForm({ patient, user, onSaved, onCancel, onExpired, onBusy }: {
  patient: Patient | null
  user: User
  onSaved: (patient: Patient) => void
  onCancel: () => void
  onExpired: () => void
  onBusy: (busy: boolean) => void
}) {
  const [firstName, setFirstName] = useState(patient?.first_name ?? '')
  const [lastName, setLastName] = useState(patient?.last_name ?? '')
  const [birthDate, setBirthDate] = useState(patient?.birth_date ?? '')
  const [assignment, setAssignment] = useState(patient?.assigned_volunteer_id?.toString() ?? '')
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
    const payload: PatientInput = { first_name: firstName.trim(), last_name: lastName.trim(), birth_date: birthDate }
    if (isManager) payload.assigned_volunteer_id = assignment ? Number(assignment) : null
    submitting.current = true
    setBusy(true)
    onBusy(true)
    try {
      const saved = patient ? await api.updatePatient(patient.id, payload) : await api.createPatient(payload)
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
        <h2 id="patient-panel-title" className="text-xl font-semibold text-[#18302e]">{patient ? t("Edit patient") : t("New patient")}</h2>
        <p className="mt-1 text-sm text-slate-500">{patient ? t("Update patient details and save your changes.") : t("Add a patient to the clinic records.")}</p>
      </div>
      <fieldset disabled={busy} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm font-medium">{t("First name")}<input ref={firstInput} className="field mt-1.5" autoComplete="off" required maxLength={100} value={firstName} onChange={e => setFirstName(e.target.value)} /></label>
          <label className="block text-sm font-medium">{t("Last name")}<input className="field mt-1.5" autoComplete="off" required maxLength={100} value={lastName} onChange={e => setLastName(e.target.value)} /></label>
        </div>
        <label className="block text-sm font-medium">{t("Date of birth")}<input type="date" className="field mt-1.5" required max={new Date().toISOString().slice(0, 10)} value={birthDate} onChange={e => setBirthDate(e.target.value)} /></label>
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
