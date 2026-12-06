import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, LabelList, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, Printer } from 'lucide-react'
import { api } from '../api.js'
import { useApp } from '../auth.jsx'
import { num } from '../ui.jsx'

const C = ['#1d5a96', '#e8832a', '#2a9d8f', '#8e5ea2', '#d1495b', '#b8962e']
const CAT = { Widow: C[0], 'Abandoned / Single': C[1], Destitute: C[2], Divorcee: C[3], 'Woman with disability': C[4], 'Husband with disability': C[5] }
const axis = { fontSize: 13, fill: '#667085' }
const compact = (v) => (v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k' : v)

function saveCsv(name, head, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const blob = new Blob(['﻿' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); a.click(); URL.revokeObjectURL(a.href)
}
const Card = ({ title, sub, children, className = '' }) => <div className={`card ${className}`}><h3>{title}</h3><div className="sub">{sub}</div>{children}</div>
const Tile = ({ label, value, sub, color }) => (
  <div className="card" style={{ borderTop: `4px solid ${color}` }}><div className="muted" style={{ fontSize: 14 }}>{label}</div><div style={{ fontSize: 32, fontWeight: 800, lineHeight: 1.2 }}>{value}</div><div className="small muted">{sub}</div></div>
)
const Tip = ({ active, payload, label }) => !active || !payload?.length ? null : (
  <div className="card" style={{ padding: '10px 14px', boxShadow: 'var(--shadow)' }}>
    <b>{label ?? payload[0].name}</b>
    {payload.map((p) => <div key={p.dataKey || p.name} className="row small" style={{ gap: 8 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: p.color || p.payload.fill }} />{p.name}: <b>{num(p.value)}</b></div>)}
  </div>
)

function Beneficiaries({ d }) {
  const cats = d.categories
  const stacked = d.rows.map((r) => ({ district: r.district, ...Object.fromEntries(cats.map((c) => [c.name, r.counts[c.id]])) }))
  const pie = cats.map((c) => ({ name: c.name, value: d.totals.counts[c.id] })).filter((x) => x.value)
  const top = d.rows[0]
  const max = Math.max(...d.rows.flatMap((r) => cats.map((c) => r.counts[c.id])), 1)
  return (
    <>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Tile label="Total beneficiaries" value={num(d.totals.total)} sub={`across ${d.rows.length} districts`} color={C[0]} />
        <Tile label="Highest district" value={top?.district || '—'} sub={top ? `${num(top.total)} · ${top.share}% share` : ''} color={C[1]} />
        <Tile label="Widows" value={num(d.totals.counts[cats.find((c) => c.name === 'Widow')?.id])} sub={d.totals.total ? `${((d.totals.counts[cats.find((c) => c.name === 'Widow')?.id] / d.totals.total) * 100).toFixed(1)}% of beneficiaries` : ''} color={C[2]} />
        <Tile label="Categories" value={cats.length} sub="as per department classification" color={C[3]} />
      </div>
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <Card title="District-wise total beneficiaries" sub="Ranked by number of beneficiaries (share of state total is in the table below)">
          <div style={{ height: Math.max(280, d.rows.length * 38) }}>
            <ResponsiveContainer><BarChart data={d.rows} layout="vertical" margin={{ left: 10, right: 90 }}>
              <CartesianGrid horizontal={false} stroke="#eef1f6" />
              <XAxis type="number" tick={axis} tickFormatter={compact} />
              <YAxis type="category" dataKey="district" width={110} tick={{ ...axis, fill: '#1b2433' }} />
              <Tooltip content={<Tip />} cursor={{ fill: '#f3f6fa' }} />
              <Bar dataKey="total" name="Beneficiaries" radius={[0, 6, 6, 0]} barSize={20}>
                {d.rows.map((r, i) => <Cell key={r.id} fill={i === 0 ? C[1] : C[0]} />)}
                <LabelList dataKey="total" position="right" formatter={(v) => num(v)} style={{ fontSize: 13, fontWeight: 700, fill: '#1b2433' }} />
              </Bar>
            </BarChart></ResponsiveContainer>
          </div>
        </Card>
        <Card title="Category share" sub="State-wide split by beneficiary category">
          <div style={{ height: 240, position: 'relative' }}>
            <ResponsiveContainer><PieChart><Pie data={pie} dataKey="value" nameKey="name" innerRadius={62} outerRadius={100} paddingAngle={2} stroke="none">{pie.map((p, i) => <Cell key={p.name} fill={CAT[p.name]} />)}</Pie><Tooltip content={<Tip />} /></PieChart></ResponsiveContainer>
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}><div><b style={{ fontSize: 24 }}>{num(d.totals.total)}</b><div className="small muted">total</div></div></div>
          </div>
          <div className="legend">{pie.map((p) => <span key={p.name}><i style={{ background: CAT[p.name] }} />{p.name} · {((p.value / d.totals.total) * 100).toFixed(1)}%</span>)}</div>
        </Card>
      </div>
      <Card title="Category breakup by district" sub="Stacked bars: each district's beneficiaries split by category" className="" >
        <div style={{ height: 380 }}>
          <ResponsiveContainer><BarChart data={stacked} margin={{ left: -6, right: 8 }}>
            <CartesianGrid vertical={false} stroke="#eef1f6" />
            <XAxis dataKey="district" tick={axis} interval={0} angle={-25} textAnchor="end" height={64} />
            <YAxis tick={axis} tickFormatter={compact} />
            <Tooltip content={<Tip />} cursor={{ fill: '#f3f6fa' }} />
            <Legend wrapperStyle={{ fontSize: 13, paddingTop: 8 }} />
            {cats.map((c, i) => <Bar key={c.id} dataKey={c.name} stackId="a" fill={CAT[c.name] || C[i % C.length]} radius={i === cats.length - 1 ? [5, 5, 0, 0] : 0} />)}
          </BarChart></ResponsiveContainer>
        </div>
      </Card>
      <div style={{ height: 16 }} />
      <Card title="Report table" sub="District-wise beneficiaries by category (darker cells = higher counts)">
        <div className="tablewrap"><table>
          <thead><tr><th>District</th>{cats.map((c) => <th key={c.id} className="right">{c.name}</th>)}<th className="right">Total</th><th className="right">Share %</th></tr></thead>
          <tbody>
            {d.rows.map((r) => <tr key={r.id}><td><b>{r.district}</b></td>{cats.map((c) => <td key={c.id} className="right" style={{ background: `rgba(29,90,150,${(r.counts[c.id] / max) * 0.28})` }}>{num(r.counts[c.id])}</td>)}<td className="right"><b>{num(r.total)}</b></td><td className="right">{r.share}%</td></tr>)}
            <tr style={{ background: '#f1f5fa' }}><td><b>Grand total</b></td>{cats.map((c) => <td key={c.id} className="right"><b>{num(d.totals.counts[c.id])}</b></td>)}<td className="right"><b>{num(d.totals.total)}</b></td><td className="right"><b>100%</b></td></tr>
          </tbody>
        </table></div>
      </Card>
    </>
  )
}

function Daughters({ d }) {
  const t = d.totals
  const sorted = useMemo(() => [...d.rows].sort((a, b) => b.total - a.total), [d])
  const per100 = t.entries ? ((t.total / t.entries) * 100).toFixed(0) : 0
  return (
    <>
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Tile label="Daughters 0–18 yrs (P)" value={num(t.p)} sub="पुत्रियाँ 0–18 वर्ष" color={C[0]} />
        <Tile label="Unmarried daughters 18–45 (Q)" value={num(t.q)} sub="अविवाहित पुत्रियाँ 18–45 वर्ष" color={C[1]} />
        <Tile label="Total daughters (P+Q)" value={num(t.total)} sub={`${per100} per 100 survey entries`} color={C[2]} />
        <Tile label="Survey entries" value={num(t.entries)} sub="women surveyed" color={C[3]} />
      </div>
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <Card title="District-wise daughters: P vs Q" sub="0–18 yrs (P) and unmarried 18–45 yrs (Q) side by side">
          <div style={{ height: 380 }}>
            <ResponsiveContainer><BarChart data={sorted} margin={{ left: -6, right: 8 }} barGap={3}>
              <CartesianGrid vertical={false} stroke="#eef1f6" />
              <XAxis dataKey="district" tick={axis} interval={0} angle={-25} textAnchor="end" height={64} />
              <YAxis tick={axis} tickFormatter={compact} />
              <Tooltip content={<Tip />} cursor={{ fill: '#f3f6fa' }} />
              <Legend wrapperStyle={{ fontSize: 13, paddingTop: 8 }} />
              <Bar dataKey="p" name="0–18 yrs (P)" fill={C[0]} radius={[5, 5, 0, 0]} />
              <Bar dataKey="q" name="Unmarried 18–45 (Q)" fill={C[1]} radius={[5, 5, 0, 0]} />
            </BarChart></ResponsiveContainer>
          </div>
        </Card>
        <Card title="P vs Q share" sub="Split of total daughters">
          <div style={{ height: 240, position: 'relative' }}>
            <ResponsiveContainer><PieChart><Pie data={[{ name: '0–18 yrs (P)', value: t.p }, { name: 'Unmarried 18–45 (Q)', value: t.q }]} dataKey="value" nameKey="name" innerRadius={62} outerRadius={100} paddingAngle={3} stroke="none"><Cell fill={C[0]} /><Cell fill={C[1]} /></Pie><Tooltip content={<Tip />} /></PieChart></ResponsiveContainer>
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}><div><b style={{ fontSize: 24 }}>{num(t.total)}</b><div className="small muted">P + Q</div></div></div>
          </div>
          <div className="legend"><span><i style={{ background: C[0] }} />P · {t.total ? ((t.p / t.total) * 100).toFixed(1) : 0}%</span><span><i style={{ background: C[1] }} />Q · {t.total ? ((t.q / t.total) * 100).toFixed(1) : 0}%</span></div>
        </Card>
      </div>
      <Card title="Total daughters (P+Q) by district" sub="Ranked; stacked to show the P / Q composition">
        <div style={{ height: Math.max(280, sorted.length * 38) }}>
          <ResponsiveContainer><BarChart data={sorted} layout="vertical" margin={{ left: 10, right: 60 }}>
            <CartesianGrid horizontal={false} stroke="#eef1f6" />
            <XAxis type="number" tick={axis} tickFormatter={compact} />
            <YAxis type="category" dataKey="district" width={110} tick={{ ...axis, fill: '#1b2433' }} />
            <Tooltip content={<Tip />} cursor={{ fill: '#f3f6fa' }} />
            <Bar dataKey="p" name="0–18 yrs (P)" stackId="s" fill={C[0]} />
            <Bar dataKey="q" name="Unmarried 18–45 (Q)" stackId="s" fill={C[1]} radius={[0, 6, 6, 0]}><LabelList dataKey="total" position="right" formatter={(v) => num(v)} style={{ fontSize: 13, fontWeight: 700, fill: '#1b2433' }} /></Bar>
          </BarChart></ResponsiveContainer>
        </div>
      </Card>
      <div style={{ height: 16 }} />
      <Card title="Report table" sub="जिलावार पुत्रियों की संख्या">
        <div className="tablewrap"><table>
          <thead><tr><th>जिला / District</th><th className="right">0–18 वर्ष की पुत्रियाँ (P)</th><th className="right">18–45 वर्ष की अविवाहित पुत्रियाँ (Q)</th><th className="right">कुल पुत्रियाँ (P+Q)</th><th className="right">सर्वेक्षण प्रविष्टियाँ</th></tr></thead>
          <tbody>
            {[...d.rows].sort((a, b) => a.district.localeCompare(b.district)).map((r) => <tr key={r.id}><td><b>{r.district}</b></td><td className="right">{num(r.p)}</td><td className="right">{num(r.q)}</td><td className="right"><b>{num(r.total)}</b></td><td className="right">{num(r.entries)}</td></tr>)}
            <tr style={{ background: '#f1f5fa' }}><td><b>Grand Total</b></td><td className="right"><b>{num(t.p)}</b></td><td className="right"><b>{num(t.q)}</b></td><td className="right"><b>{num(t.total)}</b></td><td className="right"><b>{num(t.entries)}</b></td></tr>
          </tbody>
        </table></div>
      </Card>
    </>
  )
}

