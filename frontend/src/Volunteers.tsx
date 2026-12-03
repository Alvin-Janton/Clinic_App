import { t, message } from './i18n'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, CircleAlert, LoaderCircle, Plus, RefreshCw, ShieldCheck, UserRound, UserRoundCheck, UserRoundMinus } from 'lucide-react'
import { api, ApiError, type Volunteer } from './api'
import { useUnsavedChanges } from './navigation'

const secondaryButton = 'inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50'

function VolunteerForm({ onCreated, onCancel, onExpired, onBusy }: {
  onCreated: (volunteer: Volunteer) => void
  onCancel: () => void
  onExpired: () => void
  onBusy: (busy: boolean) => void
}) {
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const firstInput = useRef<HTMLInputElement>(null)
  useEffect(() => { firstInput.current?.focus() }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    setError('')
    if (!firstName.trim() || !lastName.trim()) { setError('Enter a first and last name.'); return }
    if (!password.trim()) { setError('Password cannot contain only spaces.'); return }
    if (password !== confirmation) { setError('The passwords do not match.'); return }
    submitting.current = true
    setBusy(true)
    onBusy(true)
    try {
      const created = await api.createVolunteer({ first_name: firstName.trim(), last_name: lastName.trim(), username: username.trim().toLowerCase(), password })
      setPassword('')
      setConfirmation('')
      onCreated(created)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(cause instanceof Error ? cause.message : "Unable to create volunteer. Please try again.")
    } finally {
      submitting.current = false
      setBusy(false)
      onBusy(false)
    }
  }

  return (
    <form onSubmit={submit} aria-label={t("Create volunteer")} className="mt-6 rounded-lg border border-teal-200 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="text-lg font-semibold">{t("New volunteer")}</h2>
      <p className="mt-1 text-sm text-slate-500">{t("Create an individual sign-in. New accounts have volunteer permissions.")}</p>
      <fieldset disabled={busy} className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">{t("First name")}<input ref={firstInput} className="field mt-1.5" required maxLength={100} value={firstName} onChange={e => setFirstName(e.target.value)} /></label>
        <label className="text-sm font-medium">{t("Last name")}<input className="field mt-1.5" required maxLength={100} value={lastName} onChange={e => setLastName(e.target.value)} /></label>
        <label className="text-sm font-medium sm:col-span-2">{t("Username")}<input className="field mt-1.5" required minLength={3} maxLength={50} pattern="[A-Za-z0-9][A-Za-z0-9._\-]*" autoComplete="off" autoCapitalize="none" spellCheck={false} value={username} onChange={e => setUsername(e.target.value)} aria-describedby="volunteer-username-help" /><span id="volunteer-username-help" className="mt-1.5 block text-xs font-normal text-slate-500">{t("3–50 letters, numbers, dots, underscores or hyphens. Saved in lowercase; must be unique.")}</span></label>
        <label className="text-sm font-medium">{t("Password")}<input className="field mt-1.5" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} aria-describedby="volunteer-password-help" /></label>
        <label className="text-sm font-medium">{t("Confirm password")}<input className="field mt-1.5" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={confirmation} onChange={e => setConfirmation(e.target.value)} /></label>
        <p id="volunteer-password-help" className="text-xs text-slate-500 sm:col-span-2">{t("Use 8–128 characters. Passwords are not shown after creation; share the credentials directly with the volunteer.")}</p>
      </fieldset>
      {error && <p role="alert" className="mt-4 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><CircleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0" />{message(error)}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4"><button type="button" disabled={busy} onClick={onCancel} className={secondaryButton}>{t("Cancel")}</button><button type="submit" disabled={busy} className="primary-button">{busy ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}{busy ? t("Creating…") : t("Create volunteer")}</button></div>
    </form>
  )
}

