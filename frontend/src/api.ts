import { mockApi } from './mock/mockApi'

export type Role = 'manager' | 'volunteer'

export interface User {
  id: number
  username: string
  first_name: string
  last_name: string
  role: Role
  is_active: boolean
}

export interface Patient {
  id: number
  first_name: string
  last_name: string
  birth_date: string
  assigned_volunteer_id: number | null
}

export interface Visit {
  id: number
  patient_id: number
  recorded_by_user_id: number
  scheduled_at: string
  status: 'scheduled' | 'arrived' | 'missed' | 'cancelled'
  reason: string
}

export type CollectionStatus = 'not_collected' | 'none_reported' | 'medications_reported'
export interface PatientProfile extends Patient {
  phone_number: string | null
  email: string | null
  address_line_1: string | null
  address_line_2: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  medication_collection_status: CollectionStatus
  medications_reported_on: string | null
  medications_updated_at: string | null
  medications_updated_by_user_id: number | null
}
export type PatientInput = Pick<Patient, 'first_name' | 'last_name' | 'birth_date'> & {
  phone_number: string; email: string | null; address_line_1: string; address_line_2: string | null
  city: string; state: string; postal_code: string; assigned_volunteer_id?: number | null
}
export interface ContactInput {
  first_name: string; last_name: string; relationship: string; phone_number: string
  email: string | null; is_emergency_contact: boolean
}
export interface Contact extends ContactInput {
  id: number; patient_id: number; created_at: string; updated_at: string
  created_by_user_id: number; updated_by_user_id: number
}
export interface MedicationInput { medication_name: string; reported_dose: string | null; reported_frequency: string | null }
export interface Medication extends MedicationInput { id: number; patient_id: number; recorded_at: string; recorded_by_user_id: number }
export interface MedicationInputCollection { collection_status: CollectionStatus; reported_on: string | null; items: MedicationInput[] }
export interface MedicationCollection extends Omit<MedicationInputCollection, 'items'> {
  items: Medication[]; updated_at: string | null; updated_by_user_id: number | null
}
export interface WorkspaceVisit extends Visit { patient_first_name: string; patient_last_name: string; assigned_volunteer_id: number | null }
export interface VisitPage { total: number; page: number; items: WorkspaceVisit[] }
export interface Overview { date: string; timezone: string; patient_count: number; visit_count: number; status_counts: Record<Visit['status'], number>; items: WorkspaceVisit[] }
export type Volunteer = User
export type VolunteerInput = Pick<User, 'username' | 'first_name' | 'last_name'> & { password: string }
export type VisitInput = Pick<Visit, 'scheduled_at' | 'reason'> & { status?: Visit['status'] }

export interface RecordPage {
  total: number
  page: number
  items: Patient[]
}

export interface PatientDetail {
  patient: PatientProfile
  visits: Visit[]
}

