import { t, message, locale } from './i18n'
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { api, ApiError, type AccessLogPage } from './api'

function actionLabel(log: AccessLogPage['items'][number]): string {
  const extra = ({ list_contacts: 'List related persons', create_contact: 'Create related person', update_contact: 'Update related person', delete_contact: 'Remove related person', view_medications: 'View medication report', save_medications: 'Save medication report', view_overview: 'View overview', list_visits: 'List visits' } as Record<string, string>)[log.action]
  if (extra) return `${t(extra)}${log.patient_id === null ? '' : ` · ${t('Patient')} #${log.patient_id}`}`
  if (log.event_type === 'volunteer_account') return log.action === 'create_volunteer' ? t("Create volunteer") : log.action === 'reactivate_volunteer' ? t("Reactivate volunteer") : t("Deactivate volunteer")
  if (log.event_type === 'patient') {
    if (log.action === 'list') return t("List patients")
    const patient = log.patient_id !== null ? ` #${log.patient_id}` : ''
    if (log.action === 'create_visit') return t('Create visit for patient{id}', { id: patient })
    if (log.action === 'update_visit_status') return t('Update visit status for patient{id}', { id: patient })
    return t(log.action === 'create' ? 'Create patient{id}' : log.action === 'update' ? 'Update patient{id}' : 'View patient{id}', { id: patient })
  }
  return ({ login: t("Login"), logout: t("Logout"), create: t("Create export"), view: t("View export") } as Record<string, string>)[log.action] ?? t("Other request")
}

