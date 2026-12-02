import { t, message, locale, visitReasonLabel } from './i18n'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CalendarDays, Check, CircleAlert, LoaderCircle, Plus, Save } from 'lucide-react'
import { api, ApiError, type Patient, type User, type Visit } from './api'
import { useUnsavedChanges } from './navigation'

const STATUSES: Visit['status'][] = ['scheduled', 'arrived', 'missed', 'cancelled']
const STATUS_STYLE: Record<Visit['status'], { badge: string; dot: string }> = {
  scheduled: { badge: 'border-blue-200 bg-blue-50 text-blue-800', dot: 'bg-blue-600' },
  arrived: { badge: 'border-emerald-200 bg-emerald-50 text-emerald-800', dot: 'bg-emerald-600' },
  missed: { badge: 'border-amber-200 bg-amber-50 text-amber-900', dot: 'bg-amber-500' },
  cancelled: { badge: 'border-slate-200 bg-slate-100 text-slate-700', dot: 'bg-slate-400' },
}
const secondaryButton = 'inline-flex items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50'

function titleCase(value: string) {
  return value.replace(/\b\w/g, letter => letter.toUpperCase())
}

function VisitForm({ visit, busy, onSubmit, onCancel }: {
  visit: Visit | null
  busy: boolean
  onSubmit: (values: { reason: string; scheduled_at: string; status: Visit['status'] }) => void
  onCancel: () => void
}) {
  const [reason, setReason] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [status, setStatus] = useState<Visit['status']>(visit?.status ?? 'scheduled')
  const [error, setError] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone

  useEffect(() => { formRef.current?.querySelector<HTMLElement>('input, select')?.focus() }, [])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (visit) { onSubmit({ reason: visit.reason, scheduled_at: visit.scheduled_at, status }); return }
    if (!reason.trim()) { setError('Enter a reason for the visit.'); return }
    // datetime-local is entered in the device timezone; send an unambiguous UTC instant.
    const scheduled = new Date(scheduledAt)
    if (!Number.isFinite(scheduled.getTime())) { setError('Enter a valid visit date and time.'); return }
    const pad = (n: number) => String(n).padStart(2, '0')
    const roundTrip = `${scheduled.getFullYear()}-${pad(scheduled.getMonth() + 1)}-${pad(scheduled.getDate())}T${pad(scheduled.getHours())}:${pad(scheduled.getMinutes())}`
    if (roundTrip !== scheduledAt) { setError('That local time does not exist. Choose another date and time.'); return }
    onSubmit({ reason: reason.trim(), scheduled_at: scheduled.toISOString(), status })
  }

  return (
    <form ref={formRef} onSubmit={submit} aria-label={visit ? t('Update status for visit {id}', { id: visit.id }) : t("Add visit")} className="space-y-4 rounded-md border border-teal-200 bg-white p-3.5">
      <h4 className="text-sm font-semibold text-[#102a36]">{visit ? t("Update visit status") : t("Add visit")}</h4>
      <fieldset disabled={busy} className="space-y-4">
        {!visit && <>
          <label className="block text-sm font-medium">{t("Visit date and time")}<input className="field mt-1.5" type="datetime-local" required value={scheduledAt} onChange={e => setScheduledAt(e.target.value)} aria-describedby="visit-timezone" /></label>
          <p id="visit-timezone" className="text-xs text-slate-500">{t("Enter your local time ({timezone}). Saved visits display in clinic time (Eastern).", { timezone })}</p>
          <label className="block text-sm font-medium">{t("Reason for visit")}<input className="field mt-1.5" required maxLength={200} placeholder={t("e.g. Bloodwork or routine checkup")} value={reason} onChange={e => setReason(e.target.value)} /></label>
        </>}
        <label className="block text-sm font-medium">{t("Visit status")}<select className="field mt-1.5" value={status} onChange={e => setStatus(e.target.value as Visit['status'])}>{STATUSES.map(value => <option key={value} value={value}>{t(titleCase(value))}</option>)}</select></label>
      </fieldset>
      {error && <p role="alert" className="text-sm text-rose-800">{message(error)}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3">
        <button type="button" disabled={busy} className={secondaryButton} onClick={onCancel}>{t("Cancel")}</button>
        <button type="submit" disabled={busy || (!!visit && status === visit.status)} className="primary-button">{busy ? <LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}{busy ? t("Saving…") : visit ? t("Save status") : t("Create visit")}</button>
      </div>
    </form>
  )
}

