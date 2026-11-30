import { t, message, locale, LanguageToggle, useLanguage } from './i18n'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import AccessLogs from './AccessLogs'
import PatientForm from './PatientForm'
import Visits from './Visits'
import Volunteers from './Volunteers'
import {
  ArrowDownToLine,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  HeartPulse,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  UserRound,
  UsersRound,
  X,
} from 'lucide-react'
import {
  ApiError,
  MOCK_ENABLED,
  api,
  type ExportResult,
  type Patient,
  type PatientDetail,
  type RecordPage,
  type User,
  type Volunteer,
  type Visit,
} from './api'

const PAGE_SIZE = 20
const SESSION_CHANNEL = 'clinic-session'
const ACCOUNT_NAMES: Record<number, string> = {
  1: 'Andy Sotomayor',
  2: 'Elodie Coleman',
  3: 'Jacob Schnellinger',
  4: 'Kwesi Mcneishie',
}
const DEMO_ACCOUNTS = [
  { username: 'andy', name: 'Andy Sotomayor', role: 'Manager' },
  { username: 'elodie', name: 'Elodie Coleman', role: 'Volunteer' },
  { username: 'jacob', name: 'Jacob Schnellinger', role: 'Volunteer' },
  { username: 'kwesi', name: 'Kwesi Mcneishie', role: 'Volunteer' },
] as const

type ExportState =
  | { kind: 'success'; result: ExportResult }
  | { kind: 'denied' }
  | { kind: 'error'; message: string }
  | null

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again."
}

function birthDate(value: string): string {
  const [year = 0, month = 1, day = 1] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(locale(), {
    year: 'numeric', month: 'short', day: 'numeric',
  }).format(new Date(year, month - 1, day))
}

function ClinicBrand() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-teal-700 text-white">
        <HeartPulse aria-hidden="true" size={22} strokeWidth={2} />
      </span>
      <div className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-semibold text-[#18302e]">Homestead Community</span>
        <span className="block truncate text-xs font-medium text-slate-500">{t("Health Clinic")}</span>
      </div>
    </div>
  )
}