export default function Reports() {
  const { user, by } = useApp()
  const [tab, setTab] = useState('beneficiaries')
  const [f, setF] = useState({ district_id: '', from: '', to: '', exclude_dups: '' })
  const [data, setData] = useState({})
  const [err, setErr] = useState('')
  useEffect(() => { setErr(''); api('/reports/' + tab, { params: f }).then((r) => setData((p) => ({ ...p, [tab]: r }))).catch((e) => setErr(e.message)) }, [tab, f])
  const d = data[tab]
  const exportCsv = () => {
    if (tab === 'beneficiaries') saveCsv('district-wise-beneficiaries.csv', ['District', ...d.categories.map((c) => c.name), 'Total', 'Share %'], [...d.rows.map((r) => [r.district, ...d.categories.map((c) => r.counts[c.id]), r.total, r.share]), ['Grand total', ...d.categories.map((c) => d.totals.counts[c.id]), d.totals.total, 100]])
    else saveCsv('district-wise-daughters-pq.csv', ['District', 'Daughters 0-18 (P)', 'Unmarried daughters 18-45 (Q)', 'Total (P+Q)', 'Survey entries'], [...d.rows.map((r) => [r.district, r.p, r.q, r.total, r.entries]), ['Grand total', d.totals.p, d.totals.q, d.totals.total, d.totals.entries]])
  }
  return (
    <>
      <div className="page-h">
        <div><h1>Reports</h1><p>Department report formats as live charts · {user.role === 'COLLECTOR' ? user.district : 'all districts'}</p></div>
        <div className="row"><button className="btn" onClick={() => window.print()}><Printer size={16} />Print / PDF</button><button className="btn" disabled={!d} onClick={exportCsv}><Download size={16} />Export CSV</button></div>
      </div>
      <div className="tabs">
        <button className={tab === 'beneficiaries' ? 'on' : ''} onClick={() => setTab('beneficiaries')}>Beneficiaries by district &amp; category</button>
        <button className={tab === 'daughters' ? 'on' : ''} onClick={() => setTab('daughters')}>Daughters (P &amp; Q) by district</button>
      </div>
      <div className="filters">
        {user.role !== 'COLLECTOR' && <select value={f.district_id} onChange={(e) => setF({ ...f, district_id: e.target.value })}><option value="">All districts</option>{by('district').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <label className="row small muted">From <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="row small muted">To <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label className="row small" style={{ gap: 6, fontWeight: 600 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!f.exclude_dups} onChange={(e) => setF({ ...f, exclude_dups: e.target.checked ? '1' : '' })} />Exclude suspected duplicates</label>
      </div>
      {err ? <div className="notice bad">{err}</div> : !d ? <div className="empty">Loading report…</div> : tab === 'beneficiaries' ? <Beneficiaries d={d} /> : <Daughters d={d} />}
    </>
  )
}
