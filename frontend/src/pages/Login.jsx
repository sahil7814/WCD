import { useState } from 'react'
import { LogIn } from 'lucide-react'
import { useApp } from '../auth.jsx'
import { Field } from '../ui.jsx'

export default function Login() {
  const { login } = useApp()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setErr('')
    try { await login(email, password) } catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return (
    <div className="login">
      <div className="art">
        <div className="row" style={{ gap: 20 }}><img src="/hplogo.jpg" width="110" height="110" style={{ borderRadius: 16, background: '#fff', padding: 5, objectFit: 'contain' }} alt="Himachal Pradesh Government" /><h1 style={{ margin: 0 }}>Government of Himachal Pradesh</h1></div>
        <div>
          <h1>Survey of Eligible Women<br />Widow · Destitute · Disabled · Divorcee · Single</h1>
          <p style={{ opacity: .85, maxWidth: 460 }}>Digital collection and monitoring of survey data across all 12 districts by the Directorate of Women &amp; Child Development.</p>
        </div>
        <small style={{ opacity: .7 }}>महिला एवं बाल विकास निदेशालय, हिमाचल प्रदेश</small>
      </div>
      <div className="panel">
        <form onSubmit={submit}>
          <div><h2 style={{ fontSize: 24 }}>Sign in</h2><p className="muted" style={{ margin: '4px 0 0' }}>Use your official credentials</p></div>
          <Field label="Email"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required /></Field>
          <Field label="Password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
          {err && <div className="notice bad">{err}</div>}
          <button className="btn primary" style={{ justifyContent: 'center' }} disabled={busy}><LogIn size={16} />{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </div>
    </div>
  )
}
