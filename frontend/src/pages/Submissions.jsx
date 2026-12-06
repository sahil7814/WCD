import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Download, FileSpreadsheet, History as HistoryIcon, Pencil, Plus, Search, Trash2, XCircle } from 'lucide-react'
import { api, download } from '../api.js'
import { useApp } from '../auth.jsx'
import { AadhaarReveal, FLAG_LABEL, INCOME_BAND, Modal, Pager, StatusChip, dt } from '../ui.jsx'

export function ChangeList({ changes }) {
  return (
    <table style={{ marginTop: 6, fontSize: 14 }}>
      <thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
      <tbody>{changes.map((c) => <tr key={c.field}><td><b>{c.label}</b></td><td className="muted">{c.from}</td><td>{c.to}</td></tr>)}</tbody>
    </table>
  )
}
function History({ id }) {
  const [h, setH] = useState(null)
  useEffect(() => { api(`/submissions/${id}/history`).then(setH).catch(() => setH({ rows: [] })) }, [id])
  if (!h) return <div className="empty">Loading history…</div>
  if (!h.rows.length) return <div className="empty">No logged activity for this record yet.</div>
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {h.rows.map((r) => (
        <div key={r.id} className="card" style={{ padding: 14 }}>
          <div className="row spread wrap"><span className={`chip ${r.action === 'VIEW_AADHAAR' ? 'warn' : r.action === 'DELETE' || r.action === 'REJECTED' ? 'bad' : r.action === 'UPDATE' ? 'blue' : 'ok'}`}>{r.action === 'VIEW_AADHAAR' ? 'Viewed full Aadhaar' : r.action}</span><span className="small muted">{dt(r.at)}</span></div>
          <div style={{ marginTop: 6 }}><b>{r.user_name || 'System'}</b> <span className="muted small">{r.user_role}{r.ip ? ` · ${r.ip}` : ''}</span></div>
          {r.meta?.reason && <div className="small" style={{ marginTop: 4 }}>Purpose: {r.meta.reason}</div>}
          {r.meta?.note && <div className="small" style={{ marginTop: 4 }}>Note: {r.meta.note}</div>}
          {r.meta?.changes && <ChangeList changes={r.meta.changes} />}
        </div>
      ))}
    </div>
  )
}

