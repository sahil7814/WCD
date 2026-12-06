import { Fragment, useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { api } from '../api.js'
import { Pager, dt } from '../ui.jsx'
import { ChangeList } from './Submissions.jsx'

const TONE = { CREATE: 'ok', UPDATE: 'blue', DELETE: 'bad', REJECTED: 'bad', VERIFIED: 'ok', LOGIN: '', LOGIN_FAILED: 'bad', EXPORT: 'warn', RESET_PASSWORD: 'warn', VIEW_AADHAAR: 'warn', IMPORT: 'blue', IMPORT_PREVIEW: '' }
const TABS = [['', 'All activity'], ['VIEW_AADHAAR', 'Aadhaar views'], ['EDITS', 'Record edits'], ['IMPORT', 'Imports'], ['LOGIN_FAILED', 'Failed sign-ins'], ['EXPORT', 'Exports']]

export default function Audit() {
  const [q, setQ] = useState('')
  const [tab, setTab] = useState('')
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(null)
  const [d, setD] = useState({ rows: [], total: 0, page_size: 25 })
  const [acc, setAcc] = useState(null)
  useEffect(() => { const t = setTimeout(() => api('/audit', { params: { q, page, action: tab } }).then(setD), 250); return () => clearTimeout(t) }, [q, page, tab])
  useEffect(() => { api('/audit/aadhaar-access').then(setAcc) }, [])
  return (
    <>
      <div className="page-h"><div><h1>Audit log</h1><p>Who did what, when and from where – sign-ins, every field changed on a record, reviews, exports, imports, and every time a full Aadhaar number was viewed.</p></div></div>
      {acc && acc.total > 0 && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="row spread"><h3 className="row" style={{ gap: 8 }}><ShieldAlert size={18} color="#a96100" />Full Aadhaar number access</h3><span className="chip warn">{acc.total} {acc.total === 1 ? "view" : "views"}</span></div>
          <div className="sub">People who revealed an unmasked Aadhaar number (each view needs a stated purpose and is logged)</div>
          <div className="tablewrap"><table><thead><tr><th>User</th><th>Role</th><th className="right">Views</th><th className="right">Distinct records</th><th>Last access</th></tr></thead>
            <tbody>{acc.byUser.map((u) => <tr key={u.user_name + u.user_role}><td><b>{u.user_name}</b></td><td>{u.user_role}</td><td className="right">{u.views}</td><td className="right">{u.records}</td><td className="muted">{dt(u.last_at)}</td></tr>)}</tbody></table></div>
        </div>
      )}
      <div className="tabs">{TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setPage(1) }}>{l}</button>)}</div>
      <div className="filters"><input className="search" placeholder="Search user, details, IP address…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1) }} /></div>
      <div className="tablewrap"><table>
        <thead><tr><th>When</th><th>User</th><th>Action</th><th>Record / entity</th><th>Details</th><th>IP</th></tr></thead>
        <tbody>{d.rows.map((r) => (
          <Fragment key={r.id}>
            <tr className={r.meta?.changes ? 'click' : ''} onClick={() => r.meta?.changes && setOpen(open === r.id ? null : r.id)}>
              <td className="nowrap muted">{dt(r.at)}</td><td><b>{r.user_name || '—'}</b><div className="small muted">{r.user_role || ''}</div></td>
              <td><span className={`chip ${TONE[r.action] ?? ''}`}>{r.action === 'VIEW_AADHAAR' ? 'VIEW FULL AADHAAR' : r.action}</span></td>
              <td>{r.entity}{r.entity_id ? ` #${r.entity_id}` : ''}</td>
              <td className="muted">{r.detail}{r.meta?.changes ? <span className="chip blue" style={{ marginLeft: 8 }}>{r.meta.changes.length} change{r.meta.changes.length > 1 ? 's' : ''} ▾</span> : null}</td>
              <td className="muted nowrap">{r.ip || '—'}</td>
            </tr>
            {open === r.id && <tr><td colSpan="6" style={{ background: '#f8fafc' }}><ChangeList changes={r.meta.changes} /></td></tr>}
          </Fragment>))}
          {!d.rows.length && <tr><td colSpan="6" className="empty">Nothing logged for this filter yet.</td></tr>}
        </tbody>
      </table></div>
      <Pager page={page} pageSize={d.page_size} total={d.total} onPage={setPage} />
    </>
  )
}
