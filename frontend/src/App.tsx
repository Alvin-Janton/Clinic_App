import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, CalendarDays, ClipboardList, HeartPulse, LayoutDashboard, LogOut, Menu, UsersRound, X } from 'lucide-react'
import { api, ApiError, MOCK_ENABLED, type User } from './api'
import { LanguageToggle, t, useLanguage } from './i18n'
import { Link, NavigationProvider, useNavigation } from './navigation'
import LoginScreen, { ClinicBrand } from './Auth'
import AccessLogs from './AccessLogs'
import Volunteers from './Volunteers'
import Patients from './Patients'
import PatientProfilePage from './PatientProfile'
import { OverviewPage, VisitsWorkspace } from './Workspaces'
import { ErrorNotice, errorText, Loading, PageTitle } from './ui'

const CHANNEL = 'clinic-session'
function ExportViewer({ id }: { id: string }) {
  const [content, setContent] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    api.export(id).then(value => { if (active) setContent(JSON.stringify(value, null, 2)) }).catch(cause => { if (active) setContent(JSON.stringify({ detail: errorText(cause) })) })
    const reload = () => location.reload()
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null
    if (channel) channel.onmessage = event => { if (event.data === 'signed-out') reload() }
    const storage = (event: StorageEvent) => { if (event.key === 'clinic-signed-out') reload() }
    window.addEventListener('storage', storage)
    return () => { active = false; channel?.close(); window.removeEventListener('storage', storage) }
  }, [id])
  return <main className="export-view"><pre>{content ?? t('Loading export...')}</pre></main>
}

function Shell({ user, onExpired }: { user: User; onExpired: () => void }) {
  const { path, navigate, confirmLeave } = useNavigation()
  const [drawer, setDrawer] = useState(false)
  const [mobile, setMobile] = useState(() => matchMedia('(max-width: 900px)').matches)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [directoryRevision, setDirectoryRevision] = useState(0)
  const menuButton = useRef<HTMLButtonElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const pathname = path.split('?')[0]!
  const isManager = user.role === 'manager'
  const profile = /^\/patients\/(\d+)(\/edit)?$/.exec(pathname)
  const nav = [
    { url: '/overview', label: 'Overview', Icon: LayoutDashboard }, { url: '/patients', label: 'Patients', Icon: UsersRound }, { url: '/visits', label: 'Visits', Icon: CalendarDays },
    ...(isManager ? [{ url: '/volunteers', label: 'Volunteers', Icon: HeartPulse }, { url: '/access-logs', label: 'Access logs', Icon: Activity }] : []),
  ]
  useEffect(() => {
    const query = matchMedia('(max-width: 900px)')
    const update = () => { setMobile(query.matches); if (!query.matches) setDrawer(false) }
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    setDrawer(false)
    document.querySelector<HTMLElement>('#workspace h1')?.focus()
    window.scrollTo(0, 0)
  }, [path])
  useEffect(() => {
    if (!drawer) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    navRef.current?.querySelector<HTMLElement>('a')?.focus()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setDrawer(false); menuButton.current?.focus() }
      if (event.key === 'Tab') {
        const elements = navRef.current?.querySelectorAll<HTMLElement>('a, button')
        const first = elements?.[0], last = elements?.[elements.length - 1]
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }
    window.addEventListener('keydown', key)
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', key); menuButton.current?.focus() }
  }, [drawer])
  useEffect(() => { if (pathname === '/') navigate('/overview', true) }, [pathname, navigate])
  async function signOut() {
    if (busy || !confirmLeave()) return
    setBusy(true); setError('')
    try {
      await api.logout()
      if ('BroadcastChannel' in window) { const channel = new BroadcastChannel(CHANNEL); channel.postMessage('signed-out'); channel.close() }
      try { localStorage.setItem('clinic-signed-out', String(Date.now())) } catch { /* BroadcastChannel remains available. */ }
      navigate('/overview', true); onExpired()
    } catch (cause) { setError(errorText(cause)) } finally { setBusy(false) }
  }
  const title = profile ? profile[2] ? 'Edit patient' : 'Patient profile' : pathname === '/patients/new' ? 'New patient' : nav.find(item => item.url === pathname)?.label ?? 'Page not found'
  const language = useLanguage()
  useEffect(() => { document.title = `${t(title)} | Homestead Community Health Clinic` }, [title, language])
  let page
  if (pathname === '/' || pathname === '/overview') page = <OverviewPage />
  else if (pathname === '/patients') page = <Patients user={user} directoryRevision={directoryRevision} />
  else if (pathname === '/patients/new' || profile) page = <PatientProfilePage key={pathname} user={user} id={profile ? Number(profile[1]) : null} editing={!!profile?.[2]} onExpired={onExpired} />
  else if (pathname === '/visits') page = <VisitsWorkspace />
  else if (pathname === '/volunteers' && isManager) page = <Volunteers onExpired={onExpired} onBusy={setBusy} onChanged={() => setDirectoryRevision(value => value + 1)} />
  else if (pathname === '/access-logs' && isManager) page = <AccessLogs onExpired={onExpired} />
  else page = <div className="page"><PageTitle title={pathname === '/volunteers' || pathname === '/access-logs' ? 'Manager access required.' : 'Page not found'} /><Link to="/overview" className="primary-button">{t('Back to overview')}</Link></div>
  return <div className="app-shell">
    <a className="skip-link" href="#workspace">{t('Skip to content')}</a>
    {drawer && <div className="drawer-backdrop" onClick={() => { setDrawer(false); menuButton.current?.focus() }} />}
    <aside ref={navRef} inert={mobile && !drawer} className={`sidebar ${drawer ? 'is-open' : ''}`} aria-label={t('Main navigation')} role={drawer ? 'dialog' : undefined} aria-modal={drawer ? true : undefined}>
      <div className="sidebar-brand"><ClinicBrand /><button className="drawer-close icon-button" aria-label={t('Close navigation')} onClick={() => { setDrawer(false); menuButton.current?.focus() }}><X size={20} /></button></div>
      <p className="sidebar-caption">{t('Clinic workspace')}</p><nav>{nav.map(({ url, label, Icon }) => <Link key={url} to={url} className={`nav-link ${pathname.startsWith(url) ? 'selected' : ''}`} aria-current={pathname.startsWith(url) ? 'page' : undefined}><Icon size={20} aria-hidden="true" />{t(label)}</Link>)}</nav>
      <div className="sidebar-note"><span className="miami-sun" aria-hidden="true" /><strong>{t('Care starts with connection.')}</strong><small>{t('Synthetic demonstration data')}</small></div>
    </aside>
    <div className="workspace-shell" inert={mobile && drawer}><header className="topbar"><div className="flex items-center gap-3"><button ref={menuButton} className="mobile-menu icon-button" aria-label={t('Open navigation')} aria-expanded={drawer} onClick={() => setDrawer(true)}><Menu size={22} /></button><span className="topbar-title"><ClipboardList size={16} aria-hidden="true" />{t('Community clinic')}</span></div><div className="topbar-account"><LanguageToggle /><div className="account-name"><strong>{user.first_name} {user.last_name}</strong><span>{t(isManager ? 'Manager' : 'Volunteer')}</span></div><span className="avatar">{user.first_name[0]}{user.last_name[0]}</span><button disabled={busy} className="icon-button" onClick={signOut} aria-label={t('Sign out')} title={t('Sign out')}><LogOut size={20} /></button></div></header>
      {error && <ErrorNotice text={error} />}<div id="workspace" tabIndex={-1} key={user.id}>{page}</div><footer className="workspace-footer">Homestead Community Health Clinic · {t('Showcase prototype · Synthetic data only')}</footer>
    </div></div>
}

