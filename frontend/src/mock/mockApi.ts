// PREVIEW-ONLY MOCK. Synthetic data, in-memory only, never persisted to browser storage.
// Enabled only when VITE_CLINIC_MOCK=true. It mirrors the backend's role checks so the
// redesigned UI can be reviewed without the FastAPI service; it is NOT a security boundary.
import { ApiError, type AccessLogPage, type ClinicApi, type ExportResult, type Patient, type PatientProfile, type Contact, type ContactInput, type MedicationCollection, type MedicationInputCollection, type WorkspaceVisit, type User, type Visit } from '../api'

import seed from '../../../data/seed.json'

const DEMO_PASSWORD = 'password' // public synthetic-demo password, as shown on the sign-in screen
const USERS: (User & { role: User['role'] })[] = [
  { id: 1, username: 'andy', first_name: 'Andy', last_name: 'Sotomayor', role: 'manager', is_active: true },
  { id: 2, username: 'elodie', first_name: 'Elodie', last_name: 'Coleman', role: 'volunteer', is_active: true },
  { id: 3, username: 'jacob', first_name: 'Jacob', last_name: 'Schnellinger', role: 'volunteer', is_active: true },
  { id: 4, username: 'kwesi', first_name: 'Kwesi', last_name: 'Mcneishie', role: 'volunteer', is_active: true },
]
// Preview only: credentials remain in this tab's memory, never in browser storage or responses.
const passwords = new Map(USERS.map(user => [user.id, DEMO_PASSWORD]))
// Use the reviewed, credential-free synthetic fixture instead of a second random population.
const fixture = {
  patients: seed.patients.map(p => ({ ...p, medication_collection_status: 'not_collected', medications_reported_on: null, medications_updated_at: null, medications_updated_by_user_id: null })) as PatientProfile[],
  visits: structuredClone(seed.visits) as Visit[],
}
const contacts: Contact[] = []
const medicationReports = new Map<number, MedicationCollection>()
// In-memory state for this browser tab only (mirrors backend memory: lost on reload).
let session: { token: string; user: User } | null = null
const exports = new Map<string, { token: string; snapshot: unknown }>()
const logs: AccessLogPage['items'] = []

function wait<T>(value: () => T, signal?: AbortSignal | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { resolve(value()) } catch (error) { reject(error) }
    }, 250)
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) })
  })
}

type LogMetadata = { attempted_username?: string; patient_id?: number; target_user_id?: number; target_username?: string }

function log(event_type: string, action: string, status_code: number, extra: LogMetadata = {}) {
  const user = session?.user
  logs.unshift({
    id: logs.length + 1,
    occurred_at: new Date().toISOString(),
    user_id: user?.id ?? null,
    first_name: user?.first_name ?? null,
    last_name: user?.last_name ?? null,
    action,
    status_code,
    event_type,
    attempted_username: extra.attempted_username ?? null,
    patient_id: extra.patient_id ?? null,
    target_user_id: extra.target_user_id ?? null,
    target_username: extra.target_username ?? null,
  })
}

function fail(event_type: string, action: string, status: number, detail: string, extra?: LogMetadata): never {
  log(event_type, action, status, extra)
  throw new ApiError(detail, status)
}

function requireUser(event_type: string, action: string, extra?: LogMetadata): User {
  if (!session || !USERS.some(user => user.id === session?.user.id && user.is_active)) {
    session = null
    fail(event_type, action, 401, 'Sign in required', extra)
  }
  return session.user
}

function visible(user: User): Patient[] {
  return user.role === 'manager' ? fixture.patients : fixture.patients.filter((p) => p.assigned_volunteer_id === user.id)
}

