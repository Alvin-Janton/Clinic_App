import { useEffect, useState } from 'react'
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Plus, UsersRound } from 'lucide-react'
import { api, type Overview, type VisitPage, type WorkspaceVisit } from './api'
import { t, visitReasonLabel } from './i18n'
import { Link, useNavigation } from './navigation'
import { Badge, dateLabel, ErrorNotice, errorText, Loading, PageTitle, statuses, timeLabel, titleCase, today } from './ui'

function VisitTable({ items }: { items: WorkspaceVisit[] }) {
  return <div className="table-scroll"><table className="data-table"><thead><tr>{['Patient', 'Visit date and time', 'Reason for visit', 'Visit status', ''].map((label, index) => <th key={index}>{t(label)}</th>)}</tr></thead><tbody>{items.map(visit => <tr key={visit.id}><td><Link className="patient-link" to={`/patients/${visit.patient_id}?tab=visits`}><strong>{visit.patient_first_name} {visit.patient_last_name}</strong></Link></td><td><time dateTime={visit.scheduled_at}>{timeLabel(visit.scheduled_at)}</time></td><td>{visitReasonLabel(visit.reason)}</td><td><Badge status={visit.status} /></td><td><Link className="text-link" to={`/patients/${visit.patient_id}?tab=visits`}>{t('Manage visit')}<ArrowUpRight size={14} /></Link></td></tr>)}</tbody></table></div>
}
export function OverviewPage() {
  const { path, navigate } = useNavigation()
  const selectedDate = new URLSearchParams(path.split('?')[1]).get('date') || today()
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    setLoading(true); setData(null); setError('')
    api.overview(selectedDate).then(value => { if (active) setData(value) }).catch(cause => { if (active) setError(errorText(cause)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [selectedDate, revision])
  return <main className="page"><PageTitle title="Overview" subtitle="A clear view of your clinic day." actions={<Link to="/patients/new" className="primary-button"><Plus size={17} />{t('New patient')}</Link>} />
    <section className="welcome-card"><div><p className="eyebrow">{t('Homestead, Florida')}</p><h2>{t('Every connection counts.')}</h2><p>{t('People, visits, and the details that bring them together.')}</p></div><div className="welcome-mark" aria-hidden="true"><span /><span /><span /></div></section>
    <div className="date-toolbar"><label>{t('Clinic date (Eastern)')}<input type="date" required className="field" value={selectedDate} onChange={e => { if (e.target.value) navigate(`/overview?date=${e.target.value}`) }} /></label><button className="secondary-button" onClick={() => navigate(`/overview?date=${today()}`)}>{t('Today')}</button><button className="demo-date-button" onClick={() => navigate('/overview?date=2026-10-07')}>{t('Show demo date: October 7, 2026')}</button></div>
    {error && <ErrorNotice text={error} retry={() => setRevision(value => value + 1)} />}{loading ? <Loading /> : data && <><div className="stats-grid"><article className="stat-card"><span className="stat-icon"><UsersRound size={20} /></span><p>{t('Accessible patients')}</p><strong>{data.patient_count}</strong><small>{t('Within your current access')}</small></article><article className="stat-card"><span className="stat-icon pink"><CalendarDays size={20} /></span><p>{t('Visits on selected date')}</p><strong>{data.visit_count}</strong><small>{dateLabel(data.date)}</small></article><article className="stat-card status-summary"><p>{t('Visit status breakdown')}</p><dl>{statuses.map(status => <div key={status}><dt><Badge status={status} /></dt><dd>{data.status_counts[status]}</dd></div>)}</dl></article></div>
    <section className="panel"><div className="panel-heading"><div><h2>{t('Selected-date visits')}</h2><p className="muted">{t('Up to five visits, ordered by clinic time.')}</p></div><Link to={`/visits?start_date=${selectedDate}&end_date=${selectedDate}`} className="text-link">{t('View all visits')}<ArrowUpRight size={15} /></Link></div>{data.items.length ? <VisitTable items={data.items} /> : <p className="empty-state">{t('No visits scheduled for this date within your access.')}</p>}</section></>}
    <p className="page-footnote">{t('Demo visits are dated October 1–7, 2026. They are historical examples, not today’s appointments.')}</p>
  </main>
}
export function VisitsWorkspace() {
  const { path, navigate } = useNavigation()
  const query = new URLSearchParams(path.split('?')[1])
  const start = query.get('start_date') || '', end = query.get('end_date') || '', status = query.get('status') || ''
  const page = Math.max(1, Number(query.get('page')) || 1)
  const [data, setData] = useState<VisitPage | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const key = `${page}|${start}|${end}|${status}`
  useEffect(() => {
    let active = true
    const requestQuery = new URLSearchParams({ page: String(page), page_size: '20' })
    if (start) requestQuery.set('start_date', start)
    if (end) requestQuery.set('end_date', end)
    if (status) requestQuery.set('status', status)
    setData(null); setLoading(true); setError('')
    api.visits(requestQuery).then(value => { if (active) setData(value) }).catch(cause => { if (active) setError(errorText(cause)) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [key, revision])
  function filter(values: Record<string, string>) {
    const next = new URLSearchParams(query)
    for (const [name, value] of Object.entries(values)) if (value) next.set(name, value); else next.delete(name)
    navigate(`/visits?${next}`)
  }
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 20))
  return <main className="page"><PageTitle title="Visits" subtitle="Schedule and attendance across the patients you can access." /><section className="panel"><div className="list-toolbar"><label>{t('From date')}<input className="field" type="date" value={start} onChange={e => filter({ start_date: e.target.value, page: '1' })} /></label><label>{t('Through date')}<input className="field" type="date" value={end} min={start || undefined} onChange={e => filter({ end_date: e.target.value, page: '1' })} /></label><label>{t('Visit status')}<select className="field" value={status} onChange={e => filter({ status: e.target.value, page: '1' })}><option value="">{t('All statuses')}</option>{statuses.map(value => <option key={value} value={value}>{t(titleCase(value))}</option>)}</select></label><button className="text-link" onClick={() => navigate('/visits')}>{t('Clear filters')}</button></div><div className="panel-heading"><h2>{t('Visit schedule')} <span className="count-pill">{data?.total ?? '–'}</span></h2><span className="muted text-sm">{t('Times shown in Eastern')}</span></div>{loading ? <Loading /> : error ? <ErrorNotice text={error} retry={() => setRevision(value => value + 1)} /> : data?.items.length ? <VisitTable items={data.items} /> : <p className="empty-state">{t('No visits match these filters.')}</p>}<div className="pagination"><span>{t('Page {page} of {pages}', { page, pages })}</span><div><button disabled={loading || page <= 1} className="icon-button" aria-label={t('Previous page')} onClick={() => filter({ page: String(page - 1) })}><ChevronLeft size={18} /></button><button disabled={loading || page >= pages} className="icon-button" aria-label={t('Next page')} onClick={() => filter({ page: String(page + 1) })}><ChevronRight size={18} /></button></div></div></section></main>
}
