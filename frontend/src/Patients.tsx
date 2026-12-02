import { useEffect, useState } from 'react'
import { ArrowDownToLine, ArrowUpRight, ChevronLeft, ChevronRight, Plus, Search, ShieldCheck } from 'lucide-react'
import { api, ApiError, type ExportResult, type RecordPage, type User, type Volunteer } from './api'
import { t } from './i18n'
import { Link, useNavigation } from './navigation'
import { dateLabel, ErrorNotice, errorText, Loading, PageTitle } from './ui'

export default function Patients({ user, directoryRevision }: { user: User; directoryRevision: number }) {
  const { path, navigate } = useNavigation()
  const query = new URLSearchParams(path.split('?')[1])
  const search = query.get('search') ?? '', assignment = user.role === 'manager' ? query.get('assignment') ?? 'all' : 'all'
  const page = Math.max(1, Number(query.get('page')) || 1)
  const [input, setInput] = useState(search)
  const [data, setData] = useState<RecordPage | null>(null)
  const [directory, setDirectory] = useState<Volunteer[]>([])
  const [directoryError, setDirectoryError] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [exportBusy, setExportBusy] = useState(false)
  const [exportResult, setExportResult] = useState<ExportResult | null>(null)
  const [exportError, setExportError] = useState('')
  useEffect(() => setInput(search), [search])
  useEffect(() => {
    const controller = new AbortController()
    setData(null); setLoading(true); setError('')
    api.records(page, 20, controller.signal, assignment, search).then(value => { if (!controller.signal.aborted) setData(value) }).catch(cause => { if (!controller.signal.aborted) setError(errorText(cause)) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [page, assignment, search, revision])
  useEffect(() => {
    if (user.role !== 'manager') return
    const controller = new AbortController()
    setDirectoryError('')
    api.volunteers(true, controller.signal).then(value => { if (!controller.signal.aborted) setDirectory(value.items) }).catch(cause => { if (!controller.signal.aborted) setDirectoryError(errorText(cause)) })
    return () => controller.abort()
  }, [user.role, directoryRevision, revision])
  function filter(values: Record<string, string>) {
    const next = new URLSearchParams(query)
    for (const [key, value] of Object.entries(values)) if (value && value !== 'all') next.set(key, value); else next.delete(key)
    navigate(`/patients?${next}`)
  }
  function accountName(id: number | null) {
    if (id === null) return t('Unassigned')
    const person = id === user.id ? user : directory.find(row => row.id === id)
    return person ? `${person.first_name} ${person.last_name}` : t('User #{id}', { id })
  }
  async function createExport() {
    setExportBusy(true); setExportResult(null); setExportError('')
    try { setExportResult(await api.createExport()) } catch (cause) { setExportError(cause instanceof ApiError && cause.status === 403 ? 'Export denied. Manager access required.' : errorText(cause)) } finally { setExportBusy(false) }
  }
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 20))
  return <main className="page"><PageTitle title="Patients" subtitle={user.role === 'manager' ? 'All clinic patients' : 'Patients assigned to you'} actions={<><Link to="/patients/new" className="secondary-button"><Plus size={17} />{t('New patient')}</Link><button disabled={exportBusy} className="primary-button" onClick={createExport}><ArrowDownToLine size={17} />{t('Export JSON')}</button></>} />
    {exportError && <ErrorNotice text={exportError} />}
    {exportResult && <div role="status" className="success-notice"><strong>{t('Export ready.')}</strong> {t('{patients} patients, {visits} visits, {contacts} related persons and {medications} medications.', { patients: exportResult.patient_count, visits: exportResult.visit_count, contacts: exportResult.contact_count, medications: exportResult.medication_count })}<a href={`/exports/${encodeURIComponent(exportResult.id)}`} className="text-link" target="_blank" rel="noopener noreferrer">{t('Open JSON')} ↗</a></div>}
    <section className="panel"><div className="list-toolbar"><form role="search" onSubmit={e => { e.preventDefault(); filter({ search: input.trim(), page: '1' }) }} className="search-form"><label>{t('Search patients')}<div className="search-input"><Search size={17} aria-hidden="true" /><input type="search" className="field" maxLength={100} placeholder={t('First name, last name, or full name')} value={input} onChange={e => setInput(e.target.value)} /></div></label><button className="primary-button">{t('Search')}</button>{(input || search) && <button type="button" className="text-link" onClick={() => { setInput(''); filter({ search: '', page: '1' }) }}>{t('Clear search')}</button>}</form>
    {user.role === 'manager' && <label>{t('Patient assignment')}<select className="field" value={assignment} onChange={e => filter({ assignment: e.target.value, page: '1' })}><option value="all">{t('All patients')}</option><option value="unassigned">{t('Unassigned patients')}</option>{directory.map(row => <option key={row.id} value={row.id}>{row.first_name} {row.last_name}{row.is_active ? '' : t(' (inactive)')}</option>)}</select></label>}</div>
    {directoryError && <ErrorNotice text={directoryError} retry={() => setRevision(value => value + 1)} />}
    <div className="panel-heading"><h2>{t('Patient directory')} <span className="count-pill">{data?.total ?? '–'}</span></h2><span className="scope-badge"><ShieldCheck size={14} />{t(user.role === 'manager' ? 'Manager access' : 'Assigned records only')}</span></div>
    {loading ? <Loading /> : error ? <ErrorNotice text={error} retry={() => setRevision(value => value + 1)} /> : <><div className="table-scroll"><table className="data-table"><thead><tr>{['Patient', 'Birth date', 'Assigned volunteer', ''].map((label, index) => <th key={index}>{t(label)}</th>)}</tr></thead><tbody>{data?.items.map(patient => <tr key={patient.id}><td><Link to={`/patients/${patient.id}`} className="patient-link"><span className="avatar">{patient.first_name[0]}{patient.last_name[0]}</span><span><strong>{patient.first_name} {patient.last_name}</strong><small>{t('Patient')} #{String(patient.id).padStart(4, '0')}</small></span></Link></td><td>{dateLabel(patient.birth_date)}</td><td>{accountName(patient.assigned_volunteer_id)}</td><td><Link to={`/patients/${patient.id}`} className="text-link">{t('View profile')}<ArrowUpRight size={15} /></Link></td></tr>)}</tbody></table></div>{!data?.items.length && <p className="empty-state">{t('No patients match your search and current access or assignment filter.')}</p>}</>}
    <div className="pagination"><span>{t('Showing {start}–{end} of {total}', { start: data?.items.length ? (page - 1) * 20 + 1 : 0, end: data?.items.length ? (page - 1) * 20 + data.items.length : 0, total: data?.total ?? 0 })}</span><div><button className="icon-button" disabled={loading || page <= 1} aria-label={t('Previous page')} onClick={() => filter({ page: String(page - 1) })}><ChevronLeft size={18} /></button><span>{t('Page {page} of {pages}', { page, pages })}</span><button className="icon-button" disabled={loading || page >= pages} aria-label={t('Next page')} onClick={() => filter({ page: String(page + 1) })}><ChevronRight size={18} /></button></div></div></section>
    <p className="page-footnote">{t(user.role === 'manager' ? 'Export JSON includes all clinic patients, regardless of the current filters.' : 'Manager access required.')}</p>
  </main>
}