export default function Visits({ patient, visits, user, onSaved, onExpired, onAccessLost, onBusy, busy, accountName, createRequest = 0, onCreateHandled }: {
  patient: Patient
  visits: Visit[]
  user: User
  onSaved: (visit: Visit) => void
  onExpired: () => void
  onAccessLost: (message: string) => void
  onBusy: (busy: boolean) => void
  busy: boolean
  accountName: (id: number | null) => string
  createRequest?: number
  onCreateHandled?: () => void
}) {
  const [editor, setEditor] = useState<'new' | number | null>(null)
  useUnsavedChanges(editor !== null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const submitting = useRef(false)
  const sectionRef = useRef<HTMLElement>(null)
  const canManage = user.role === 'manager' || patient.assigned_volunteer_id === user.id
  useEffect(() => { if (createRequest > 0 && canManage) { setEditor('new'); onCreateHandled?.() } }, [createRequest, canManage, onCreateHandled])

  function finish() {
    setEditor(null)
    sectionRef.current?.querySelector<HTMLHeadingElement>('h3')?.focus()
  }

  async function save(values: { reason: string; scheduled_at: string; status: Visit['status'] }) {
    if (submitting.current || !canManage || editor === null) return
    submitting.current = true
    onBusy(true)
    setError('')
    try {
      const saved = editor === 'new' ? await api.createVisit(patient.id, values) : await api.updateVisitStatus(patient.id, editor, values.status)
      onSaved(saved)
      setNotice(editor === 'new' ? "Visit created successfully." : "Visit status updated successfully.")
      finish()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else if (cause instanceof ApiError && cause.status === 403) onAccessLost("This patient is no longer assigned to you. Visit changes were not saved.")
      else setError(cause instanceof Error ? cause.message : "Unable to save visit. Please try again.")
    } finally {
      submitting.current = false
      onBusy(false)
    }
  }

  return (
    <section ref={sectionRef} aria-labelledby="visits-heading" className="px-5 py-6 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2"><h3 id="visits-heading" tabIndex={-1} className="text-sm font-semibold text-[#102a36]">{t("Visits")}</h3><span className="text-xs text-slate-500">{visits.length} {t("total")}</span></div>
        {canManage && <button type="button" disabled={busy || editor !== null} className={secondaryButton} onClick={() => { setEditor('new'); setNotice(''); setError('') }}><Plus size={15} aria-hidden="true" />{t("Add visit")}</button>}
      </div>
      {notice && <p role="status" className="mb-4 flex items-center gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900"><Check size={16} aria-hidden="true" />{message(notice)}</p>}
      {error && <p role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><CircleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0" />{message(error)}</p>}
      {editor === 'new' && canManage && <div className="mb-5"><VisitForm visit={null} busy={busy} onSubmit={save} onCancel={() => { setError(''); finish() }} /></div>}
      {visits.length ? <ol className="relative before:absolute before:bottom-2 before:left-[4.5px] before:top-2 before:w-px before:bg-slate-200">
        {visits.map(visit => {
          const style = STATUS_STYLE[visit.status]
          return <li key={visit.id} className="relative pb-5 pl-6 last:pb-0">
            <span aria-hidden="true" className={`absolute left-0 top-1.5 size-2.5 rounded-full ring-4 ring-white ${style.dot}`} />
            <div className="rounded-md border border-slate-200 bg-white p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="min-w-0 break-words text-sm font-semibold text-[#102a36]"><span className="font-medium text-slate-500">{t("Reason for visit:")} </span>{visitReasonLabel(visit.reason)}</p>
                <span className={`shrink-0 rounded border px-2 py-0.5 text-xs font-semibold ${style.badge}`}>{t(titleCase(visit.status))}</span>
              </div>
              <p className="mt-2 flex items-center gap-1.5 text-xs text-slate-600"><CalendarDays aria-hidden="true" size={13} className="shrink-0" /><time dateTime={visit.scheduled_at}>{new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short' }).format(new Date(visit.scheduled_at))}</time></p>
              <p className="mt-1 text-xs text-slate-500">{t("Recorded by")} {accountName(visit.recorded_by_user_id)}</p>
              {canManage && <button type="button" disabled={busy || editor !== null} className="mt-3 text-xs font-semibold text-teal-800 underline underline-offset-2" aria-label={t('Update status for visit {id}', { id: visit.id })} onClick={() => { setEditor(visit.id); setNotice(''); setError('') }}>{t("Update status")}</button>}
            </div>
            {editor === visit.id && canManage && <div className="mt-2"><VisitForm visit={visit} busy={busy} onSubmit={save} onCancel={() => { setError(''); finish() }} /></div>}
          </li>
        })}
      </ol> : editor !== 'new' && <p className="rounded-md border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-sm text-slate-500">{t("No visits recorded for this patient.")}</p>}
    </section>
  )
}