export default function Volunteers({ onExpired, onChanged, onBusy }: {
  onExpired: () => void
  onChanged: () => void
  onBusy: (busy: boolean) => void
}) {
  const [volunteers, setVolunteers] = useState<Volunteer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [creating, setCreating] = useState(false)
  useUnsavedChanges(creating)
  const [pending, setPending] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const [status, setStatus] = useState('all')
  const submitting = useRef(false)
  const newButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const pageRef = useRef<HTMLElement>(null)
  const previousPending = useRef<number | null>(null)

  useEffect(() => {
    if (pending !== previousPending.current) {
      if (pending !== null) pageRef.current?.querySelector<HTMLButtonElement>('[role="group"] button')?.focus()
      else restoreFocus.current = true
      previousPending.current = pending
    }
    if (restoreFocus.current && !busy && !creating && pending === null) {
      newButton.current?.focus()
      restoreFocus.current = false
    }
  }, [busy, creating, pending])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    api.volunteers(true, controller.signal).then(data => setVolunteers(data.items)).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(cause instanceof Error ? cause.message : "Unable to load volunteers.")
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [revision, onExpired])

  function changeBusy(value: boolean) { setBusy(value); onBusy(value) }

  async function changeActiveStatus(volunteer: Volunteer) {
    if (submitting.current) return
    submitting.current = true
    changeBusy(true)
    setError('')
    try {
      const saved = await (volunteer.is_active ? api.deactivateVolunteer(volunteer.id) : api.reactivateVolunteer(volunteer.id))
      restoreFocus.current = true
      setVolunteers(previous => previous.map(row => row.id === saved.id ? saved : row))
      setPending(null)
      setNotice(saved.is_active
        ? `${saved.first_name} ${saved.last_name} reactivated. They can sign in again with their existing password.`
        : `${saved.first_name} ${saved.last_name} deactivated. Existing patient assignments have been kept for review.`)
      onChanged()
      newButton.current?.focus()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(cause instanceof Error ? cause.message : volunteer.is_active
        ? "Unable to deactivate volunteer. Please try again."
        : "Unable to reactivate volunteer. Please try again.")
    } finally { submitting.current = false; changeBusy(false) }
  }

  const filtered = volunteers.filter(volunteer => status === 'all' || volunteer.is_active === (status === 'active'))
  return (
    <main ref={pageRef} className="page">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-teal-700"><ShieldCheck size={15} aria-hidden="true" />{t("Manager workspace")}</p><h1 tabIndex={-1} className="text-2xl font-semibold sm:text-3xl">{t("Volunteers")}</h1><p className="mt-2 text-sm text-slate-600">{t("Manage individual sign-ins and account access.")}</p></div>
        <button ref={newButton} type="button" disabled={busy || creating || loading || pending !== null} onClick={() => { setCreating(true); setNotice('') }} className="primary-button"><Plus size={17} aria-hidden="true" />{t("New volunteer")}</button>
      </div>
      {notice && <p role="status" className="mt-6 flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"><Check size={17} aria-hidden="true" className="mt-0.5 shrink-0" />{message(notice)}</p>}
      {creating && <VolunteerForm onExpired={onExpired} onBusy={changeBusy} onCancel={() => { restoreFocus.current = true; setCreating(false) }} onCreated={saved => {
        restoreFocus.current = true
        setVolunteers(previous => [...previous, saved].sort((a, b) => a.first_name.localeCompare(b.first_name) || a.last_name.localeCompare(b.last_name) || a.id - b.id))
        setStatus('all'); setCreating(false); setNotice(`${saved.first_name} ${saved.last_name} created. Username: ${saved.username}.`); onChanged(); newButton.current?.focus()
      }} />}
      {error && <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><span>{message(error)}</span><button type="button" disabled={busy} onClick={() => setRevision(v => v + 1)} className="font-semibold underline">{t("Retry loading volunteers")}</button></div>}
      <section aria-label={t("Volunteer accounts")} className="mt-7 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5"><h2 className="font-semibold">{t("Accounts")} <span className="ml-2 rounded bg-[#eef5f7] px-2 py-0.5 text-xs text-slate-700">{loading ? '–' : volunteers.length}</span></h2><div className="flex items-center gap-3"><label className="text-sm font-medium"><span className="sr-only">{t("Account status")}</span><select aria-label={t("Account status")} disabled={busy || pending !== null} className="field" value={status} onChange={e => setStatus(e.target.value)}><option value="all">{t("All accounts")}</option><option value="active">{t("Active")}</option><option value="inactive">{t("Inactive")}</option></select></label><button type="button" disabled={busy || loading || creating || pending !== null} className="icon-button" aria-label={t("Refresh volunteers")} onClick={() => setRevision(v => v + 1)}><RefreshCw size={17} aria-hidden="true" /></button></div></div>
        {loading ? <p role="status" className="px-5 py-10 text-center text-sm text-slate-500">{t("Loading volunteers…")}</p> : <ul className="divide-y divide-slate-100">
          {filtered.map(volunteer => <li key={volunteer.id} className="px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3"><span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-teal-800"><UserRound size={18} aria-hidden="true" /></span><div className="min-w-0"><p className="break-words text-sm font-semibold">{volunteer.first_name} {volunteer.last_name}</p><p className="break-all text-xs text-slate-500">{volunteer.username}</p></div></div><div className="flex items-center gap-3"><span className={`rounded border px-2 py-0.5 text-xs font-semibold ${volunteer.is_active ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-100 text-slate-600'}`}>{volunteer.is_active ? t("Active") : t("Inactive")}</span><button type="button" disabled={busy || creating || pending !== null} className={`text-sm font-semibold underline underline-offset-2 ${volunteer.is_active ? 'text-rose-800' : 'text-teal-800'}`} aria-label={t(volunteer.is_active ? 'Deactivate {name}' : 'Reactivate {name}', { name: `${volunteer.first_name} ${volunteer.last_name}` })} onClick={() => { setPending(volunteer.id); setNotice(''); setError('') }}>{t(volunteer.is_active ? "Deactivate" : "Reactivate")}</button></div></div>
            {pending === volunteer.id && <div role="group" aria-label={t(volunteer.is_active ? 'Confirm deactivation of {name}' : 'Confirm reactivation of {name}', { name: `${volunteer.first_name} ${volunteer.last_name}` })} className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-4"><p className="text-sm font-semibold text-amber-950">{t(volunteer.is_active ? 'Deactivate {name}?' : 'Reactivate {name}?', { name: `${volunteer.first_name} ${volunteer.last_name}` })}</p><p className="mt-1 text-sm text-amber-900">{t(volunteer.is_active ? "They will lose access and be signed out on their next request. Patient assignments and history stay intact. Reassign their patients from Patient records." : "They can sign in again with their existing password and access their currently assigned patients. Previous sessions stay signed out.")}</p><div className="mt-3 flex flex-wrap justify-end gap-2"><button type="button" disabled={busy} className={secondaryButton} onClick={() => { setPending(null); newButton.current?.focus() }}>{t("Cancel")}</button><button type="button" disabled={busy} onClick={() => changeActiveStatus(volunteer)} className={`inline-flex min-h-[42px] items-center gap-2 rounded-md border px-4 text-sm font-semibold text-white ${volunteer.is_active ? 'border-rose-800 bg-rose-800 hover:bg-rose-900' : 'border-teal-800 bg-teal-800 hover:bg-teal-900'}`}>{busy ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : volunteer.is_active ? <UserRoundMinus size={17} aria-hidden="true" /> : <UserRoundCheck size={17} aria-hidden="true" />}{t(volunteer.is_active ? "Deactivate account" : "Reactivate account")}</button></div></div>}
          </li>)}
          {!filtered.length && <li className="px-5 py-10 text-center text-sm text-slate-500">{t("No matching volunteer accounts.")}</li>}
        </ul>}
      </section>
    </main>
  )
}