function Detail({ id, onClose, onChanged }) {
  const { user, notify } = useApp()
  const nav = useNavigate()
  const [r, setR] = useState(null)
  const [note, setNote] = useState('')
  const [tab, setTab] = useState('details')
  useEffect(() => { api('/submissions/' + id).then(setR) }, [id])
  if (!r) return <Modal drawer title="Loading…" onClose={onClose} />
  const review = async (status) => {
    try { const x = await api(`/submissions/${id}/review`, { method: 'POST', body: { status, note } }); setR(x); notify(`Marked as ${status.toLowerCase()}`); onChanged() } catch (e) { notify(e.message, 'err') }
  }
  const remove = async () => {
    if (!confirm(`Permanently delete ${r.ref_no}? This cannot be undone.`)) return
    await api('/submissions/' + id, { method: 'DELETE' }); notify('Record deleted'); onChanged(); onClose()
  }
  const rows = [['Mobile', user.role === 'ADMIN' ? 'XXXXXX' + String(r.mobile || '').slice(-4) : r.mobile || '—'], ["Father's / Husband's", r.guardian_name || '—'], ['Woman category', r.woman_category], ['Social category', r.social_category], ['BPL', r.is_bpl == null ? '—' : r.is_bpl ? 'Yes' : 'No'],
    ['Disability', r.disability_range ? `${r.disability_type} (${r.disability_range})` : r.disability_type || 'None'], ['District', r.district], ['Constituency', r.constituency], ['CDPO block', r.cdpo_block], ['Gram Panchayat', r.gram_panchayat || '—'],
    ['Anganwadi centre', r.anganwadi || '—'], ['Village', r.village || '—'], ['Post office', r.post_office || '—'], ['Annual income', INCOME_BAND[r.income_band]],
    ['Daughters 0–18 / unmarried 18–45', `${r.daughters_0_18} / ${r.unmarried_daughters_18_45}`], ['Sons 0–18 / unmarried 18–27', `${r.sons_0_18} / ${r.unmarried_sons_18_27}`], ['Collected by', r.created_by_name], ['Submitted', dt(r.created_at)], ['Source', r.source === 'IMPORT' ? 'Migrated from Google Form' : 'Entered in portal']]
  const canEdit = user.role !== 'ADMIN'
  return (
    <Modal drawer title={r.woman_name} onClose={onClose}>
      <div className="row wrap" style={{ marginBottom: 14 }}><span className="chip blue">{r.ref_no}</span><StatusChip s={r.status} />{r.is_duplicate ? <span className="chip bad">Suspected duplicate of {r.duplicate_of}</span> : null}</div>
      {user.role !== 'COLLECTOR' && <div className="tabs"><button className={tab === 'details' ? 'on' : ''} onClick={() => setTab('details')}>Details</button><button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}><HistoryIcon size={14} style={{ verticalAlign: -2 }} /> Change history</button></div>}
      {tab === 'history' ? <History id={id} /> : <>
      {r.flags?.length > 0 && <div className="notice warn" style={{ marginBottom: 14 }}><b>Data-quality flags</b><div className="row wrap" style={{ gap: 6, marginTop: 6 }}>{r.flags.map((f) => <span key={f} className="chip warn">{FLAG_LABEL[f] || f}</span>)}</div>{r.source === 'IMPORT' && (r.raw_district || r.raw_constituency || r.raw_cdpo_block) && <div className="small" style={{ marginTop: 8 }}>As originally entered — District: {r.raw_district || '—'} · Constituency: {r.raw_constituency || '—'} · CDPO block: {r.raw_cdpo_block || '—'}</div>}</div>}
      <div style={{ marginBottom: 14 }}><div className="muted small">Aadhaar number</div><AadhaarReveal id={id} masked={r.aadhaar_masked} canReveal={user.role !== 'ADMIN' && r.has_aadhaar} />{user.role === 'ADMIN' && <div className="small muted">Full number is not available to your role.</div>}</div>
      {r.review_note && <div className={`notice ${r.status === 'REJECTED' ? 'bad' : ''}`} style={{ marginBottom: 14 }}><b>Reviewer note ({r.reviewed_by_name}):</b> {r.review_note}</div>}
      <dl className="summary">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {user.role !== 'COLLECTOR' && (
        <div className="card" style={{ background: '#fafbfd', marginTop: 8 }}>
          <h3>Review</h3>
          <textarea rows="2" placeholder="Note (required when rejecting)" value={note} onChange={(e) => setNote(e.target.value)} style={{ margin: '8px 0 10px' }} />
          <div className="row wrap">
            <button className="btn ok sm" onClick={() => review('VERIFIED')}><CheckCircle2 size={14} />Verify</button>
            <button className="btn danger sm" onClick={() => review('REJECTED')}><XCircle size={14} />Reject</button>
            {r.status !== 'SUBMITTED' && <button className="btn sm" onClick={() => review('SUBMITTED')}>Reset to pending</button>}
          </div>
        </div>
      )}
      </>}
      <div className="row" style={{ marginTop: 16 }}>
        {canEdit && <button className="btn" onClick={() => nav(`/survey/${id}/edit`)}><Pencil size={14} />Edit</button>}
        {user.role === 'SUPERADMIN' && <button className="btn danger" onClick={remove}><Trash2 size={14} />Delete</button>}
      </div>
    </Modal>
  )
}