function patientAccess(id: number, event: string, action: string) {
  const metadata = { patient_id: id }
  const user = requireUser(event, action, metadata)
  const patient = fixture.patients.find(row => row.id === id)
  if (!patient) fail(event, action, 404, 'Patient not found', metadata)
  if (user.role !== 'manager' && patient.assigned_volunteer_id !== user.id) fail(event, action, 403, 'Patient not assigned to user', metadata)
  return { patient, user }
}
function visitRows(user: User, query: URLSearchParams): WorkspaceVisit[] {
  const start = query.get('start_date'), end = query.get('end_date'), status = query.get('status')
  if (start && end && start > end) throw new ApiError('Start date must not follow end date', 422)
  const patients = visible(user)
  return fixture.visits.flatMap(visit => {
    const patient = patients.find(row => row.id === visit.patient_id)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(visit.scheduled_at))
    return !patient || (start && day < start) || (end && day > end) || (status && visit.status !== status) ? [] : [{ ...visit, patient_first_name: patient.first_name, patient_last_name: patient.last_name, assigned_volunteer_id: patient.assigned_volunteer_id }]
  }).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || a.id - b.id)
}
function storeContact(id: number, values: ContactInput, old?: Contact): Contact {
  const { user } = patientAccess(id, 'contact', old ? 'update_contact' : 'create_contact')
  const stamp = new Date().toISOString()
  return { ...values, id: old?.id ?? Math.max(0, ...contacts.map(row => row.id)) + 1, patient_id: id, created_at: old?.created_at ?? stamp, updated_at: stamp, created_by_user_id: old?.created_by_user_id ?? user.id, updated_by_user_id: user.id }
}
function storeMedications(id: number, payload: MedicationInputCollection): MedicationCollection {
  const { user, patient } = patientAccess(id, 'medication', 'save_medications')
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  if (payload.collection_status === 'not_collected' ? payload.items.length || payload.reported_on : !payload.reported_on || payload.reported_on > day || (!!payload.items.length !== (payload.collection_status === 'medications_reported'))) throw new ApiError('Reported medication state must match the list contents', 422)
  if (payload.items.length > 100 || payload.items.some(row => !row.medication_name.trim())) throw new ApiError('Invalid medication list', 422)
  const stamp = new Date().toISOString()
  const value: MedicationCollection = { ...structuredClone(payload), updated_at: stamp, updated_by_user_id: user.id, items: payload.items.map((item, index) => ({ ...item, id: index + 1, patient_id: id, recorded_at: stamp, recorded_by_user_id: user.id })) }
  medicationReports.set(id, value)
  Object.assign(patient, { medication_collection_status: value.collection_status, medications_reported_on: value.reported_on, medications_updated_at: stamp, medications_updated_by_user_id: user.id })
  log('medication', 'save_medications', 200, { patient_id: id })
  return structuredClone(value)
}

