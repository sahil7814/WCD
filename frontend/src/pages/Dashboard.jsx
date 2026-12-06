import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Accessibility, CalendarDays, CheckCircle2, Clock, FileSpreadsheet, HeartHandshake, Users, Wallet, XCircle } from 'lucide-react'
import { api, download } from '../api.js'
import { useApp } from '../auth.jsx'
import { INCOME_BAND, StatusChip, dt, num } from '../ui.jsx'

const C = ['#1d5a96', '#e8832a', '#2a9d8f', '#8e5ea2', '#d1495b', '#b8962e', '#5c6b7a']
const axis = { fontSize: 13, fill: '#667085' }

function Kpi({ icon: I, label, value, sub, tone }) {
  return (
    <div className="card kpi">
      <div className="ico" style={tone ? { background: tone + '1f', color: tone } : null}><I size={22} /></div>
      <div><div className="v">{value}</div><div className="l">{label}</div>{sub && <div className="d muted">{sub}</div>}</div>
    </div>
  )
}
const Card = ({ title, sub, children, className = '' }) => <div className={`card ${className}`}><h3>{title}</h3><div className="sub">{sub}</div>{children}</div>

function Donut({ data }) {
  const total = data.reduce((s, d) => s + d.value, 0)
  return (
    <>
      <div style={{ height: 190, position: 'relative' }}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={80} paddingAngle={2} stroke="none">
              {data.map((d, i) => <Cell key={d.name} fill={C[i % C.length]} />)}
            </Pie>
            <Tooltip formatter={(v, n) => [`${num(v)} (${total ? Math.round((v / total) * 100) : 0}%)`, n]} />
          </PieChart>
        </ResponsiveContainer>
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', pointerEvents: 'none', textAlign: 'center' }}>
          <div><b style={{ fontSize: 20 }}>{num(total)}</b><div className="small muted">total</div></div>
        </div>
      </div>
      <div className="legend">{data.map((d, i) => <span key={d.name}><i style={{ background: C[i % C.length] }} />{d.name} · {total ? Math.round((d.value / total) * 100) : 0}%</span>)}</div>
    </>
  )
}
function HBar({ data, color = C[0], h }) {
  return (
    <div style={{ height: h || Math.max(160, data.length * 34) }}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ left: 8, right: 24 }}>
          <CartesianGrid horizontal={false} stroke="#eef1f6" />
          <XAxis type="number" tick={axis} allowDecimals={false} />
          <YAxis type="category" dataKey="name" width={130} tick={axis} />
          <Tooltip formatter={(v) => num(v)} cursor={{ fill: '#f3f6fa' }} />
          <Bar dataKey="value" fill={color} radius={[0, 5, 5, 0]} barSize={16} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

