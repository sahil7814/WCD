import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api, getToken, setToken } from './api.js'

const Ctx = createContext(null)
export const useApp = () => useContext(Ctx)

export const ROLE_LABEL = { SUPERADMIN: 'Super Admin', ADMIN: 'Admin (Dashboards)', COLLECTOR: 'District Collector' }

export function AppProvider({ children }) {
  const [user, setUser] = useState(null)
  const [masters, setMasters] = useState({ types: {}, items: [] })
  const [ready, setReady] = useState(!getToken())
  const [toast, setToast] = useState(null)

  const loadMasters = useCallback(() => api('/masters').then(setMasters), [])
  useEffect(() => {
    if (!getToken()) return
    Promise.all([api('/auth/me').then(setUser), loadMasters()]).catch(() => setToken(null)).finally(() => setReady(true))
  }, [loadMasters])
  useEffect(() => { const f = () => setUser(null); window.addEventListener('wcd-logout', f); return () => window.removeEventListener('wcd-logout', f) }, [])
  // auto sign-out after 15 minutes of inactivity
  useEffect(() => {
    if (!user) return
    let t; const reset = () => { clearTimeout(t); t = setTimeout(() => { setToken(null); setUser(null) }, 15 * 60e3) }
    const ev = ['mousemove', 'keydown', 'click', 'scroll']; ev.forEach((e) => window.addEventListener(e, reset)); reset()
    return () => { clearTimeout(t); ev.forEach((e) => window.removeEventListener(e, reset)) }
  }, [user])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t) }, [toast])

  const login = async (email, password) => {
    const r = await api('/auth/login', { method: 'POST', body: { email, password } })
    setToken(r.token); setUser(r.user); await loadMasters()
  }
  const logout = () => { setToken(null); setUser(null) }

  const value = useMemo(() => {
    const by = (type) => masters.items.filter((m) => m.type === type && m.active)
    return { user, setUser, ready, login, logout, masters, loadMasters, by, byId: Object.fromEntries(masters.items.map((m) => [m.id, m])), notify: (msg, kind = 'ok') => setToast({ msg, kind }), toast }
  }, [user, ready, masters, toast, loadMasters])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