export const mockApi: ClinicApi = {
  contacts: id => wait(() => { patientAccess(id, 'contact', 'list_contacts'); log('contact', 'list_contacts', 200, { patient_id: id }); return { items: structuredClone(contacts.filter(row => row.patient_id === id)) } }),
  createContact: (id, payload) => wait(() => { const row = storeContact(id, payload); contacts.push(row); log('contact', 'create_contact', 201, { patient_id: id }); return structuredClone(row) }),
  updateContact: (id, contactId, payload) => wait(() => {
    patientAccess(id, 'contact', 'update_contact')
    const index = contacts.findIndex(row => row.id === contactId && row.patient_id === id)
    if (index < 0) fail('contact', 'update_contact', 404, 'Contact not found for patient', { patient_id: id })
    contacts[index] = storeContact(id, payload, contacts[index]); log('contact', 'update_contact', 200, { patient_id: id }); return structuredClone(contacts[index]!)
  }),
  deleteContact: (id, contactId) => wait(() => {
    patientAccess(id, 'contact', 'delete_contact')
    const index = contacts.findIndex(row => row.id === contactId && row.patient_id === id)
    if (index < 0) fail('contact', 'delete_contact', 404, 'Contact not found for patient', { patient_id: id })
    contacts.splice(index, 1); log('contact', 'delete_contact', 204, { patient_id: id })
  }),
  medications: id => wait(() => { patientAccess(id, 'medication', 'view_medications'); log('medication', 'view_medications', 200, { patient_id: id }); return structuredClone(medicationReports.get(id) ?? { collection_status: 'not_collected', reported_on: null, items: [], updated_at: null, updated_by_user_id: null }) }),
  saveMedications: (id, payload) => wait(() => storeMedications(id, payload)),
  visits: query => wait(() => { const user = requireUser('visit', 'list_visits'); const rows = visitRows(user, query); const page = Number(query.get('page') ?? 1); log('visit', 'list_visits', 200); return { total: rows.length, page, items: structuredClone(rows.slice((page - 1) * 20, page * 20)) } }),
  overview: date => wait(() => {
    const user = requireUser('overview', 'view_overview')
    const rows = visitRows(user, new URLSearchParams({ start_date: date, end_date: date }))
    log('overview', 'view_overview', 200)
    return { date, timezone: 'America/New_York', patient_count: visible(user).length, visit_count: rows.length, status_counts: { scheduled: rows.filter(row => row.status === 'scheduled').length, arrived: rows.filter(row => row.status === 'arrived').length, missed: rows.filter(row => row.status === 'missed').length, cancelled: rows.filter(row => row.status === 'cancelled').length }, items: structuredClone(rows.slice(0, 5)) }
  }),
  login: (username, password) => wait(() => {
    const user = USERS.find((u) => u.username === username.trim().toLowerCase())
    if (!user || !user.is_active || password !== passwords.get(user.id)) {
      log('authentication', 'login', 401, { attempted_username: username.slice(0, 64) })
      throw new ApiError('Invalid username or password', 401)
    }
    session = { token: crypto.randomUUID(), user }
    log('authentication', 'login', 200)
    return user
  }),
  logout: () => wait(() => {
    log('authentication', 'logout', 200)
    if (session) for (const [id, item] of exports) if (item.token === session.token) exports.delete(id)
    session = null
    return { signed_out: true }
  }),
  me: () => wait(() => {
    return requireUser('authentication', 'me')
  }),
  records: (page, pageSize = 20, signal, assignment = 'all', search = '') => wait(() => {
    const user = requireUser('patient', 'list')
    if (user.role !== 'manager' && assignment !== 'all') fail('patient', 'list', 403, 'Only managers can filter patient assignments')
    const rows = visible(user).filter(patient => assignment === 'all' || (assignment === 'unassigned'
      ? patient.assigned_volunteer_id === null : patient.assigned_volunteer_id === Number(assignment)))
      .filter(patient => search.toLowerCase().split(/\s+/).filter(Boolean).every(term => `${patient.first_name} ${patient.last_name}`.toLowerCase().includes(term)))
    log('patient', 'list', 200)
    return { total: rows.length, page, items: rows.slice((page - 1) * pageSize, page * pageSize) }
  }, signal),
  record: (id) => wait(() => {
    const user = requireUser('patient', 'view', { patient_id: id })
    const patient = fixture.patients.find((p) => p.id === id)
    if (!patient) fail('patient', 'view', 404, 'Patient not found', { patient_id: id })
    if (user.role !== 'manager' && patient.assigned_volunteer_id !== user.id) fail('patient', 'view', 403, 'Patient not assigned to user', { patient_id: id })
    log('patient', 'view', 200, { patient_id: id })
    return { patient, visits: fixture.visits.filter((v) => v.patient_id === id).sort((a, b) => Date.parse(a.scheduled_at) - Date.parse(b.scheduled_at) || a.id - b.id) }
  }),
  volunteers: (includeInactive = false, signal) => wait(() => {
    if (!session) throw new ApiError('Sign in required', 401)
    if (session.user.role !== 'manager') throw new ApiError('Manager role required', 403)
    return { items: USERS.filter(user => user.role === 'volunteer' && (includeInactive || user.is_active)).map(user => ({ ...user })) }
  }, signal),
  createVolunteer: payload => wait(() => {
    const username = payload.username.trim().toLowerCase()
    const metadata = { target_username: username }
    const manager = requireUser('volunteer_account', 'create_volunteer', metadata)
    if (manager.role !== 'manager') fail('volunteer_account', 'create_volunteer', 403, 'Manager role required', metadata)
    const existing = USERS.find(user => user.username === username)
    if (existing) fail('volunteer_account', 'create_volunteer', 409, 'Username already exists', { ...metadata, target_user_id: existing.id })
    const user: User = { id: Math.max(...USERS.map(user => user.id)) + 1, username, first_name: payload.first_name.trim(), last_name: payload.last_name.trim(), role: 'volunteer', is_active: true }
    USERS.push(user)
    passwords.set(user.id, payload.password)
    log('volunteer_account', 'create_volunteer', 201, { ...metadata, target_user_id: user.id })
    return { ...user }
  }),
  deactivateVolunteer: id => wait(() => {
    const metadata: LogMetadata = { target_user_id: id }
    const manager = requireUser('volunteer_account', 'deactivate_volunteer', metadata)
    if (manager.role !== 'manager') fail('volunteer_account', 'deactivate_volunteer', 403, 'Manager role required', metadata)
    const user = USERS.find(user => user.id === id)
    if (!user) fail('volunteer_account', 'deactivate_volunteer', 404, 'Volunteer not found', metadata)
    metadata.target_username = user.username
    if (user.role !== 'volunteer') fail('volunteer_account', 'deactivate_volunteer', 400, 'Only volunteer accounts can be deactivated', metadata)
    user.is_active = false
    log('volunteer_account', 'deactivate_volunteer', 200, metadata)
    return { ...user }
  }),
  reactivateVolunteer: id => wait(() => {
    const metadata: LogMetadata = { target_user_id: id }
    const manager = requireUser('volunteer_account', 'reactivate_volunteer', metadata)
    if (manager.role !== 'manager') fail('volunteer_account', 'reactivate_volunteer', 403, 'Manager role required', metadata)
    const user = USERS.find(user => user.id === id)
    if (!user) fail('volunteer_account', 'reactivate_volunteer', 404, 'Volunteer not found', metadata)
    metadata.target_username = user.username
    if (user.role !== 'volunteer') fail('volunteer_account', 'reactivate_volunteer', 400, 'Only volunteer accounts can be reactivated', metadata)
    user.is_active = true
    log('volunteer_account', 'reactivate_volunteer', 200, metadata)
    return { ...user }
  }),
  createPatient: (payload) => wait(() => {
    const user = requireUser('patient', 'create')
    if (user.role !== 'manager' && 'assigned_volunteer_id' in payload) fail('patient', 'create', 403, 'Only managers can set volunteer assignments')
    const assignment = user.role === 'manager' ? payload.assigned_volunteer_id ?? null : user.id
    if (assignment !== null && !USERS.some(u => u.id === assignment && u.role === 'volunteer' && u.is_active)) fail('patient', 'create', 422, 'Assigned user must be an active volunteer')
    const patient: PatientProfile = { medication_collection_status: 'not_collected', medications_reported_on: null, medications_updated_at: null, medications_updated_by_user_id: null, ...payload, first_name: payload.first_name.trim(), last_name: payload.last_name.trim(), id: Math.max(0, ...fixture.patients.map(p => p.id)) + 1, assigned_volunteer_id: assignment }
    fixture.patients.push(patient)
    log('patient', 'create', 201, { patient_id: patient.id })
    return patient
  }),
  updatePatient: (id, payload) => wait(() => {
    const user = requireUser('patient', 'update', { patient_id: id })
    if (user.role !== 'manager' && 'assigned_volunteer_id' in payload) fail('patient', 'update', 403, 'Only managers can set volunteer assignments', { patient_id: id })
    const index = fixture.patients.findIndex(p => p.id === id)
    const patient = fixture.patients[index]
    if (!patient) fail('patient', 'update', 404, 'Patient not found', { patient_id: id })
    if (user.role !== 'manager' && patient.assigned_volunteer_id !== user.id) fail('patient', 'update', 403, 'Patient not assigned to user', { patient_id: id })
    if (payload.assigned_volunteer_id != null && payload.assigned_volunteer_id !== patient.assigned_volunteer_id && !USERS.some(u => u.id === payload.assigned_volunteer_id && u.role === 'volunteer' && u.is_active)) fail('patient', 'update', 422, 'Assigned user must be an active volunteer', { patient_id: id })
    const updated = { ...patient, ...payload }
    fixture.patients[index] = updated
    log('patient', 'update', 200, { patient_id: id })
    return updated
  }),
  createVisit: (patientId, payload) => wait(() => {
    const user = requireUser('patient', 'create_visit', { patient_id: patientId })
    const patient = fixture.patients.find(p => p.id === patientId)
    if (!patient) fail('patient', 'create_visit', 404, 'Patient not found', { patient_id: patientId })
    if (user.role !== 'manager' && patient.assigned_volunteer_id !== user.id) fail('patient', 'create_visit', 403, 'Patient not assigned to user', { patient_id: patientId })
    const visit: Visit = { ...payload, reason: payload.reason.trim(), status: payload.status ?? 'scheduled', id: Math.max(0, ...fixture.visits.map(v => v.id)) + 1, patient_id: patientId, recorded_by_user_id: user.id }
    fixture.visits.push(visit)
    log('patient', 'create_visit', 201, { patient_id: patientId })
    return visit
  }),
  updateVisitStatus: (patientId, visitId, status) => wait(() => {
    const user = requireUser('patient', 'update_visit_status', { patient_id: patientId })
    const patient = fixture.patients.find(p => p.id === patientId)
    if (!patient) fail('patient', 'update_visit_status', 404, 'Patient not found', { patient_id: patientId })
    if (user.role !== 'manager' && patient.assigned_volunteer_id !== user.id) fail('patient', 'update_visit_status', 403, 'Patient not assigned to user', { patient_id: patientId })
    const index = fixture.visits.findIndex(v => v.id === visitId && v.patient_id === patientId)
    const visit = fixture.visits[index]
    if (!visit) fail('patient', 'update_visit_status', 404, 'Visit not found for patient', { patient_id: patientId })
    const updated = { ...visit, status }
    fixture.visits[index] = updated
    log('patient', 'update_visit_status', 200, { patient_id: patientId })
    return updated
  }),
  createExport: () => wait((): ExportResult => {
    const user = requireUser('export', 'create')
    if (user.role !== 'manager') fail('export', 'create', 403, 'Manager role required')
    const id = crypto.randomUUID().replace(/-/g, '')
    exports.set(id, { token: session!.token, snapshot: structuredClone({ patients: fixture.patients, visits: fixture.visits, contacts, medications: [...medicationReports.values()].flatMap(report => report.items) }) })
    log('export', 'create', 201)
    return { id, patient_count: fixture.patients.length, visit_count: fixture.visits.length, contact_count: contacts.length, medication_count: [...medicationReports.values()].reduce((sum, report) => sum + report.items.length, 0), view_url: `/api/exports/${id}` }
  }),
  export: (id) => wait(() => {
    const user = requireUser('export', 'view')
    if (user.role !== 'manager') fail('export', 'view', 403, 'Manager role required')
    const item = exports.get(id)
    if (!item || item.token !== session!.token) fail('export', 'view', 404, 'Export not found')
    log('export', 'view', 200)
    return structuredClone(item.snapshot)
  }),
  accessLogs: (query, signal) => wait((): AccessLogPage => {
    if (!session) throw new ApiError('Sign in required', 401)
    if (session.user.role !== 'manager') throw new ApiError('Manager role required', 403)
    const page = Number(query.get('page') ?? '1') || 1
    const rows = logs.filter(row =>
      (!query.get('event_type') || row.event_type === query.get('event_type')) &&
      (!query.get('action') || row.action === query.get('action')) &&
      (!query.get('user_id') || row.user_id === Number(query.get('user_id'))) &&
      (!query.get('target_user_id') || row.target_user_id === Number(query.get('target_user_id'))) &&
      (query.get('anonymous') !== 'true' || row.user_id === null) &&
      (!query.get('outcome') || (row.status_code >= 200 && row.status_code < 300) === (query.get('outcome') === 'success')))
    if (query.get('order') === 'oldest') rows.reverse()
    return {
      total: rows.length,
      users: USERS.map(({ id, first_name, last_name }) => ({ id, first_name, last_name })),
      items: rows.slice((page - 1) * 20, page * 20),
    }
  }, signal),
}
