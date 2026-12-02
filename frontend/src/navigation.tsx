import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { t } from './i18n'

const Navigation = createContext<{ path: string; navigate: (path: string, force?: boolean) => boolean; dirty: (key: string, value: boolean) => void; confirmLeave: () => boolean }>({ path: '/', navigate: () => false, dirty: () => {}, confirmLeave: () => true })

// One small History API router; every in-app link and browser Back uses the same edit guard.
export function NavigationProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(location.pathname + location.search)
  const edits = useRef(new Set<string>())
  const index = useRef(Number(history.state?.clinicIndex ?? 0))
  const returning = useRef(false)
  function confirmLeave() { return edits.current.size === 0 || window.confirm(t('Discard unsaved changes?')) }
  function navigate(next: string, force = false) {
    if (next === location.pathname + location.search) return true
    if (!force && !confirmLeave()) return false
    edits.current.clear()
    history.pushState({ clinicIndex: ++index.current }, '', next)
    setPath(next)
    return true
  }
  useEffect(() => {
    history.replaceState({ ...history.state, clinicIndex: index.current }, '')
    const back = () => {
      if (returning.current) { returning.current = false; return }
      const nextIndex = Number(history.state?.clinicIndex ?? 0)
      if (!confirmLeave()) {
        returning.current = true
        history.go(index.current - nextIndex || 1)
        return
      }
      index.current = nextIndex
      edits.current.clear()
      setPath(location.pathname + location.search)
    }
    const unload = (event: BeforeUnloadEvent) => { if (edits.current.size) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('popstate', back)
    window.addEventListener('beforeunload', unload)
    return () => { window.removeEventListener('popstate', back); window.removeEventListener('beforeunload', unload) }
  }, [])
  return <Navigation.Provider value={{ path, navigate, dirty: (key, value) => { if (value) edits.current.add(key); else edits.current.delete(key) }, confirmLeave }}>{children}</Navigation.Provider>
}
export const useNavigation = () => useContext(Navigation)
export function useUnsavedChanges(value: boolean) {
  const { dirty } = useNavigation()
  const key = useRef(crypto.randomUUID())
  useEffect(() => { dirty(key.current, value); return () => dirty(key.current, false) }, [value, dirty])
}
export function Link({ to, children, className, ...props }: { to: string; children: ReactNode; className?: string; 'aria-current'?: 'page' }) {
  const { navigate } = useNavigation()
  return <a href={to} className={className} {...props} onClick={event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault(); navigate(to)
  }}>{children}</a>
}