function LoginScreen({ onLogin, serviceError }: {
  onLogin: (username: string, password: string) => Promise<void>
  serviceError: string
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await onLogin(username.trim(), password)
    } catch (cause) {
      setError(messageFrom(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#f6f8f7]">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 sm:px-8">
        <ClinicBrand />
        <LanguageToggle />
      </header>
      <main className="mx-auto grid min-h-[calc(100vh-104px)] w-full max-w-6xl items-center px-5 pb-16 sm:px-8">
        <div className="mx-auto w-full max-w-[420px] py-8">
          <div className="mb-8">
            <span className="mb-5 flex size-12 items-center justify-center rounded-md border border-teal-200 bg-teal-50 text-teal-700">
              <LockKeyhole aria-hidden="true" size={23} />
            </span>
            <h1 className="text-3xl font-semibold text-[#18302e]">{t("Staff sign in")}</h1>
            <p className="mt-2 text-sm text-slate-600">Homestead Community Health Clinic</p>
          </div>

          <form onSubmit={submit} className="space-y-5" aria-label={t("Staff sign in")}>
            <div>
              <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-[#18302e]">{t("Username")}</label>
              <input
                id="username"
                autoComplete="username"
                className="field"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                placeholder={t("Your username")}
                required
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-[#18302e]">{t("Password")}</label>
              <input
                id="password"
                autoComplete="current-password"
                className="field"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
            </div>
            {(error || serviceError) && (
              <div role="alert" className="flex gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
                <CircleAlert aria-hidden="true" size={17} className="mt-0.5 shrink-0" />
                <span>{message(error || serviceError)}</span>
              </div>
            )}
            <button type="submit" disabled={busy} className="primary-button w-full justify-center">
              {busy ? <LoaderCircle aria-hidden="true" size={17} className="animate-spin" /> : <ArrowRight aria-hidden="true" size={17} />}
              {t('Sign in')}
            </button>
          </form>

          <div className="mt-9 border-t border-slate-200 pt-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-xs font-semibold uppercase text-slate-500">{t("Demo accounts")}</h2>
              <span className="text-xs text-slate-500">{t("Password:")} <code>password</code></span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  onClick={() => { setUsername(account.username); setPassword('password'); setError('') }}
                  className={`demo-account ${username === account.username ? 'demo-account-selected' : ''}`}
                >
                  <span className="block truncate text-sm font-medium">{account.name}</span>
                  <span className="block text-xs text-slate-500">{t(account.role)}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  )
}

function accountName(id: number | null): string {
  return id === null ? t("Unassigned") : ACCOUNT_NAMES[id] ?? t('User #{id}', { id })
}

function patientNumber(id: number): string {
  return `#${String(id).padStart(4, '0')}`
}

function initials(first: string, last: string): string {
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase()
}

type DetailError = { message: string; status: number }

function detailErrorTitle(error: DetailError): string {
  if (error.status === 403) return t("Access restricted")
  if (error.status === 404) return t("Record not found")
  if (error.status === 0) return t("Clinic service unavailable")
  return t("Record could not be loaded")
}

function PatientPanel({ detail, loading, error, onClose, creating, user, onSaved, onExpired, onVisitSaved, onAccessLost, accountName }: {
  detail: PatientDetail | null
  loading: boolean
  error: DetailError | null
  onClose: () => void
  creating: boolean
  user: User
  onSaved: (patient: Patient) => void
  onExpired: () => void
  onVisitSaved: (visit: Visit) => void
  onAccessLost: (message: string) => void
  accountName: (id: number | null) => string
}) {
  const panelRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const [editing, setEditing] = useState(creating)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const onBusy = useCallback((busy: boolean) => { savingRef.current = busy; setSaving(busy) }, [])

  useEffect(() => {
    if (!editing) closeRef.current?.focus()
  }, [editing, error])

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (creating) panelRef.current?.querySelector<HTMLInputElement>('input')?.focus()
    else closeRef.current?.focus()
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') { if (!savingRef.current) onClose(); return }
      if (event.key !== 'Tab' || !panelRef.current) return
      const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>('button, input, select, [href], [tabindex]:not([tabindex="-1"])')).filter(element => !element.matches(':disabled'))
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) return
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', onKeyDown)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = overflow
      opener?.focus()
    }
  }, [onClose, creating])

  const title = detail ? `${detail.patient.first_name} ${detail.patient.last_name}` : t("Patient details")

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div aria-hidden="true" onClick={() => { if (!savingRef.current) onClose() }} className="absolute inset-0 bg-[#102a28]/40" />
      <aside ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="patient-panel-title" className="relative flex h-full w-full flex-col bg-[#f6f8f7] shadow-2xl sm:max-w-[480px] sm:border-l sm:border-slate-200">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-wide text-teal-700">{creating ? t("Patient intake") : t("Patient record")}</p>
          <button ref={closeRef} disabled={saving} type="button" title={t("Close details")} aria-label={t("Close patient details")} onClick={onClose} className="icon-button">
            <X aria-hidden="true" size={19} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {editing && (creating || detail) && <PatientForm patient={creating ? null : detail!.patient} user={user} onExpired={onExpired} onBusy={onBusy} onSaved={patient => { setEditing(false); onSaved(patient) }} onCancel={() => { if (creating) onClose(); else { setEditing(false); closeRef.current?.focus() } }} />}
          {!editing && loading && (
            <div role="status" className="space-y-4 px-5 py-6 sm:px-6">
              <span className="sr-only">{t("Loading record")}</span>
              <div className="flex items-center gap-4"><div className="size-14 animate-pulse rounded-md bg-slate-200" /><div className="flex-1 space-y-2"><div className="h-5 w-2/3 animate-pulse rounded bg-slate-200" /><div className="h-3 w-1/3 animate-pulse rounded bg-slate-200" /></div></div>
              <div className="h-20 animate-pulse rounded-md bg-slate-200" />
              <div className="h-24 animate-pulse rounded-md bg-slate-200" />
            </div>
          )}

          {!editing && error && (
            <div role="alert" className="m-5 flex gap-3 rounded-md border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 sm:m-6">
              {error.status === 403 ? <LockKeyhole aria-hidden="true" size={18} className="mt-0.5 shrink-0" /> : <CircleAlert aria-hidden="true" size={18} className="mt-0.5 shrink-0" />}
              <div><p className="font-semibold">{detailErrorTitle(error)}</p><p className="mt-0.5">{message(error.message)}</p></div>
            </div>
          )}

          {!editing && detail && (
            <>
              <section className="border-b border-slate-200 bg-white px-5 pb-6 pt-6 sm:px-6">
                <div className="flex items-center gap-4">
                  <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-md bg-teal-50 text-lg font-semibold text-teal-800 ring-1 ring-teal-100">
                    {initials(detail.patient.first_name, detail.patient.last_name)}
                  </span>
                  <div className="min-w-0">
                    <h2 id="patient-panel-title" className="truncate text-xl font-semibold text-[#18302e] sm:text-2xl">{title}</h2>
                    <p className="mt-0.5 font-mono text-sm text-slate-500">{t('Patient {number}', { number: patientNumber(detail.patient.id) })}</p>
                  </div>
                </div>
                <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-slate-200 bg-slate-200">
                  <div className="bg-white p-3.5"><dt className="text-xs font-medium text-slate-500">{t("Date of birth")}</dt><dd className="mt-1 text-sm font-semibold text-[#18302e]">{birthDate(detail.patient.birth_date)}</dd></div>
                  <div className="bg-white p-3.5"><dt className="text-xs font-medium text-slate-500">{t("Assigned volunteer")}</dt><dd className="mt-1 truncate text-sm font-semibold text-[#18302e]">{accountName(detail.patient.assigned_volunteer_id)}</dd></div>
                </dl>
                <button type="button" disabled={saving} onClick={() => setEditing(true)} className="mt-4 inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-slate-50"><Pencil aria-hidden="true" size={15} />{t("Edit patient")}</button>
              </section>

              <Visits patient={detail.patient} visits={detail.visits} user={user} onSaved={onVisitSaved} onExpired={onExpired} onAccessLost={onAccessLost} onBusy={onBusy} busy={saving} accountName={accountName} />
            </>
          )}
          {!editing && !detail && <h2 id="patient-panel-title" className="sr-only">{title}</h2>}
        </div>
      </aside>
    </div>
  )
}