export interface ExportResult {
  id: string
  patient_count: number
  visit_count: number
  contact_count: number
  medication_count: number
  view_url: string
}

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export interface AccessLogPage {
  total: number
  users: Pick<User, 'id' | 'first_name' | 'last_name'>[]
  items: { id: number; occurred_at: string; user_id: number | null; first_name: string | null; last_name: string | null; action: string; status_code: number; event_type: string; attempted_username: string | null; patient_id: number | null; target_user_id: number | null; target_username: string | null }[]
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    })
  } catch {
    throw new ApiError('Cannot reach the clinic service. Check that the backend is running.', 0)
  }

  if (!response.ok) {
    if (response.status === 401 && path !== '/api/login') window.dispatchEvent(new Event('clinic-session-expired'))
    if (response.status === 403) window.dispatchEvent(new CustomEvent('clinic-access-denied', { detail: path }))
    const body = await response.json().catch(() => null) as { detail?: string | { loc?: (string | number)[]; msg?: string }[] } | null
    const detail = typeof body?.detail === 'string' ? body.detail
      : Array.isArray(body?.detail) ? body.detail.map(issue => `${issue.loc?.slice(1).join(' ') || 'Patient'}: ${issue.msg || 'Invalid value'}`).join('. ')
      : `Request failed (${response.status})`
    throw new ApiError(detail, response.status)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

const httpApi = {
  login: (username: string, password: string) =>
    request<User>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request<{ signed_out: boolean }>('/api/logout', { method: 'POST' }),
  me: () => request<User>('/api/me'),
  records: (page: number, pageSize = 20, signal?: AbortSignal, assignment = 'all', search = '') => {
    const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
    if (assignment === 'unassigned') query.set('unassigned', 'true')
    else if (assignment !== 'all') query.set('assigned_volunteer_id', assignment)
    if (search.trim()) query.set('search', search.trim())
    return request<RecordPage>(`/api/records?${query}`, { signal: signal ?? null })
  },
  record: (id: number) => request<PatientDetail>(`/api/records/${id}`),
  createPatient: (payload: PatientInput) => request<PatientProfile>('/api/records', { method: 'POST', body: JSON.stringify(payload) }),
  updatePatient: (id: number, payload: Partial<PatientInput>) => request<PatientProfile>(`/api/records/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  contacts: (id: number) => request<{ items: Contact[] }>(`/api/records/${id}/contacts`),
  createContact: (id: number, payload: ContactInput) => request<Contact>(`/api/records/${id}/contacts`, { method: 'POST', body: JSON.stringify(payload) }),
  updateContact: (id: number, contactId: number, payload: ContactInput) => request<Contact>(`/api/records/${id}/contacts/${contactId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteContact: (id: number, contactId: number) => request<void>(`/api/records/${id}/contacts/${contactId}`, { method: 'DELETE' }),
  medications: (id: number) => request<MedicationCollection>(`/api/records/${id}/medications`),
  saveMedications: (id: number, payload: MedicationInputCollection) => request<MedicationCollection>(`/api/records/${id}/medications`, { method: 'PUT', body: JSON.stringify(payload) }),
  overview: (date: string) => request<Overview>(`/api/overview?date=${date}`),
  visits: (query: URLSearchParams) => request<VisitPage>(`/api/visits?${query}`),
  volunteers: (includeInactive = false, signal?: AbortSignal) => request<{ items: Volunteer[] }>(`/api/volunteers?include_inactive=${includeInactive}`, { signal: signal ?? null }),
  createVolunteer: (payload: VolunteerInput) => request<Volunteer>('/api/volunteers', { method: 'POST', body: JSON.stringify(payload) }),
  deactivateVolunteer: (id: number) => request<Volunteer>(`/api/volunteers/${id}/deactivate`, { method: 'POST' }),
  reactivateVolunteer: (id: number) => request<Volunteer>(`/api/volunteers/${id}/reactivate`, { method: 'POST' }),
  createVisit: (patientId: number, payload: VisitInput) => request<Visit>(`/api/records/${patientId}/visits`, { method: 'POST', body: JSON.stringify(payload) }),
  updateVisitStatus: (patientId: number, visitId: number, status: Visit['status']) => request<Visit>(`/api/records/${patientId}/visits/${visitId}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  createExport: () => request<ExportResult>('/api/exports', { method: 'POST' }),
  export: (id: string) => request<unknown>(`/api/exports/${encodeURIComponent(id)}`),
  accessLogs: (query: URLSearchParams, signal?: AbortSignal) =>
    request<AccessLogPage>(`/api/access-logs?${query}`, { signal: signal ?? null }),
}

export type ClinicApi = typeof httpApi

// Preview-only synthetic adapter. Disabled unless VITE_CLINIC_MOCK=true is set at build time.
export const MOCK_ENABLED = import.meta.env['VITE_CLINIC_MOCK'] === 'true'

export const api: ClinicApi = MOCK_ENABLED ? mockApi : httpApi
