import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Pencil, UserRound } from 'lucide-react'
import { api, ApiError, type PatientDetail, type User, type Volunteer } from './api'
import { t } from './i18n'
import { Link, useNavigation } from './navigation'
import { dateLabel, ErrorNotice, errorText, Loading, PageTitle } from './ui'
import PatientForm from './PatientForm'
import Visits from './Visits'
import { RelatedPersons, ReportedMedications } from './ProfileCollections'

const tabs = [['general', 'General information'], ['contacts', 'Related persons'], ['medications', 'Patient-reported medications'], ['visits', 'Visits']] as const
export default function PatientProfilePage({ user, id, editing, onExpired }: { user: User; id: number | null; editing: boolean; onExpired: () => void }) {
  const { path, navigate } = useNavigation()
  const tabValue = new URLSearchParams(path.split('?')[1]).get('tab') ?? 'general'
  const tab = tabs.some(([key]) => key === tabValue) ? tabValue : 'general'
  const [detail, setDetail] = useState<PatientDetail | null>(null)
  const [directory, setDirectory] = useState<Volunteer[]>([])
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [loading, setLoading] = useState(id !== null)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [createRequest, setCreateRequest] = useState(0)
  const loseAccess = useCallback(() => { setDetail(null); setDenied(true); setError('You no longer have access to this patient. Return to the patient directory.') }, [])
  useEffect(() => {
    if (id === null || denied) return
    let active = true
    setLoading(true); setError('')
    api.record(id).then(value => { if (active) { setDetail(value); document.querySelector<HTMLElement>('#workspace h1')?.focus() } }).catch(cause => {
      if (!active) return
      setDetail(null)
      if (cause instanceof ApiError && cause.status === 403) loseAccess()
      else setError(errorText(cause))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [id, revision, denied, loseAccess])
  useEffect(() => {
    if (user.role !== 'manager') return
    let active = true
    api.volunteers(true).then(data => { if (active) setDirectory(data.items) }).catch(() => { /* Patient content remains usable with numeric account labels. */ })
    return () => { active = false }
  }, [user.role])
  useEffect(() => {
    if (id === null) return
    const failure = (event: Event) => { if ((event as CustomEvent<string>).detail.match(new RegExp(`^/api/records/${id}(?:[/?]|$)`))) loseAccess() }
    let active = true
    const focus = () => { api.record(id).then(value => { if (active) setDetail(value) }).catch(cause => { if (!active) return; if (cause instanceof ApiError && cause.status === 403) loseAccess(); else if (cause instanceof ApiError && cause.status === 401) onExpired() }) }
    window.addEventListener('clinic-access-denied', failure)
    window.addEventListener('focus', focus)
    return () => { active = false; window.removeEventListener('clinic-access-denied', failure); window.removeEventListener('focus', focus) }
  }, [id, loseAccess, onExpired])
  const accountName = (accountId: number | null) => {
    if (accountId === null) return t('Unassigned')
    const person = accountId === user.id ? user : directory.find(row => row.id === accountId)
    return person ? `${person.first_name} ${person.last_name}` : t('User #{id}', { id: accountId })
  }
  if (denied) return <main className="page"><ErrorNotice text={error} /><Link to="/patients" className="secondary-button">{t('Back to patients')}</Link></main>
  if (loading) return <main className="page"><Loading /></main>
  if (error) return <main className="page"><ErrorNotice text={error} retry={() => setRevision(value => value + 1)} /><Link to="/patients">{t('Back to patients')}</Link></main>
  if (id === null || editing) return <main className="page"><Link to={id ? `/patients/${id}` : '/patients'} className="breadcrumb"><ArrowLeft size={16} />{t(id ? 'Back to profile' : 'Back to patients')}</Link><PageTitle title={id ? 'Edit patient' : 'New patient'} subtitle="Register contact details first. Related persons and reported medications can be added afterward." /><div className="panel form-panel"><PatientForm patient={detail?.patient ?? null} user={user} onExpired={onExpired} onBusy={setBusy} onCancel={() => navigate(id ? `/patients/${id}` : '/patients')} onSaved={saved => navigate(`/patients/${saved.id}`, true)} /></div></main>
  if (!detail) return null
  const patient = detail.patient
  const address = [patient.address_line_1, patient.address_line_2, [patient.city, patient.state, patient.postal_code].filter(Boolean).join(', ')].filter(Boolean).join('\n')
  return <main className="page"><Link to="/patients" className="breadcrumb"><ArrowLeft size={16} />{t('Back to patients')}</Link><section className="profile-header panel"><span className="profile-avatar"><UserRound size={35} aria-hidden="true" /></span><div className="grow"><p className="eyebrow">{t('Patient')} #{String(id).padStart(4, '0')}</p><h1 tabIndex={-1}>{patient.first_name} {patient.last_name}</h1><p className="muted">{dateLabel(patient.birth_date)} · {t('Assigned volunteer')}: {accountName(patient.assigned_volunteer_id)}</p></div><Link to={`/patients/${id}/edit`} className="secondary-button"><Pencil size={16} />{t('Edit patient')}</Link><button className="primary-button" disabled={busy} onClick={() => { if (navigate(`/patients/${id}?tab=visits`)) setCreateRequest(value => value + 1) }}>{t('Add visit')}</button></section>
    <nav className="profile-tabs" aria-label={t('Patient sections')}>{tabs.map(([key, label]) => <Link key={key} to={`/patients/${id}?tab=${key}`} className={tab === key ? 'active' : ''} aria-current={tab === key ? 'page' : undefined}>{t(label)}</Link>)}</nav>
    <section className="panel profile-content" key={`${id}-${tab}`}>
      {tab === 'general' && <><div className="panel-heading"><h2>{t('General information')}</h2><span className="scope-badge">{t('Synthetic demonstration data')}</span></div><dl className="details-grid">{[['First name', patient.first_name], ['Last name', patient.last_name], ['Date of birth', dateLabel(patient.birth_date)], ['Assigned volunteer', accountName(patient.assigned_volunteer_id)], ['Phone number', patient.phone_number], ['Email address (optional)', patient.email], ['US address', address]].map(([label, value]) => <div key={label}><dt>{t(label!)}</dt><dd>{value || t('Not provided')}</dd></div>)}</dl>{(!patient.phone_number || !patient.address_line_1 || !patient.city || !patient.state || !patient.postal_code) && <p className="warning-notice">{t('Contact details are incomplete. Complete the required fields when editing this patient.')}</p>}</>}
      {tab === 'contacts' && <RelatedPersons patientId={id} onAccessLost={loseAccess} />}
      {tab === 'medications' && <ReportedMedications patientId={id} accountName={accountName} onAccessLost={loseAccess} />}
      {tab === 'visits' && <Visits onCreateHandled={() => setCreateRequest(0)} createRequest={createRequest} patient={patient} visits={detail.visits} user={user} onSaved={() => setRevision(value => value + 1)} onExpired={onExpired} onAccessLost={loseAccess} onBusy={setBusy} busy={busy} accountName={accountName} />}
    </section></main>
}