function PatientRow({ patient, active, onOpen, accountName }: { patient: Patient; active: boolean; onOpen: () => void; accountName: (id: number | null) => string }) {
  const name = `${patient.first_name} ${patient.last_name}`
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('Open record for {name}, patient {number}', { name, number: patientNumber(patient.id) })}
        className={`record-row group grid w-full text-left ${active ? 'bg-[#eef7f4]' : ''}`}
      >
        <span className="font-mono text-xs text-slate-500">{patientNumber(patient.id)}</span>
        <span className="flex min-w-0 items-center gap-3">
          <span aria-hidden="true" className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-[#eef3f2] text-xs font-semibold text-teal-800 sm:flex">{initials(patient.first_name, patient.last_name)}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-[#18302e]">{name}</span>
            <span className="mt-0.5 block truncate text-xs text-slate-500 md:hidden">{birthDate(patient.birth_date)} · {accountName(patient.assigned_volunteer_id)}</span>
          </span>
        </span>
        <span className="hidden text-sm text-slate-700 md:block">{birthDate(patient.birth_date)}</span>
        <span className={`hidden truncate text-sm md:block ${patient.assigned_volunteer_id === null ? 'italic text-slate-400' : 'text-slate-700'}`}>{accountName(patient.assigned_volunteer_id)}</span>
        <ChevronRight aria-hidden="true" size={17} className="text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-teal-700" />
      </button>
    </li>
  )
}

