import { useState } from 'react'
import { api, setToken } from '../api.js'
import { useApp } from '../auth.jsx'
import { Field } from '../ui.jsx'

export default function Account() {
  const { notify, user, setUser } = useApp()
  const [f, setF] = useState({ current_password: '', new_password: '' })
  const [errors, setErrors] = useState({})
  const submit = async (e) => {
    e.preventDefault(); setErrors({})
    try { const r = await api('/auth/change-password', { method: 'POST', body: f }); setToken(r.token); setUser({ ...user, must_change_password: false }); notify('Password changed'); setF({ current_password: '', new_password: '' }) }
    catch (x) { setErrors(x.errors || {}); notify(x.message, 'err') }
  }
  return (
    <>
      <div className="page-h"><div><h1>Change password</h1><p>Use at least 10 characters with upper-case, lower-case and a number.</p></div></div>
      {user.must_change_password && <div className="notice warn" style={{ maxWidth: 420, marginBottom: 14 }}>You are using a temporary password. Set a new password to continue.</div>}
      <form className="card" style={{ maxWidth: 420, display: 'grid', gap: 16 }} onSubmit={submit}>
        <Field label="Current password" error={errors.current_password}><input type="password" value={f.current_password} onChange={(e) => setF({ ...f, current_password: e.target.value })} required /></Field>
        <Field label="New password" error={errors.new_password}><input type="password" value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} required /></Field>
        <button className="btn primary" style={{ justifyContent: 'center' }}>Update password</button>
      </form>
    </>
  )
}