export default function Dashboard() {
  const { user, by } = useApp()
  const [f, setF] = useState({ district_id: '', from: '', to: '', days: 30, exclude_dups: '' })
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { setErr(''); api('/dashboard', { params: f }).then(setD).catch((e) => setErr(e.message)) }, [f])
  const isState = user.role !== 'COLLECTOR'
  if (err) return <div className="notice bad">{err}</div>
  if (!d) return <div className="empty">Loading dashboard…</div>
  const k = d.kpi
  const pct = (a, b) => (b ? Math.round((a / b) * 100) + '%' : '0%')
  const districtTotalTarget = d.byDistrict.reduce((s, x) => s + (x.target || 0), 0)

  return (
    <>
      <div className="page-h">
        <div>
          <h1>{isState ? 'State-wide Survey Dashboard' : `${user.district} District Dashboard`}</h1>
          <p>{isState ? 'Live progress of the eligible-women survey across Himachal Pradesh' : 'Progress of survey collection in your district'}</p>
        </div>
        <div className="row wrap">
          <button className="btn" onClick={() => download('/submissions/export.xlsx', f, 'wcd-survey-data.xlsx')}><FileSpreadsheet size={16} />Export all data (Excel)</button>
          {user.role !== 'COLLECTOR' ? null : <Link className="btn primary" to="/survey/new">+ New entry</Link>}
        </div>
      </div>

      <div className="filters">
        {isState && <select value={f.district_id} onChange={(e) => setF({ ...f, district_id: e.target.value })}><option value="">All districts</option>{by('district').map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
        <label className="row small muted">From <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="row small muted">To <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label className="row small" style={{ gap: 6, fontWeight: 600 }}><input type="checkbox" style={{ width: 'auto' }} checked={!!f.exclude_dups} onChange={(e) => setF({ ...f, exclude_dups: e.target.checked ? '1' : '' })} />Exclude suspected duplicates</label>
        {(f.district_id || f.from || f.to) && <button className="btn sm" onClick={() => setF({ ...f, district_id: '', from: '', to: '' })}>Clear filters</button>}
      </div>

      {(k.duplicates > 0 || k.flagged > 0) && <div className="notice warn" style={{ marginBottom: 16 }}><b>Data quality:</b> {num(k.duplicates)} suspected duplicate entries (same Aadhaar entered more than once) and {num(k.flagged)} records with at least one data-quality flag{f.exclude_dups ? ' — duplicates are currently excluded from every figure below' : ''}. Review them under Survey Records → “Data quality”.</div>}
      <div className="grid g4" style={{ marginBottom: 16 }}>
        <Kpi icon={Users} label="Women surveyed" value={num(k.total)} sub={districtTotalTarget ? `${((k.total / districtTotalTarget) * 100).toFixed(1)}% of ${num(districtTotalTarget)} target` : null} />
        <Kpi icon={CalendarDays} label="Entered today" value={num(k.today)} sub={`${num(k.last7)} in last 7 days`} tone="#2a9d8f" />
        <Kpi icon={CheckCircle2} label="Verified" value={num(k.verified)} sub={`${pct(k.verified, k.total)} of records`} tone="#157f5b" />
        <Kpi icon={Clock} label="Pending review" value={num(k.pending)} sub={`${num(k.rejected)} rejected`} tone="#e8832a" />
        <Kpi icon={Wallet} label="Family income up to ₹1 lakh" value={pct(k.upto1l, k.total)} sub={`${num(k.upto1l)} women · rest below ₹2 lakh`} tone="#8e5ea2" />
        <Kpi icon={HeartHandshake} label="BPL families" value={pct(k.bpl, k.total)} sub={`${num(k.bpl)} women`} tone="#d1495b" />
        <Kpi icon={Accessibility} label="Women with disability" value={num(k.disabled)} sub={pct(k.disabled, k.total) + ' of total'} tone="#b8962e" />
        <Kpi icon={XCircle} label="Dependent children" value={num(k.dependents)} sub="sons & daughters recorded" tone="#5c6b7a" />
      </div>

      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <Card title="Daily submissions" sub={`Last ${f.days} days`} className="">
          <div className="tabs" style={{ margin: '-4px 0 8px' }}>{[7, 30, 60].map((n) => <button key={n} className={f.days === n ? 'on' : ''} onClick={() => setF({ ...f, days: n })}>{n} days</button>)}</div>
          <div style={{ height: 250 }}>
            <ResponsiveContainer>
              <AreaChart data={d.trend} margin={{ left: -16, right: 8 }}>
                <defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C[0]} stopOpacity=".35" /><stop offset="100%" stopColor={C[0]} stopOpacity="0" /></linearGradient></defs>
                <CartesianGrid vertical={false} stroke="#eef1f6" />
                <XAxis dataKey="date" tick={axis} tickFormatter={(s) => s.slice(8) + '/' + s.slice(5, 7)} interval="preserveStartEnd" minTickGap={24} />
                <YAxis tick={axis} allowDecimals={false} />
                <Tooltip labelFormatter={(s) => new Date(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} formatter={(v) => [v, 'Submissions']} />
                <Area dataKey="value" stroke={C[0]} strokeWidth={2} fill="url(#tg)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card title="Woman category" sub="Widow, destitute, disabled, divorcee, abandoned, single"><Donut data={d.womanCategory} /></Card>
      </div>

      {isState && (
        <div className="grid g-main" style={{ marginBottom: 16 }}>
          <Card title="District-wise coverage" sub="Submissions against district target; verified share shown darker">
            <div className="tablewrap"><table>
              <thead><tr><th>District</th><th className="right">Surveyed</th><th className="right">Target</th><th style={{ width: '34%' }}>Progress</th><th className="right">Verified</th></tr></thead>
              <tbody>{d.byDistrict.map((x) => (
                <tr key={x.id}><td><b>{x.name}</b></td><td className="right">{num(x.count)}</td><td className="right muted">{x.target ? num(x.target) : '—'}</td>
                  <td><div className="row"><div className="bar grow"><i style={{ width: `${Math.min(100, x.target ? (x.count / x.target) * 100 : 0)}%` }} /></div><span className="small muted" style={{ width: 40 }}>{x.target ? ((x.count / x.target) * 100).toFixed(1) + '%' : ''}</span></div></td>
                  <td className="right">{x.count ? Math.round((x.verified / x.count) * 100) + '%' : '—'}</td></tr>))}</tbody>
            </table></div>
          </Card>
          <Card title="Social category" sub="Share of surveyed women"><Donut data={d.socialCategory} /></Card>
        </div>
      )}

      <div className="grid g3" style={{ marginBottom: 16 }}>
        <Card title="Family annual income" sub="Number of women per income band (as asked in the survey form)"><div style={{ height: 230 }}><ResponsiveContainer><BarChart data={d.incomeBands} margin={{ left: -16 }}><CartesianGrid vertical={false} stroke="#eef1f6" /><XAxis dataKey="name" tick={axis} /><YAxis tick={axis} allowDecimals={false} /><Tooltip formatter={(v) => num(v)} cursor={{ fill: '#f3f6fa' }} /><Bar dataKey="value" fill={C[1]} radius={[5, 5, 0, 0]} barSize={30} /></BarChart></ResponsiveContainer></div></Card>
        <Card title="BPL status" sub="Below Poverty Line families"><Donut data={d.bpl} /></Card>
        <Card title="Disability types" sub="Among women with disability (self/spouse)">{d.disability.length ? <HBar data={d.disability} color={C[3]} /> : <div className="empty">No disability records</div>}</Card>
      </div>

      <div className="grid g2" style={{ marginBottom: 16 }}>
        <Card title={f.district_id || !isState ? 'CDPO blocks' : 'Top CDPO blocks'} sub="Highest number of surveyed women"><HBar data={d.blocks} color={C[2]} /></Card>
        <Card title="Top data collectors" sub="By number of entries"><HBar data={d.collectors} color={C[0]} h={200} /></Card>
      </div>

      <Card title="Recent submissions" sub="Latest entries">
        <div className="tablewrap"><table>
          <thead><tr><th>Reference</th><th>Name</th><th>District</th><th>Category</th><th>Income</th><th>Status</th><th>Submitted</th></tr></thead>
          <tbody>{d.recent.map((r) => <tr key={r.id}><td>{r.ref_no}</td><td><b>{r.woman_name}</b></td><td>{r.district}</td><td>{r.woman_category}</td><td>{INCOME_BAND[r.income_band]}</td><td><StatusChip s={r.status} /></td><td className="muted">{dt(r.created_at)}</td></tr>)}</tbody>
        </table></div>
      </Card>
    </>
  )
}
