import { useCallback, useEffect, useState } from 'react'
import { KeyRound, Pencil, Plus, UserCheck, UserX } from 'lucide-react'
import { api } from '../api.js'
import { ROLE_LABEL, useApp } from '../auth.jsx'
import { Field, Modal, dt } from '../ui.jsx'

const ROLE_INFO = {
  SUPERADMIN: 'Full control: users, roles, all master data, all records, audit log.',
  ADMIN: 'Read-only dashboards across all districts; can review (verify/reject) and export records.',
  COLLECTOR: 'Enters and edits survey records for their own district only.'
}
const genPw = () => { const a = new Uint8Array(6); crypto.getRandomValues(a); return 'Wcd-' + [...a].map((b) => b.toString(16).padStart(2, '0')).join('') + '-' + (10 + (a[0] % 90)) }

export default function UsersPage() {
  const { by, notify, user: me } = useApp()
  const [rows, setRows] = useState([])
  const [edit, setEdit] = useState(null)
  const [reset, setReset] = useState(null)
  const [errors, setErrors] = useState({})
  const [role, setRole] = useState('')
  const load = useCallback(() => api('/users').then(setRows), [])
  useEffect(() => { load() }, [load])

  const save = async () => {
    setErrors({})
    try {
      if (edit.id) await api('/users/' + edit.id, { method: 'PUT', body: edit })
      else await api('/users', { method: 'POST', body: edit })
      notify(edit.id ? 'User updated' : `User created. Share the temporary password with them securely.`); setEdit(null); load()
    } catch (e) { setErrors(e.errors || {}); notify(e.message, 'err') }
  }
  const toggle = async (u) => { try { await api('/users/' + u.id, { method: 'PUT', body: { active: !u.active } }); notify(u.active ? 'User disabled' : 'User enabled'); load() } catch (e) { notify(e.message, 'err') } }
  const doReset = async () => {
    try { await api(`/users/${reset.id}/reset-password`, { method: 'POST', body: { password: reset.password } }); notify('Password reset – user must change it at next sign-in'); setReset(null) } catch (e) { setErrors(e.errors || {}); notify(e.message, 'err') }
  }
  const shown = rows.filter((r) => !role || r.role === role)
  const set = (k, v) => setEdit((p) => ({ ...p, [k]: v }))

  return (
    <>
      <div className="page-h">
        <div><h1>Users &amp; roles</h1><p>Create accounts and assign roles. District Collectors are bound to one district.</p></div>
        <button className="btn primary" onClick={() => { setErrors({}); setEdit({ full_name: '', email: '', phone: '', designation: '', role: 'COLLECTOR', district_id: '', password: genPw(), active: true }) }}><Plus size={16} />Create user</button>
      </div>
      <div className="grid g3" style={{ marginBottom: 16 }}>
        {Object.entries(ROLE_LABEL).map(([k, l]) => <div key={k} className="card"><div className="row spread"><h3>{l}</h3><span className="chip blue">{rows.filter((r) => r.role === k).length} users</span></div><div className="sub" style={{ margin: '6px 0 0' }}>{ROLE_INFO[k]}</div></div>)}
      </div>
      <div className="tabs"><button className={!role ? 'on' : ''} onClick={() => setRole('')}>All</button>{Object.entries(ROLE_LABEL).map(([k, l]) => <button key={k} className={role === k ? 'on' : ''} onClick={() => setRole(k)}>{l}</button>)}</div>
      <div className="tablewrap"><table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>District</th><th>Entries</th><th>Last sign-in</th><th>Status</th><th className="right">Actions</th></tr></thead>
        <tbody>{shown.map((u) => (
          <tr key={u.id} style={u.active ? null : { opacity: .55 }}>
            <td><b>{u.full_name}</b><div className="small muted">{u.designation || ''}</div></td><td>{u.email}</td>
            <td><span className={`chip ${u.role === 'SUPERADMIN' ? 'bad' : u.role === 'ADMIN' ? 'warn' : 'blue'}`}>{ROLE_LABEL[u.role]}</span></td>
            <td>{u.district || '—'}</td><td>{u.submissions || 0}</td><td className="muted nowrap">{dt(u.last_login)}</td>
            <td><span className={`chip ${u.active ? 'ok' : ''}`}>{u.active ? 'Active' : 'Disabled'}</span></td>
            <td className="right nowrap">
              <button className="btn sm ghost" title="Edit" onClick={() => { setErrors({}); setEdit({ ...u, district_id: u.district_id || '' }) }}><Pencil size={14} /></button>
              <button className="btn sm ghost" title="Reset password" onClick={() => { setErrors({}); setReset({ id: u.id, name: u.full_name, password: genPw() }) }}><KeyRound size={14} /></button>
              {u.id !== me.id && <button className="btn sm ghost" title={u.active ? 'Disable' : 'Enable'} onClick={() => toggle(u)}>{u.active ? <UserX size={14} /> : <UserCheck size={14} />}</button>}
            </td>
          </tr>))}</tbody>
      </table></div>

      {edit && (
        <Modal title={edit.id ? 'Edit user' : 'Create user'} onClose={() => setEdit(null)} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={save}>{edit.id ? 'Save changes' : 'Create user'}</button></>}>
          <div className="form-grid">
            <Field label="Full name" req error={errors.full_name} className="full"><input value={edit.full_name} onChange={(e) => set('full_name', e.target.value)} autoFocus /></Field>
            <Field label="Email (login ID)" req error={errors.email}><input type="email" value={edit.email} onChange={(e) => set('email', e.target.value)} /></Field>
            <Field label="Mobile" error={errors.phone}><input value={edit.phone || ''} maxLength={10} onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))} /></Field>
            <Field label="Designation"><input value={edit.designation || ''} onChange={(e) => set('designation', e.target.value)} /></Field>
            <Field label="Role" req error={errors.role} hint={ROLE_INFO[edit.role]}>
              <select value={edit.role} onChange={(e) => set('role', e.target.value)}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </Field>
            {edit.role === 'COLLECTOR' && <Field label="District" req error={errors.district_id}><select value={edit.district_id} onChange={(e) => set('district_id', Number(e.target.value))}><option value="">Select…</option>{by('district').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
            {!edit.id && <Field label="Temporary password" req error={errors.password} hint="User will be asked to change it" className="full"><div className="row"><input value={edit.password} onChange={(e) => set('password', e.target.value)} /><button type="button" className="btn" onClick={() => set('password', genPw())}>Generate</button></div></Field>}
          </div>
        </Modal>
      )}
      {reset && (
        <Modal title={`Reset password – ${reset.name}`} onClose={() => setReset(null)} footer={<><button className="btn" onClick={() => setReset(null)}>Cancel</button><button className="btn primary" onClick={doReset}>Reset password</button></>}>
          <Field label="New temporary password" error={errors.password}><div className="row"><input value={reset.password} onChange={(e) => setReset({ ...reset, password: e.target.value })} /><button className="btn" onClick={() => setReset({ ...reset, password: genPw() })}>Generate</button></div></Field>
        </Modal>
      )}
    </>
  )
}
