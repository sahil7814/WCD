import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, UploadCloud } from 'lucide-react'
import { ApiError, getToken } from '../api.js'
import { api } from '../api.js'
import { useApp } from '../auth.jsx'
import { FLAG_LABEL, num } from '../ui.jsx'

async function upload(file) {
  const res = await fetch('/api/import/preview?filename=' + encodeURIComponent(file.name), { method: 'POST', headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/octet-stream' }, body: file })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.message || 'Upload failed', res.status)
  return data
}

export default function Import() {
  const { notify, loadMasters } = useApp()
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [prev, setPrev] = useState(null)
  const [err, setErr] = useState('')
  const [autoMin, setAutoMin] = useState(25)
  const [auto, setAuto] = useState(true)
  const [done, setDone] = useState(null)

  const analyse = async () => {
    setBusy(true); setErr(''); setPrev(null); setDone(null)
    try { setPrev(await upload(file)) } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const commit = async () => {
    if (!confirm(`Import ${num(prev.summary.importable - prev.summary.alreadyImported)} new records into the portal? Existing records are never overwritten.`)) return
    setBusy(true); setErr('')
    try { const r = await api(`/import/${prev.importId}/commit`, { method: 'POST', body: { autoCreateMin: auto ? Number(autoMin) : 0 } }); setDone(r); await loadMasters(); notify('Import completed') } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const getTemplate = async () => {
    const res = await fetch('/api/import/template.xlsx', { headers: { Authorization: `Bearer ${getToken()}` } })
    if (!res.ok) return notify('Could not download the template', 'err')
    const url = URL.createObjectURL(await res.blob()); Object.assign(document.createElement('a'), { href: url, download: 'WCD-survey-import-template.xlsx' }).click(); URL.revokeObjectURL(url)
  }
  const dl = async () => {
    const res = await fetch(`/api/import/${prev.importId}/rejects.csv`, { headers: { Authorization: `Bearer ${getToken()}` } })
    const url = URL.createObjectURL(await res.blob()); Object.assign(document.createElement('a'), { href: url, download: 'rejected-rows.csv' }).click(); URL.revokeObjectURL(url)
  }
  const s = prev?.summary
  return (
    <>
      <div className="page-h"><div><h1>Import survey data from Excel</h1><p>Migrate the Google Form responses (.xlsx export). Nothing is written until you review the preview and confirm.</p></div></div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="row wrap" style={{ gap: 16 }}>
          <label className="btn" style={{ cursor: 'pointer' }}><UploadCloud size={16} />{file ? 'Change file' : 'Choose .xlsx file'}<input type="file" accept=".xlsx" hidden onChange={(e) => { setFile(e.target.files[0] || null); setPrev(null); setDone(null); setErr('') }} /></label>
          {file && <span className="row" style={{ gap: 8 }}><FileSpreadsheet size={18} />{file.name} <span className="muted small">({(file.size / 1048576).toFixed(1)} MB)</span></span>}
          <button className="btn" onClick={getTemplate}><Download size={16} />Download Excel template</button>
          <button className="btn primary" disabled={!file || busy} onClick={analyse}>{busy && !prev ? 'Analysing… (about 10 seconds)' : 'Analyse file'}</button>
        </div>
        <p className="hint" style={{ marginBottom: 0 }}>Use the Google Form export as it is, or fill in the Excel template (same column headings, sample rows and an Instructions sheet listing every accepted value). Expects the “Form Responses 1” sheet. Safe to repeat: each Excel row becomes record <b>GF-<i>row number</i></b>, so importing the same file twice never creates duplicates.</p>
      </div>
      {err && <div className="notice bad" style={{ marginBottom: 16 }}>{err}</div>}

      {s && !done && (
        <>
          <div className="grid g4" style={{ marginBottom: 16 }}>
            <div className="card" style={{ borderTop: '4px solid #1d5a96' }}><div className="muted">Rows in file</div><div style={{ fontSize: 30, fontWeight: 800 }}>{num(s.totalRows)}</div></div>
            <div className="card" style={{ borderTop: '4px solid #157f5b' }}><div className="muted">Will be imported</div><div style={{ fontSize: 30, fontWeight: 800 }}>{num(s.importable - s.alreadyImported)}</div><div className="small muted">{num(s.alreadyImported)} already in the portal</div></div>
            <div className="card" style={{ borderTop: '4px solid #e8832a' }}><div className="muted">Suspected duplicates</div><div style={{ fontSize: 30, fontWeight: 800 }}>{num(s.suspectedDuplicates)}</div><div className="small muted">imported but flagged (same Aadhaar)</div></div>
            <div className="card" style={{ borderTop: '4px solid #d1495b' }}><div className="muted">Rejected rows</div><div style={{ fontSize: 30, fontWeight: 800 }}>{num(s.rejected)}</div><div className="small muted">{Object.entries(s.rejectReasons).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'none'}</div></div>
          </div>

          <div className="grid g2" style={{ marginBottom: 16 }}>
            <div className="card"><h3>Rows per district</h3><div className="sub">How districts were resolved: {num(s.districtMethods.exact)} exact · {num(s.districtMethods.alias + s.districtMethods.fuzzy)} spelling corrected · {num(s.districtMethods.inferred)} inferred from constituency/block · {num(s.districtMethods.unclassified)} unclassified</div>
              <div className="tablewrap"><table><tbody>{s.perDistrict.map((d) => <tr key={d.name}><td><b>{d.name}</b></td><td className="right">{num(d.count)}</td></tr>)}</tbody></table></div></div>
            <div className="card"><h3>Data-quality flags that will be attached</h3><div className="sub">Records are never dropped for these – they are marked so they can be reviewed.</div>
              <div className="tablewrap"><table><tbody>{s.flags.map((f) => <tr key={f.flag}><td>{FLAG_LABEL[f.flag] || f.flag}</td><td className="right"><b>{num(f.count)}</b></td></tr>)}</tbody></table></div></div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <h3>Place names not found in the master lists</h3>
            <div className="sub">{num(s.unmappedBlock.rows)} rows have a CDPO block and {num(s.unmappedConstituency.rows)} rows an assembly constituency that is not in Master Data. Rows are kept either way (placed under “Other / Unmapped”).</div>
            <label className="row" style={{ gap: 10, marginBottom: 12, fontWeight: 600 }}><input type="checkbox" style={{ width: 'auto' }} checked={auto} onChange={(e) => setAuto(e.target.checked)} />Automatically add names that appear at least <input type="number" min="2" style={{ width: 80 }} value={autoMin} onChange={(e) => setAutoMin(e.target.value)} /> times as new master entries</label>
            <div className="grid g2">
              {[['CDPO blocks', s.unmappedBlock], ['Assembly constituencies', s.unmappedConstituency]].map(([t, u]) => (
                <div key={t}><b>{t}</b> <span className="muted small">({num(u.distinct)} distinct unmatched)</span>
                  <div className="tablewrap" style={{ marginTop: 8, maxHeight: 260 }}><table><thead><tr><th>District</th><th>As entered</th><th className="right">Rows</th></tr></thead><tbody>{u.top.slice(0, 15).map((x, i) => <tr key={i}><td>{x.district}</td><td>{x.value}</td><td className="right">{num(x.count)}</td></tr>)}</tbody></table></div></div>))}
            </div>
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <h3>Sample of converted records</h3>
            <div className="tablewrap"><table><thead><tr><th>Ref</th><th>Name</th><th>Aadhaar</th><th>District</th><th>Category</th><th>Income</th></tr></thead><tbody>{s.sample.map((r) => <tr key={r.ref_no}><td>{r.ref_no}</td><td>{r.woman_name}</td><td>{r.aadhaar}</td><td>{r.district}</td><td>{r.woman_category}</td><td>{r.income_band === 'UPTO_1L' ? 'Up to ₹1 lakh' : '₹1–2 lakh'}</td></tr>)}</tbody></table></div>
          </div>

          <div className="row wrap">
            <button className="btn ok" disabled={busy || !s.importable} onClick={commit}><CheckCircle2 size={16} />{busy ? 'Importing…' : `Import ${num(s.importable - s.alreadyImported)} records`}</button>
            {s.rejected > 0 && <button className="btn" onClick={dl}><Download size={16} />Download rejected rows ({s.rejected})</button>}
          </div>
        </>
      )}

      {done && (
        <div className="card" style={{ maxWidth: 640 }}>
          <h2 className="row" style={{ gap: 10, color: 'var(--ok)' }}><CheckCircle2 />Import completed</h2>
          <dl className="summary" style={{ marginTop: 14 }}>
            <div><dt>Records imported</dt><dd>{num(done.result.inserted)}</dd></div><div><dt>Already present (skipped)</dt><dd>{num(done.result.skippedExisting)}</dd></div>
            <div><dt>Flagged as duplicates</dt><dd>{num(done.result.duplicatesFlagged)}</dd></div><div><dt>New master entries created</dt><dd>{done.result.mastersCreated.block} CDPO blocks · {done.result.mastersCreated.constituency} constituencies</dd></div>
            <div><dt>Rejected (not imported)</dt><dd>{num(done.rejected)}</dd></div>
          </dl>
          <div className="notice"><AlertTriangle size={14} style={{ verticalAlign: -2 }} /> Imported records appear as “Pending review”. Use Survey Records → Data quality to work through flagged and duplicate entries. Every import is recorded in the Audit Log.</div>
          {done.rejected > 0 && <button className="btn" style={{ marginTop: 12 }} onClick={dl}><Download size={16} />Download rejected rows</button>}
        </div>
      )}
    </>
  )
}