function Clinic() {
  const [user, setUser] = useState<User | null>(null)
  const [checking, setChecking] = useState(true)
  const [error, setError] = useState('')
  const expire = useCallback(() => setUser(null), [])
  useEffect(() => {
    let active = true
    api.me().then(value => { if (active) setUser(value) }).catch(cause => { if (active && !(cause instanceof ApiError && cause.status === 401)) setError(errorText(cause)) }).finally(() => { if (active) setChecking(false) })
    const refresh = () => { api.me().then(value => { if (active) setUser(value) }).catch(cause => { if (active && cause instanceof ApiError && cause.status === 401) expire() }) }
    window.addEventListener('focus', refresh)
    window.addEventListener('clinic-session-expired', expire)
    const channel = 'BroadcastChannel' in window ? new BroadcastChannel(CHANNEL) : null
    if (channel) channel.onmessage = event => { if (event.data === 'signed-out') expire() }
    const storage = (event: StorageEvent) => { if (event.key === 'clinic-signed-out') expire() }
    window.addEventListener('storage', storage)
    return () => { active = false; channel?.close(); window.removeEventListener('focus', refresh); window.removeEventListener('clinic-session-expired', expire); window.removeEventListener('storage', storage) }
  }, [expire])
  if (checking) return <Loading />
  if (!user) return <LoginScreen serviceError={error} onLogin={async (username, password) => { const value = await api.login(username, password); setError(''); setUser(value) }} />
  return <Shell user={user} onExpired={expire} />
}
export default function App() {
  useLanguage()
  const exportId = location.pathname.match(/^\/exports\/([^/]+)$/)?.[1]
  return <NavigationProvider>{MOCK_ENABLED && <div className="mock-banner">{t('Preview demo: synthetic data from a mock API, not connected to the clinic backend.')}</div>}{exportId ? <ExportViewer id={decodeURIComponent(exportId)} /> : <Clinic />}</NavigationProvider>
}
