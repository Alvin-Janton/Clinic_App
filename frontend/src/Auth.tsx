import { t, message, LanguageToggle } from './i18n'
import { useState, type FormEvent } from 'react'
import { HeartPulse, LockKeyhole, CircleAlert, LoaderCircle, ArrowRight } from 'lucide-react'
const DEMO_ACCOUNTS = [
  { username: 'andy', name: 'Andy Sotomayor', role: 'Manager' },
  { username: 'elodie', name: 'Elodie Coleman', role: 'Volunteer' },
  { username: 'jacob', name: 'Jacob Schnellinger', role: 'Volunteer' },
  { username: 'kwesi', name: 'Kwesi Mcneishie', role: 'Volunteer' },
] as const
function messageFrom(error: unknown) { return error instanceof Error ? error.message : 'Something went wrong. Please try again.' }
export function ClinicBrand() {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-teal-700 text-white">
        <HeartPulse aria-hidden="true" size={22} strokeWidth={2} />
      </span>
      <div className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-semibold text-[#102a36]">Homestead Community</span>
        <span className="block truncate text-xs font-medium text-slate-500">{t("Health Clinic")}</span>
      </div>
    </div>
  )
}

export default function LoginScreen({ onLogin, serviceError }: {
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
    <div className="login-page min-h-screen bg-[#f5f8fa]">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 sm:px-8">
        <ClinicBrand />
        <LanguageToggle />
      </header>
      <main className="login-grid mx-auto grid min-h-[calc(100vh-104px)] w-full max-w-6xl items-center px-5 pb-16 sm:px-8">
        <section className="login-story"><p className="eyebrow">{t('Homestead, Florida')}</p><h1>{t('Care starts with connection.')}</h1><p>{t('People, visits, and the details that bring them together.')}</p><div className="miami-lines" aria-hidden="true"><span /><span /><span /><span /><span /></div><span className="scope-badge">{t('Synthetic demonstration data')}</span></section>
        <div className="login-card mx-auto w-full max-w-[440px] p-7 sm:p-9">
          <div className="mb-8">
            <span className="mb-5 flex size-12 items-center justify-center rounded-md border border-teal-200 bg-teal-50 text-teal-700">
              <LockKeyhole aria-hidden="true" size={23} />
            </span>
            <h2 className="text-3xl font-semibold text-[#102a36]">{t("Staff sign in")}</h2>
            <p className="mt-2 text-sm text-slate-600">Homestead Community Health Clinic</p>
          </div>

          <form onSubmit={submit} className="space-y-5" aria-label={t("Staff sign in")}>
            <div>
              <label htmlFor="username" className="mb-1.5 block text-sm font-medium text-[#102a36]">{t("Username")}</label>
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
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-[#102a36]">{t("Password")}</label>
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