export default function AccessLogs({ onExpired }: { onExpired: () => void }) {
  const [data, setData] = useState<AccessLogPage | null>(null)
  const [user, setUser] = useState('')
  const [targetUser, setTargetUser] = useState('')
  const [outcome, setOutcome] = useState('')
  const [action, setAction] = useState('')
  const [eventType, setEventType] = useState('')
  const [order, setOrder] = useState('newest')
  const [page, setPage] = useState(1)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ page: String(page), order })
    if (user === 'anonymous') query.set('anonymous', 'true')
    else if (user) query.set('user_id', user)
    if (outcome) query.set('outcome', outcome)
    if (action) query.set('action', action)
    if (targetUser) query.set('target_user_id', targetUser)
    if (eventType) query.set('event_type', eventType)
    setLoading(true)
    setError('')
    api.accessLogs(query, controller.signal).then(setData).catch((cause: unknown) => {
      if (controller.signal.aborted) return
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(cause instanceof Error ? cause.message : "Unable to load access logs.")
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [user, targetUser, outcome, action, eventType, order, page, revision, onExpired])

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 20))
  return (
    <main className="page">
      <div className="flex items-center justify-between gap-4">
        <h1 tabIndex={-1} className="text-2xl font-semibold">{t("Access logs")}</h1>
        <button className="icon-button border border-slate-200 bg-white" title={t("Refresh logs")} aria-label={t("Refresh logs")} disabled={loading} onClick={() => setRevision(v => v + 1)}><RefreshCw size={18} /></button>
      </div>
      <div className="my-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <label className="text-sm font-medium">{t("Log type")}<select className="field mt-2" value={eventType} onChange={e => { setEventType(e.target.value); setPage(1) }}><option value="">{t("All types")}</option><option value="export">{t("Exports")}</option><option value="authentication">{t("Authentication")}</option><option value="patient">{t("Patient access")}</option><option value="volunteer_account">{t("Volunteer accounts")}</option><option value="contact">{t("Related persons")}</option><option value="medication">{t("Patient-reported medications")}</option><option value="overview">{t("Overview")}</option><option value="visit">{t("Visits")}</option></select></label>
        <label className="text-sm font-medium">{t("Actor")}<select className="field mt-2" value={user} onChange={e => { setUser(e.target.value); setPage(1) }}><option value="">{t("All users")}</option><option value="anonymous">{t("Unauthenticated")}</option>{data?.users.map(u => <option key={u.id} value={u.id}>{u.first_name} {u.last_name}</option>)}</select></label>
        <label className="text-sm font-medium">{t("Target account")}<select className="field mt-2" value={targetUser} onChange={e => { setTargetUser(e.target.value); setPage(1) }}><option value="">{t("All targets")}</option>{data?.users.map(u => <option key={u.id} value={u.id}>{u.first_name} {u.last_name}</option>)}</select></label>
        <label className="text-sm font-medium">{t("Outcome")}<select className="field mt-2" value={outcome} onChange={e => { setOutcome(e.target.value); setPage(1) }}><option value="">{t("All outcomes")}</option><option value="success">{t("Successful")}</option><option value="failure">{t("Unsuccessful")}</option></select></label>
        <label className="text-sm font-medium">{t("Action")}<select className="field mt-2" value={action} onChange={e => { setAction(e.target.value); setPage(1) }}><option value="">{t("All actions")}</option><option value="create">{t("Create patient / export")}</option><option value="update">{t("Update patient")}</option><option value="create_visit">{t("Create visit")}</option><option value="update_visit_status">{t("Update visit status")}</option><option value="create_volunteer">{t("Create volunteer")}</option><option value="deactivate_volunteer">{t("Deactivate volunteer")}</option><option value="reactivate_volunteer">{t("Reactivate volunteer")}</option><option value="view">{t("View")}</option><option value="list">{t("List patients")}</option><option value="login">{t("Login")}</option><option value="logout">{t("Logout")}</option><option value="list_contacts">{t("List related persons")}</option><option value="create_contact">{t("Create related person")}</option><option value="update_contact">{t("Update related person")}</option><option value="delete_contact">{t("Remove related person")}</option><option value="view_medications">{t("View medication report")}</option><option value="save_medications">{t("Save medication report")}</option><option value="view_overview">{t("View overview")}</option><option value="list_visits">{t("List visits")}</option><option value="other">{t("Other request")}</option></select></label>
        <label className="text-sm font-medium">{t("Sort")}<select className="field mt-2" value={order} onChange={e => { setOrder(e.target.value); setPage(1) }}><option value="newest">{t("Newest first")}</option><option value="oldest">{t("Oldest first")}</option></select></label>
      </div>
      {error && <p role="alert" className="mb-4 text-sm text-rose-800">{message(error)}</p>}
      <p role="status" className="mb-3 text-sm text-slate-500">{loading ? t("Loading logs...") : t(data?.total === 1 ? '{count} attempt' : '{count} attempts', { count: data?.total ?? 0 })}</p>
      {!loading && !error && <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#eef5f7]"><tr>{[t("Time (local)"), t("Actor"), t("Type"), t("Action"), t("Target account"), t("Outcome")].map(label => <th key={label} className="px-4 py-3 font-semibold">{label}</th>)}</tr></thead>
          <tbody>{data?.items.map(log => <tr key={`${log.event_type}-${log.id}`} className="border-t border-slate-100">
            <td className="whitespace-nowrap px-4 py-3">{new Date(log.occurred_at).toLocaleString(locale())}</td>
            <td className="max-w-60 break-words px-4 py-3">{log.user_id !== null ? `${log.first_name} ${log.last_name}` : log.attempted_username ? t('Unverified: {username}', { username: log.attempted_username }) : t("Unauthenticated")}</td>
            <td className="px-4 py-3">{log.event_type === 'volunteer_account' ? t("Volunteer accounts") : log.event_type === 'patient' ? t("Patient access") : log.event_type === 'authentication' ? t("Authentication") : log.event_type === 'contact' ? t("Related persons") : log.event_type === 'medication' ? t("Patient-reported medications") : log.event_type === 'overview' ? t("Overview") : log.event_type === 'visit' ? t("Visits") : t("Export")}</td>
            <td className="px-4 py-3">{actionLabel(log)}</td>
            <td className="max-w-60 break-words px-4 py-3">{log.event_type !== 'volunteer_account' ? '—' : log.target_user_id !== null ? `${log.target_username ?? t("Account")} (#${log.target_user_id})` : log.target_username ? t('Requested username: {username}', { username: log.target_username }) : t("Not identified")}</td>
            <td className="px-4 py-3"><span className={log.status_code >= 200 && log.status_code < 300 ? 'text-emerald-800' : 'text-amber-800'}>{log.status_code >= 200 && log.status_code < 300 ? t("Successful") : t("Unsuccessful")} ({log.status_code})</span></td>
          </tr>)}{!data?.items.length && <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-500">{t("No matching attempts.")}</td></tr>}</tbody>
        </table>
      </div>}
      <div className="mt-4 flex items-center justify-end gap-3 text-sm">
        <button className="icon-button" aria-label={t("Previous log page")} title={t("Previous page")} disabled={loading || page <= 1} onClick={() => setPage(v => v - 1)}><ChevronLeft size={18} /></button>
        <span>{t("Page {page} of {pages}", { page, pages })}</span>
        <button className="icon-button" aria-label={t("Next log page")} title={t("Next page")} disabled={loading || page >= pages} onClick={() => setPage(v => v + 1)}><ChevronRight size={18} /></button>
      </div>
    </main>
  )
}