function RecordsWorkspace({ user, onSignOut, onExpired }: {
  user: User
  onSignOut: () => void
  onExpired: () => void
}) {
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [records, setRecords] = useState<RecordPage | null>(null)
  const [recordsLoading, setRecordsLoading] = useState(true)
  const [recordsError, setRecordsError] = useState('')
  const [activePatient, setActivePatient] = useState<number | null>(null)
  const [creatingPatient, setCreatingPatient] = useState(false)
  const [patientNotice, setPatientNotice] = useState('')
  const [detail, setDetail] = useState<PatientDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<DetailError | null>(null)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportState, setExportState] = useState<ExportState>(null)
  const [signOutBusy, setSignOutBusy] = useState(false)
  const [view, setView] = useState('records')
  const [accountBusy, setAccountBusy] = useState(false)
  const [directory, setDirectory] = useState<Volunteer[]>([])
  const [directoryRevision, setDirectoryRevision] = useState(0)
  const [assignmentFilter, setAssignmentFilter] = useState('all')
  const [nameInput, setNameInput] = useState('')
  const [nameSearch, setNameSearch] = useState('')
  const [directoryLoading, setDirectoryLoading] = useState(user.role === 'manager')
  const [directoryError, setDirectoryError] = useState('')

  useEffect(() => {
    if (user.role !== 'manager') return
    const controller = new AbortController()
    setDirectoryLoading(true)
    setDirectoryError('')
    api.volunteers(true, controller.signal).then(data => setDirectory(data.items)).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setDirectoryError(messageFrom(cause))
    }).finally(() => { if (!controller.signal.aborted) setDirectoryLoading(false) })
    return () => controller.abort()
  }, [user.role, directoryRevision, onExpired])

  function displayAccountName(id: number | null): string {
    if (id === user.id) return `${user.first_name} ${user.last_name}`
    const account = directory.find(item => item.id === id)
    return account ? `${account.first_name} ${account.last_name}${account.is_active ? '' : t(" (inactive)")}` : accountName(id)
  }

  function accountsChanged() { setDirectoryRevision(value => value + 1) }

  useEffect(() => {
    const controller = new AbortController()
    setRecordsLoading(true)
    setRecordsError('')
    api.records(page, PAGE_SIZE, controller.signal, user.role === 'manager' ? assignmentFilter : 'all', nameSearch)
      .then(data => {
        const lastPage = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
        if (page > lastPage) setPage(lastPage)
        else setRecords(data)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setRecordsError(messageFrom(cause))
      })
      .finally(() => { if (!controller.signal.aborted) setRecordsLoading(false) })
    return () => controller.abort()
  }, [page, reload, assignmentFilter, nameSearch, user.role, onExpired])

  function applyNameSearch(value: string) {
    const search = value.trim().replace(/\s+/g, ' ')
    setNameInput(search)
    if (search !== nameSearch) { setPage(1); setRecords(null); setNameSearch(search) }
  }

  async function openPatient(id: number) {
    setActivePatient(id)
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    try {
      setDetail(await api.record(id))
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setDetailError({ message: messageFrom(cause), status: cause instanceof ApiError ? cause.status : -1 })
    } finally {
      setDetailLoading(false)
    }
  }

  const closePatient = useCallback(() => { setActivePatient(null); setCreatingPatient(false) }, [])

  function patientSaved(patient: Patient) {
    const created = creatingPatient
    setCreatingPatient(false)
    setActivePatient(patient.id)
    setDetail(previous => ({ patient, visits: previous?.patient.id === patient.id ? previous.visits : [] }))
    setDetailError(null)
    setDetailLoading(false)
    setPatientNotice(`${patient.first_name} ${patient.last_name} ${created ? 'created' : 'updated'} successfully.`)
    setReload(value => value + 1)
    const matchesFilter = assignmentFilter === 'all' || (assignmentFilter === 'unassigned'
      ? patient.assigned_volunteer_id === null : patient.assigned_volunteer_id === Number(assignmentFilter))
    const matchesSearch = nameSearch.toLowerCase().split(/\s+/).filter(Boolean)
      .every(term => `${patient.first_name} ${patient.last_name}`.toLowerCase().includes(term))
    if (created && matchesFilter && matchesSearch) setPage(Math.ceil(((records?.total ?? 0) + 1) / PAGE_SIZE))
  }

  function visitSaved(visit: Visit) {
    setDetail(previous => previous?.patient.id === visit.patient_id ? {
      ...previous,
      visits: [...previous.visits.filter(item => item.id !== visit.id), visit]
        .sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || a.id - b.id),
    } : previous)
  }

  function visitAccessLost(message: string) {
    setDetail(null)
    setDetailError({ message, status: 403 })
    setReload(value => value + 1)
  }

  async function createExport() {
    setExportBusy(true)
    setExportState(null)
    try {
      setExportState({ kind: 'success', result: await api.createExport() })
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else if (cause instanceof ApiError && cause.status === 403) setExportState({ kind: 'denied' })
      else setExportState({ kind: 'error', message: messageFrom(cause) })
    } finally {
      setExportBusy(false)
    }
  }

  async function signOut() {
    setSignOutBusy(true)
    try {
      await api.logout()
      if ('BroadcastChannel' in window) {
        const channel = new BroadcastChannel(SESSION_CHANNEL)
        channel.postMessage('signed-out')
        channel.close()
      }
      onSignOut()
    } catch (cause) {
      setRecordsError(messageFrom(cause))
    } finally {
      setSignOutBusy(false)
    }
  }

  const isManager = user.role === 'manager'
  const pageCount = Math.max(1, Math.ceil((records?.total ?? 0) / PAGE_SIZE))
  const rangeStart = records?.total ? (page - 1) * PAGE_SIZE + 1 : 0
  const rangeEnd = records ? Math.min(page * PAGE_SIZE, records.total) : 0

  return (
    <div className="min-h-screen bg-[#f6f8f7]">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-7">
          <ClinicBrand />
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <LanguageToggle />
            <div className="hidden min-w-0 text-right sm:block">
              <p className="truncate text-sm font-semibold text-[#18302e]">{user.first_name} {user.last_name}</p>
              <p className="text-xs capitalize text-slate-500">{t(user.role === 'manager' ? 'Manager' : 'Volunteer')}</p>
            </div>
            <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm font-semibold text-blue-800">
              {initials(user.first_name, user.last_name)}
            </span>
            <button type="button" onClick={signOut} disabled={signOutBusy || accountBusy} title={t("Sign out")} aria-label={t("Sign out")} className="icon-button">
              {signOutBusy ? <LoaderCircle aria-hidden="true" size={18} className="animate-spin" /> : <LogOut aria-hidden="true" size={18} />}
            </button>
          </div>
        </div>
        {isManager && (
          <nav aria-label={t("Workspace views")} className="mx-auto flex max-w-7xl gap-4 overflow-x-auto overflow-y-hidden whitespace-nowrap px-4 sm:gap-6 sm:px-7">
            {[['records', t("Patient records")], ['volunteers', t("Volunteers")], ['logs', t("Access logs")]].map(([id, label]) => (
              <button key={id} type="button" disabled={accountBusy} aria-current={view === id ? 'page' : undefined} onClick={() => setView(id ?? 'records')} className={`-mb-px shrink-0 border-b-2 py-3 text-sm font-semibold transition-colors ${view === id ? 'border-teal-700 text-teal-800' : 'border-transparent text-slate-500 hover:text-[#18302e]'}`}>{label}</button>
            ))}
          </nav>
        )}
      </header>

      {view === 'volunteers' && isManager ? <Volunteers onExpired={onExpired} onChanged={accountsChanged} onBusy={setAccountBusy} /> : view === 'logs' && isManager ? <AccessLogs onExpired={onExpired} /> : (
        <main className="mx-auto max-w-7xl px-4 pb-16 pt-7 sm:px-7 sm:pt-9">
          <div className="grid gap-5 sm:flex sm:items-end sm:justify-between">
            <div className="min-w-0">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-teal-700"><UsersRound aria-hidden="true" size={15} /> {t("Clinic workspace")}</div>
              <h1 className="text-2xl font-semibold text-[#18302e] sm:text-3xl">{t("Patient records")}</h1>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                <span>{isManager ? t("All clinic patients") : t("Patients assigned to you")}</span>
                <span aria-hidden="true" className="text-slate-300">|</span>
                <span>{t("Synthetic demonstration data")}</span>
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => { setDetail(null); setDetailError(null); setActivePatient(null); setCreatingPatient(true) }} className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50"><Plus aria-hidden="true" size={17} />{t("New patient")}</button>
            <button type="button" onClick={createExport} disabled={exportBusy} className="primary-button justify-center sm:min-w-[156px]">
              {exportBusy ? <LoaderCircle aria-hidden="true" size={17} className="animate-spin" /> : isManager ? <ArrowDownToLine aria-hidden="true" size={17} /> : <LockKeyhole aria-hidden="true" size={17} />}
              {t('Export JSON')}
            </button>
            </div>
          </div>

          {patientNotice && <div role="status" className="mt-6 flex items-center justify-between gap-3 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"><span className="flex items-center gap-2"><Check aria-hidden="true" size={17} />{message(patientNotice)}</span><button type="button" aria-label={t("Dismiss patient notification")} onClick={() => setPatientNotice('')} className="icon-button"><X size={17} aria-hidden="true" /></button></div>}

          {exportState && (
            <div role="status" className={`mt-6 flex flex-wrap items-center justify-between gap-4 rounded-md border px-4 py-3.5 text-sm ${exportState.kind === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : exportState.kind === 'denied' ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
              {exportState.kind === 'success' ? (
                <>
                  <div className="flex min-w-0 items-center gap-3"><Check aria-hidden="true" size={18} className="shrink-0" /><span><strong>{t("Export ready.")}</strong> {t('{patients} patients and {visits} visits.', { patients: exportState.result.patient_count, visits: exportState.result.visit_count })}</span></div>
                  <a className="inline-flex items-center gap-1.5 font-semibold underline underline-offset-2" href={`/exports/${encodeURIComponent(exportState.result.id)}`} target="_blank" rel="noopener noreferrer">{t("Open JSON")} <ExternalLink aria-hidden="true" size={15} /></a>
                </>
              ) : exportState.kind === 'denied' ? (
                <div className="flex items-center gap-3"><LockKeyhole aria-hidden="true" size={18} className="shrink-0" /><span><strong>{t("Export denied.")}</strong> {t("Manager access required.")}</span></div>
              ) : (
                <div className="flex items-center gap-3"><CircleAlert aria-hidden="true" size={18} className="shrink-0" /><span>{message(exportState.message)}</span></div>
              )}
            </div>
          )}

          <section aria-labelledby="patients-heading" className="mt-7 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
            <form role="search" aria-label={t("Find patients")} onSubmit={event => { event.preventDefault(); applyNameSearch(nameInput) }} className="flex flex-wrap items-end gap-3 border-b border-slate-200 bg-[#f8faf9] px-4 py-4 sm:px-5">
              <label className="block min-w-0 grow text-sm font-medium">{t("Search patients")}
                <input type="search" className="field mt-1.5" placeholder={t("First name, last name, or full name")} maxLength={100} value={nameInput} onChange={event => setNameInput(event.target.value)} />
              </label>
              <button type="submit" className="primary-button"><Search size={16} aria-hidden="true" />{t("Search")}</button>
              {(nameInput || nameSearch) && <button type="button" onClick={() => applyNameSearch('')} className="min-h-[42px] rounded-md border border-slate-300 bg-white px-4 text-sm font-semibold hover:bg-slate-50">{t("Clear search")}</button>}
            </form>
            {isManager && <div className="border-b border-slate-200 bg-[#f8faf9] px-4 py-4 sm:px-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <label className="block w-full text-sm font-medium sm:max-w-xs">{t("Patient assignment")}
                  <select className="field mt-1.5" value={assignmentFilter} onChange={event => { setAssignmentFilter(event.target.value); setPage(1); setRecords(null) }}>
                    <option value="all">{t("All patients")}</option>
                    <option value="unassigned">{t("Unassigned patients")}</option>
                    {directory.map(volunteer => <option key={volunteer.id} value={volunteer.id}>{volunteer.first_name} {volunteer.last_name}{volunteer.is_active ? '' : t(" (inactive)")}</option>)}
                  </select>
                </label>
                <p className="text-xs text-slate-500">{t("Export JSON includes all clinic patients.")}</p>
              </div>
              {directoryLoading && <p role="status" className="mt-2 text-xs text-slate-500">{t("Loading volunteer options…")}</p>}
              {directoryError && <p role="alert" className="mt-2 text-sm text-rose-800">{t('Unable to load volunteer options:')} {message(directoryError)} <button type="button" className="font-semibold underline" onClick={accountsChanged}>{t("Retry")}</button></p>}
            </div>}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2.5">
                <h2 id="patients-heading" className="text-base font-semibold text-[#18302e]">{t("Patients")}</h2>
                <span className="rounded bg-[#eef3f2] px-2 py-0.5 text-xs font-semibold text-slate-700">{records?.total ?? '–'}</span>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-100 bg-teal-50 px-2.5 py-1 text-xs font-medium text-teal-800"><ShieldCheck aria-hidden="true" size={14} /> {isManager ? t("Manager access") : t("Assigned records only")}</span>
            </div>

            <div aria-hidden="true" className="record-row hidden border-b border-slate-200 bg-[#f8faf9] text-xs font-semibold uppercase tracking-wide text-slate-500 md:grid">
              <span>ID</span><span>{t("Patient")}</span><span>{t("Birth date")}</span><span>{t("Assigned volunteer")}</span><span />
            </div>

            {recordsError ? (
              <div role="alert" className="flex min-h-52 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                <CircleAlert aria-hidden="true" size={24} className="text-rose-600" />
                <p className="max-w-sm text-sm text-rose-900">{message(recordsError)}</p>
                <button type="button" onClick={() => setReload((value) => value + 1)} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-[#18302e] hover:bg-slate-50">{t("Try again")}</button>
              </div>
            ) : recordsLoading ? (
              <div role="status" aria-label={t("Loading patients")}>
                {Array.from({ length: 6 }, (_, index) => (
                  <div key={index} className="record-row grid">
                    <div className="h-3 w-10 animate-pulse rounded bg-slate-200" />
                    <div className="h-4 w-40 max-w-full animate-pulse rounded bg-slate-200" />
                    <div className="hidden h-3 w-24 animate-pulse rounded bg-slate-200 md:block" />
                    <div className="hidden h-3 w-28 animate-pulse rounded bg-slate-200 md:block" />
                    <span />
                  </div>
                ))}
              </div>
            ) : records?.items.length ? (
              <ul aria-label={t('Patients, page {page} of {pages}', { page, pages: pageCount })}>
                {records.items.map((patient) => <PatientRow key={patient.id} patient={patient} active={activePatient === patient.id} onOpen={() => openPatient(patient.id)} accountName={displayAccountName} />)}
              </ul>
            ) : (
              <div className="flex min-h-52 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-slate-500">
                <UserRound aria-hidden="true" size={24} className="text-slate-400" />
                <p className="font-medium text-[#18302e]">{t("No patients to show")}</p>
                <p>{nameSearch ? t("No patients match your search and current access or assignment filter.") : isManager ? assignmentFilter === 'all' ? t("There are no patient records yet.") : t("No patients match this assignment filter.") : t("No patients assigned to this account.")}</p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-[#f8faf9] px-4 py-3 text-sm text-slate-600 sm:px-5">
              <span aria-live="polite">{recordsLoading ? t("Loading…") : t('Showing {start}–{end} of {total}', { start: rangeStart, end: rangeEnd, total: records?.total ?? 0 })}</span>
              <div className="flex items-center gap-2">
                <button type="button" title={t("Previous page")} aria-label={t("Previous page")} disabled={page <= 1 || recordsLoading} onClick={() => setPage((value) => value - 1)} className="icon-button border border-slate-200 bg-white"><ChevronLeft aria-hidden="true" size={17} /></button>
                <span className="min-w-[88px] text-center text-xs font-medium">{t('Page {page} of {pages}', { page, pages: pageCount })}</span>
                <button type="button" title={t("Next page")} aria-label={t("Next page")} disabled={page >= pageCount || recordsLoading} onClick={() => setPage((value) => value + 1)} className="icon-button border border-slate-200 bg-white"><ChevronRight aria-hidden="true" size={17} /></button>
              </div>
            </div>
          </section>
        </main>
      )}

      {(creatingPatient || activePatient !== null) && <PatientPanel key={creatingPatient ? 'new' : activePatient} creating={creatingPatient} user={user} detail={detail} loading={detailLoading} error={detailError} onClose={closePatient} onSaved={patientSaved} onExpired={onExpired} onVisitSaved={visitSaved} onAccessLost={visitAccessLost} accountName={displayAccountName} />}
    </div>
  )
}


function ExportViewer({ exportId }: { exportId: string }) {
  const [content, setContent] = useState<string | null>(null)

  useEffect(() => {
    api.export(exportId)
      .then((payload) => setContent(JSON.stringify(payload, null, 2)))
      .catch((cause: unknown) => setContent(JSON.stringify({ detail: messageFrom(cause) })))

    if (!('BroadcastChannel' in window)) return
    const channel = new BroadcastChannel(SESSION_CHANNEL)
    channel.onmessage = (event: MessageEvent) => {
      if (event.data === 'signed-out') window.location.reload()
    }
    return () => channel.close()
  }, [exportId])

  return <main className="min-h-screen bg-white p-4 text-[#18302e]"><pre className="overflow-x-auto whitespace-pre-wrap break-words font-mono text-sm">{content ?? t('Loading export...')}</pre></main>
}

function ClinicApp() {
  const [user, setUser] = useState<User | null>(null)
  const [checking, setChecking] = useState(true)
  const [serviceError, setServiceError] = useState('')

  useEffect(() => {
    api.me()
      .then(setUser)
      .catch((cause: unknown) => {
        if (!(cause instanceof ApiError && cause.status === 401)) setServiceError(messageFrom(cause))
      })
      .finally(() => setChecking(false))
  }, [])

  if (checking) {
    return <div className="flex min-h-screen items-center justify-center gap-3 bg-[#f6f8f7] text-sm text-slate-600"><LoaderCircle aria-hidden="true" size={20} className="animate-spin" /> {t("Opening clinic workspace")}</div>
  }

  if (!user) {
    return <LoginScreen serviceError={serviceError} onLogin={async (username, password) => { const signedIn = await api.login(username, password); setServiceError(''); setUser(signedIn) }} />
  }

  return <RecordsWorkspace user={user} onSignOut={() => setUser(null)} onExpired={() => setUser(null)} />
}

function MockBanner() {
  return (
    <div role="note" className="border-b border-amber-300 bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-950">
      {t("Preview demo: synthetic data from a mock API, not connected to the clinic backend.")}
    </div>
  )
}

function App() {
  useLanguage()
  const exportId = window.location.pathname.match(/^\/exports\/([^/]+)$/)?.[1]
  return (
    <>
      {MOCK_ENABLED && <MockBanner />}
      {exportId ? <ExportViewer exportId={decodeURIComponent(exportId)} /> : <ClinicApp />}
    </>
  )
}

export default App