export default function Submissions() {
  const { user, by, notify } = useApp()
  const nav = useNavigate()
  const [f, setF] = useState({ q: '', district_id: '', status: '', woman_category_id: '', from: '', to: '', quality: '', exclude_dups: '' })
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ rows: [], total: 0, page_size: 15 })
  const [open, setOpen] = useState(null)
  const load = useCallback(() => {
    const t = setTimeout(() => api('/submissions', { params: { ...f, page } }).then(setData), 250)
    return () => clearTimeout(t)
  }, [f, page])
  useEffect(load, [load])
  const upd = (k, v) => { setF({ ...f, [k]: v }); setPage(1) }
  return (
    <>
      <div className="page-h">
        <div><h1>Survey records</h1><p>{user.role === 'COLLECTOR' ? `Records for ${user.district} district` : 'All records across districts'}</p></div>
        <div className="row">
          <button className="btn" onClick={() => download('/submissions/export.xlsx', f, 'wcd-survey-data.xlsx').catch((e) => notify(e.message, 'err'))}><FileSpreadsheet size={16} />Export Excel</button>
          <button className="btn" onClick={() => download('/submissions/export.csv', f, 'wcd-survey-export.csv')}><Download size={16} />CSV</button>
          {user.role !== 'ADMIN' && <button className="btn primary" onClick={() => nav('/survey/new')}><Plus size={16} />New entry</button>}
        </div>
      </div>
      <div className="filters">
        <div style={{ position: 'relative' }}><Search size={15} style={{ position: 'absolute', left: 10, top: 11, color: '#98a2b3' }} /><input className="search" style={{ paddingLeft: 32 }} placeholder="Search name, Aadhaar, mobile, reference…" value={f.q} onChange={(e) => upd('q', e.target.value)} /></div>
        {user.role !== 'COLLECTOR' && <select value={f.district_id} onChange={(e) => upd('district_id', e.target.value)}><option value="">All districts</option>{by('district').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
        <select value={f.woman_category_id} onChange={(e) => upd('woman_category_id', e.target.value)}><option value="">All categories</option>{by('woman_category').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select value={f.status} onChange={(e) => upd('status', e.target.value)}><option value="">All statuses</option><option value="SUBMITTED">Pending review</option><option value="VERIFIED">Verified</option><option value="REJECTED">Rejected</option></select>
        <select value={f.quality} onChange={(e) => upd('quality', e.target.value)}><option value="">All data quality</option><option value="clean">Clean only</option><option value="issues">Has data issues</option><option value="duplicate">Suspected duplicates</option></select>
        <input type="date" value={f.from} onChange={(e) => upd('from', e.target.value)} title="From" /><input type="date" value={f.to} onChange={(e) => upd('to', e.target.value)} title="To" />
        <label className="row small" style={{ gap: 6, fontWeight: 600 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!f.exclude_dups} onChange={(e) => upd('exclude_dups', e.target.checked ? '1' : '')} />Hide duplicates</label>
      </div>
      <div className="tablewrap"><table>
        <thead><tr><th>Reference</th><th>Name</th><th>Aadhaar</th><th>District / Block</th><th>Category</th><th className="right">Income</th><th>Status</th><th>Submitted</th></tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.id} className="click" onClick={() => setOpen(r.id)}>
              <td className="nowrap">{r.ref_no}</td><td><b>{r.woman_name}</b><div className="small muted">{r.mobile}</div></td><td className="nowrap">{r.aadhaar}</td>
              <td>{r.district}<div className="small muted">{r.cdpo_block}</div></td><td>{r.woman_category}<div className="small muted">{r.social_category}</div></td>
              <td className="right nowrap">{INCOME_BAND[r.income_band]}</td><td><StatusChip s={r.status} />{r.is_duplicate ? <div><span className="chip bad" style={{ marginTop: 4 }}>Duplicate</span></div> : r.flags?.length ? <div><span className="chip warn" style={{ marginTop: 4 }}>{r.flags.length} flag{r.flags.length > 1 ? 's' : ''}</span></div> : null}</td><td className="muted nowrap">{dt(r.created_at)}</td>
            </tr>))}
          {!data.rows.length && <tr><td colSpan="8" className="empty">No records match the filters.</td></tr>}
        </tbody>
      </table></div>
      <Pager page={page} pageSize={data.page_size} total={data.total} onPage={setPage} />
      {open && <Detail id={open} onClose={() => setOpen(null)} onChanged={load} />}
    </>
  )
}
