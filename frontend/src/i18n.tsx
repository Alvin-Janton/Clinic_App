import { useSyncExternalStore } from 'react'
import spanish from './translations.es.json'

export type Language = 'en' | 'es'
const STORAGE_KEY = 'clinic-language'
const listeners = new Set<() => void>()
const translations: Record<string, string> = spanish

function savedLanguage(): Language {
  try { return localStorage.getItem(STORAGE_KEY) === 'es' ? 'es' : 'en' }
  catch { return 'en' }
}

let language = savedLanguage()

export function locale(): string { return language === 'es' ? 'es-US' : 'en-US' }

/** Only call for interface copy, never for patient or user-entered data. */
export function t(key: string, values: Record<string, string | number> = {}): string {
  const text = language === 'es' ? translations[key] ?? key : key
  return text.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(values[name] ?? placeholder))
}

// Translate only the three standard demo reasons for display; keep free text and API values intact.
export function visitReasonLabel(reason: string): string {
  const key = reason.trim().toLowerCase()
  return language === 'es' && ['vaccine', 'bloodwork', 'routine checkup'].includes(key) ? t(key) : reason
}

// Notices are stored as English keys so changing language also updates existing notices.
export function message(text: string): string {
  if (language === 'en') return text
  if (translations[text]) return translations[text]
  // API validation describes field names separately from values; never translate submitted data.
  const issues = text.split('. ')
  if (issues.every(issue => /^[a-zA-Z_][a-zA-Z_0-9 ]*: /.test(issue))) {
    return issues.map(issue => {
      const separator = issue.indexOf(': ')
      const field = issue.slice(0, separator)
      const detail = issue.slice(separator + 2).replace(/^Value error, /, '')
      const length = /^String should have (at least|at most) (\d+) characters?/.exec(detail)
      const explanation = translations[detail] ?? (length
        ? t(length[1] === 'at least' ? 'Use at least {count} characters' : 'Use at most {count} characters', { count: length[2] ?? '' })
        : t('Invalid value'))
      return `${field.split(' ').map(part => /^\d+$/.test(part) ? String(Number(part) + 1) : t(part)).join(' ')}: ${explanation}`
    }).join('. ')
  }
  for (const key of Object.keys(translations)) {
    if (!key.includes('{')) continue
    const names: string[] = []
    const escaped = key.split(/(\{\w+\})/g).map(part => {
      if (/^\{\w+\}$/.test(part)) { names.push(part.slice(1, -1)); return '([\\s\\S]*?)' }
      return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }).join('')
    const match = new RegExp(`^${escaped}$`).exec(text)
    if (match) return t(key, Object.fromEntries(names.map((name, index) => [name, match[index + 1] ?? ''])))
  }
  return text
}

function updateDocument() {
  document.documentElement.lang = language
  document.title = t('Clinic Records | Homestead Community Health Clinic')
}

function setLanguage(next: Language) {
  language = next
  try { localStorage.setItem(STORAGE_KEY, next) } catch { /* Still works when storage is unavailable. */ }
  updateDocument()
  listeners.forEach(listener => listener())
}

window.addEventListener('storage', event => {
  if (event.key === STORAGE_KEY || event.key === null) {
    language = savedLanguage()
    updateDocument()
    listeners.forEach(listener => listener())
  }
})
updateDocument()

export function useLanguage() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener) } }, () => language)
}

export function LanguageToggle() {
  const current = useLanguage()
  return <div role="group" aria-label="Language / Idioma" className="inline-flex shrink-0 overflow-hidden rounded-md border border-slate-300 bg-white text-xs font-semibold">
    {(['en', 'es'] as const).map(value => <button key={value} type="button" lang={value} aria-pressed={current === value} onClick={() => setLanguage(value)} className={`min-h-[38px] px-2.5 sm:px-3 ${current === value ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>{value === 'en' ? 'English' : 'Español'}</button>)}
  </div>
}
