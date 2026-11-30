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

export type PatientInput = Omit<Patient, 'id' | 'assigned_volunteer_id'> & { assigned_volunteer_id?: number | null }
export type Volunteer = User
export type VolunteerInput = Pick<User, 'username' | 'first_name' | 'last_name'> & { password: string }
export type VisitInput = Pick<Visit, 'scheduled_at' | 'reason'> & { status?: Visit['status'] }

export interface RecordPage {
  total: number
  page: number
  items: Patient[]
}

export interface PatientDetail {
  patient: Patient
  visits: Visit[]
}

export interface ExportResult {
  id: string
  patient_count: number
  visit_count: number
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
    const body = await response.json().catch(() => null) as { detail?: string | { loc?: (string | number)[]; msg?: string }[] } | null
    const detail = typeof body?.detail === 'string' ? body.detail
      : Array.isArray(body?.detail) ? body.detail.map(issue => `${issue.loc?.slice(1).join(' ') || 'Patient'}: ${issue.msg || 'Invalid value'}`).join('. ')
      : `Request failed (${response.status})`
    throw new ApiError(detail, response.status)
  }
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
  createPatient: (payload: PatientInput) => request<Patient>('/api/records', { method: 'POST', body: JSON.stringify(payload) }),
  updatePatient: (id: number, payload: Partial<PatientInput>) => request<Patient>(`/api/records/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  volunteers: (includeInactive = false, signal?: AbortSignal) => request<{ items: Volunteer[] }>(`/api/volunteers?include_inactive=${includeInactive}`, { signal: signal ?? null }),
  createVolunteer: (payload: VolunteerInput) => request<Volunteer>('/api/volunteers', { method: 'POST', body: JSON.stringify(payload) }),
  deactivateVolunteer: (id: number) => request<Volunteer>(`/api/volunteers/${id}/deactivate`, { method: 'POST' }),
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
