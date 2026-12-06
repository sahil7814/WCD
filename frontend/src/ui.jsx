import { useEffect, useState } from 'react'
import { Eye, EyeOff, ShieldAlert, X } from 'lucide-react'
import { api } from './api.js'
import { useApp } from './auth.jsx'

export const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN')
export const num = (n) => Number(n || 0).toLocaleString('en-IN')
export const dt = (s) => (s ? new Date(s.replace(' ', 'T') + 'Z').toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')
export const STATUS = { SUBMITTED: ['Pending review', 'warn'], VERIFIED: ['Verified', 'ok'], REJECTED: ['Rejected', 'bad'] }

export const INCOME_BAND = { UPTO_1L: 'Up to ₹1 lakh', UPTO_2L: '₹1 lakh – below ₹2 lakh' }
export const FLAG_LABEL = {
  DUPLICATE_AADHAAR: 'Duplicate Aadhaar', AADHAAR_CHECKSUM_FAIL: 'Aadhaar checksum fails', AADHAAR_BAD_LENGTH: 'Aadhaar wrong length', AADHAAR_MISSING: 'Aadhaar missing',
  MOBILE_INVALID: 'Mobile invalid', MOBILE_MISSING: 'Mobile missing', DISTRICT_INFERRED: 'District inferred from place', DISTRICT_CORRECTED: 'District spelling corrected',
  DISTRICT_UNCLASSIFIED: 'District unknown', DISTRICT_CONSTITUENCY_MISMATCH: 'District / constituency mismatch', CONSTITUENCY_UNMAPPED: 'Constituency not in master', CDPO_BLOCK_UNMAPPED: 'CDPO block not in master',
  DISABILITY_TYPE_MISSING: 'Disability type missing', DISABILITY_TYPE_UNCLEAR: 'Disability type unclear', BPL_BOTH_SELECTED: 'BPL: both answers ticked', MULTIPLE_SOCIAL_CATEGORIES: 'Multiple social categories ticked', NAME_MISSING: 'Name missing'
}

export const StatusChip = ({ s }) => <span className={`chip ${STATUS[s][1]}`}>{STATUS[s][0]}</span>

export function Field({ label, hi, error, hint, req, children, className = '' }) {
  return (
    <div className={`field ${error ? 'err' : ''} ${className}`}>
      <label>{label}{req && <span className="req"> *</span>}{hi && <small>{hi}</small>}</label>
      {children}
      {error ? <span className="errtxt">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  )
}

export function Modal({ title, onClose, children, drawer, footer }) {
  return (
    <div className={`overlay ${drawer ? '' : 'center'}`} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={drawer ? 'drawer' : 'modal'}>
        <div className="row spread" style={{ marginBottom: 16 }}>
          <h2 style={{ fontSize: 18 }}>{title}</h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        {children}
        {footer && <div className="row" style={{ justifyContent: 'flex-end', marginTop: 20 }}>{footer}</div>}
      </div>
    </div>
  )
}

export function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  return (
    <div className="pager">
      <span>{total ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${num(total)}` : 'No records'}</span>
      <div className="row">
        <button className="btn sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span>Page {page} / {pages}</span>
        <button className="btn sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  )
}

export function Radio({ value, onChange, options }) {
  return (
    <div className="seg">
      {options.map(([v, l]) => (
        <label key={String(v)} className={value === v ? 'on' : ''}>
          <input type="radio" checked={value === v} onChange={() => onChange(v)} />{l}
        </label>
      ))}
    </div>
  )
}

// Aadhaar is always shown masked. "Show" asks for a purpose, is written to the audit log, and re-masks itself after 30 s.
export function AadhaarReveal({ id, masked, canReveal = true }) {
  const { notify } = useApp()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [err, setErr] = useState('')
  const [shown, setShown] = useState(null) // { value, left }
  useEffect(() => {
    if (!shown) return
    if (shown.left <= 0) { setShown(null); return }
    const t = setTimeout(() => setShown((p) => p && { ...p, left: p.left - 1 }), 1000)
    return () => clearTimeout(t)
  }, [shown])
  useEffect(() => () => setShown(null), [id])
  const go = async () => {
    setErr('')
    try { const r = await api(`/submissions/${id}/reveal-aadhaar`, { method: 'POST', body: { reason } }); setShown({ value: r.formatted, left: r.hide_after_seconds }); setOpen(false); setReason('') }
    catch (e) { setErr(e.errors?.reason || e.message); if (e.status === 429) notify(e.message, 'err') }
  }
  return (
    <>
      <span className="row" style={{ gap: 8, display: 'inline-flex' }}>
        <b style={{ letterSpacing: '.04em', fontVariantNumeric: 'tabular-nums' }}>{shown ? shown.value : masked}</b>
        {shown ? <button type="button" className="btn sm" onClick={() => setShown(null)}><EyeOff size={14} />Hide ({shown.left}s)</button>
          : canReveal && masked !== '—' && <button type="button" className="btn sm" onClick={() => setOpen(true)}><Eye size={14} />Show</button>}
      </span>
      {open && (
        <Modal title="View full Aadhaar number" onClose={() => setOpen(false)} footer={<><button className="btn" onClick={() => setOpen(false)}>Cancel</button><button className="btn primary" onClick={go} disabled={reason.trim().length < 5}>Show for 30 seconds</button></>}>
          <div className="notice warn" style={{ marginBottom: 14 }}><ShieldAlert size={14} style={{ verticalAlign: -2 }} /> This access is recorded in the audit log with your name, the time and the purpose you enter.</div>
          <Field label="Purpose of viewing" req error={err} hint="For example: verifying identity at the Anganwadi centre">
            <input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus onKeyDown={(e) => e.key === 'Enter' && reason.trim().length >= 5 && go()} />
          </Field>
        </Modal>
      )}
    </>
  )
}
