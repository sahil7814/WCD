import express from 'express'
import cors from 'cors'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { db, audit as auditRaw, tx } from './db.js'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { analyse, commitImport, rejectsCsv } from './importer.js'
import { templateXlsx } from './importTemplate.js'
import { buildXlsx } from './xlsxWriter.js'
import { protect, decrypt, blindIndex } from './aadhaarCrypto.js'
import { validateSubmission, passwordProblem, INCOME_BANDS } from './validate.js'

// Signing secret: env var, otherwise a random one generated once and stored (git-ignored) next to the DB
const SECRET = process.env.JWT_SECRET || (() => {
  const f = new URL('../.jwt-secret', import.meta.url)
  try { return fs.readFileSync(f, 'utf8').trim() } catch { const k = crypto.randomBytes(48).toString('hex'); fs.writeFileSync(f, k, { mode: 0o600 }); return k }
})()
const PORT = process.env.PORT || 5050
const app = express()
app.disable('x-powered-by')
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173').split(',')
app.use(cors({ origin: ORIGINS }))
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Strict-Transport-Security': 'max-age=31536000' })
  next()
})
app.use(express.json({ limit: '100kb' }))

// Simple in-memory rate limits (use a shared store such as Redis if you run several instances)
const hits = new Map()
function limited(key, max, windowMs) {
  const now = Date.now(); const h = (hits.get(key) || []).filter((t) => now - t < windowMs)
  hits.set(key, h)
  return h.length >= max ? Math.ceil((windowMs - (now - h[0])) / 60000) : 0
}
const record = (key) => hits.set(key, [...(hits.get(key) || []), Date.now()])
setInterval(() => { for (const [k, v] of hits) if (!v.length || Date.now() - v[v.length - 1] > 3600e3) hits.delete(k) }, 600e3).unref()
app.use('/api', (req, res, next) => { const w = limited('api|' + req.ip, 600, 60e3); if (w) return res.status(429).json({ message: 'Too many requests, slow down' }); record('api|' + req.ip); next() })

const MASTER_TYPES = {
  district: 'Districts', constituency: 'Assembly Constituencies', cdpo_block: 'CDPO Blocks',
  woman_category: 'Woman Categories', social_category: 'Social Categories', disability_type: 'Disability Types'
}
const ROLES = ['SUPERADMIN', 'ADMIN', 'COLLECTOR']
// every audit entry records who (user, role), what, and from which IP
const log = (req, action, entity, id, detail, meta) => auditRaw(req.user, action, entity, id, detail, meta, req.ip)
const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next)
const bad = (res, msg, errors, code = 422) => res.status(code).json({ message: msg, errors })
const publicUser = (u) => u && ({ id: u.id, full_name: u.full_name, email: u.email, phone: u.phone, designation: u.designation, role: u.role, district_id: u.district_id, active: !!u.active, must_change_password: !!u.must_change_password, last_login: u.last_login, created_at: u.created_at, district: u.district ?? undefined })

const auth = (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!token) return res.status(401).json({ message: 'Authentication required' })
  try {
    const { id, tv } = jwt.verify(token, SECRET, { algorithms: ['HS256'] })
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id)
    if (!u || !u.active || u.token_version !== tv) return res.status(401).json({ message: 'Session expired, please sign in again' })
    if (u.must_change_password && !req.originalUrl.startsWith('/api/auth/')) return res.status(403).json({ message: 'You must change your temporary password first', code: 'PASSWORD_CHANGE_REQUIRED' })
    req.user = u
    next()
  } catch { res.status(401).json({ message: 'Session expired, please sign in again' }) }
}
const allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'You do not have permission for this action' })

// ---------- auth ----------
app.post('/api/auth/login', wrap((req, res) => {
  const { email = '', password = '' } = req.body || {}
  const em = String(email).trim().toLowerCase()
  const kUser = 'login|' + em, kIp = 'loginip|' + req.ip
  const wait = Math.max(limited(kUser, 5, 15 * 60e3), limited(kIp, 30, 15 * 60e3))
  if (wait) return res.status(429).json({ message: `Too many failed attempts. Try again in ${wait} minute(s).` })
  const u = db.prepare('SELECT u.*, m.name district FROM users u LEFT JOIN masters m ON m.id=u.district_id WHERE u.email=?').get(em)
  // always run a hash comparison so response time does not reveal whether the account exists
  const ok = bcrypt.compareSync(String(password), u?.password_hash || '$2b$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvali')
  if (!u || !ok || !u.active) {
    record(kUser); record(kIp); auditRaw(u || null, 'LOGIN_FAILED', 'user', u?.id, em, null, req.ip)
    return res.status(401).json({ message: 'Invalid email or password, or account disabled' })
  }
  hits.delete(kUser)
  db.prepare("UPDATE users SET last_login=datetime('now') WHERE id=?").run(u.id)
  auditRaw(u, 'LOGIN', 'user', u.id, null, null, req.ip)
  res.json({ token: jwt.sign({ id: u.id, tv: u.token_version }, SECRET, { expiresIn: '8h', algorithm: 'HS256' }), user: publicUser(u) })
}))
app.get('/api/auth/me', auth, (req, res) => {
  const u = db.prepare('SELECT u.*, m.name district FROM users u LEFT JOIN masters m ON m.id=u.district_id WHERE u.id=?').get(req.user.id)
  res.json(publicUser(u))
})
app.post('/api/auth/change-password', auth, wrap((req, res) => {
  const { current_password = '', new_password = '' } = req.body || {}
  if (!bcrypt.compareSync(current_password, req.user.password_hash)) return bad(res, 'Current password is incorrect', { current_password: 'Incorrect' })
  const pwErr = passwordProblem(new_password)
  if (pwErr) return bad(res, pwErr, { new_password: pwErr })
  if (bcrypt.compareSync(new_password, req.user.password_hash)) return bad(res, 'New password must differ from the current one', { new_password: 'Must be different' })
  db.prepare('UPDATE users SET password_hash=?, must_change_password=0, token_version=token_version+1 WHERE id=?').run(bcrypt.hashSync(new_password, 12), req.user.id)
  log(req, 'CHANGE_PASSWORD', 'user', req.user.id)
  res.json({ ok: true, token: jwt.sign({ id: req.user.id, tv: req.user.token_version + 1 }, SECRET, { expiresIn: '8h', algorithm: 'HS256' }) })
}))

// ---------- masters ----------
const allMasters = () => db.prepare('SELECT * FROM masters ORDER BY type, sort, name').all()
app.get('/api/masters', auth, (req, res) => {
  const rows = allMasters()
  res.json({ types: MASTER_TYPES, items: req.user.role === 'SUPERADMIN' ? rows : rows.filter((m) => m.active) })
})
app.post('/api/masters', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const { type, name, name_hi = null, parent_id = null, target = null } = req.body || {}
  const errors = {}
  if (!MASTER_TYPES[type]) errors.type = 'Unknown master type'
  if (!String(name || '').trim()) errors.name = 'Name is required'
  const needsParent = type === 'constituency' || type === 'cdpo_block'
  if (needsParent && !db.prepare("SELECT 1 FROM masters WHERE id=? AND type='district'").get(parent_id)) errors.parent_id = 'Select a district'
  if (Object.keys(errors).length) return bad(res, 'Please fix the highlighted fields', errors)
  const dupe = db.prepare('SELECT 1 FROM masters WHERE type=? AND lower(name)=lower(?) AND IFNULL(parent_id,0)=IFNULL(?,0)').get(type, name.trim(), needsParent ? parent_id : null)
  if (dupe) return bad(res, 'An entry with this name already exists', { name: 'Already exists' }, 409)
  const sort = db.prepare('SELECT IFNULL(MAX(sort),0)+1 n FROM masters WHERE type=?').get(type).n
  const r = db.prepare('INSERT INTO masters(type,name,name_hi,parent_id,target,sort) VALUES (?,?,?,?,?,?)')
    .run(type, name.trim(), name_hi?.trim() || null, needsParent ? parent_id : null, type === 'district' && target ? Number(target) : null, sort)
  log(req, 'CREATE', 'master', r.lastInsertRowid, `${type}: ${name.trim()}`)
  res.status(201).json(db.prepare('SELECT * FROM masters WHERE id=?').get(r.lastInsertRowid))
}))
app.put('/api/masters/:id', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const m = db.prepare('SELECT * FROM masters WHERE id=?').get(req.params.id)
  if (!m) return res.status(404).json({ message: 'Not found' })
  const b = req.body || {}
  const name = b.name !== undefined ? String(b.name).trim() : m.name
  if (!name) return bad(res, 'Name is required', { name: 'Required' })
  const dupe = db.prepare('SELECT 1 FROM masters WHERE type=? AND lower(name)=lower(?) AND IFNULL(parent_id,0)=IFNULL(?,0) AND id<>?').get(m.type, name, m.parent_id, m.id)
  if (dupe) return bad(res, 'An entry with this name already exists', { name: 'Already exists' }, 409)
  db.prepare('UPDATE masters SET name=?, name_hi=?, target=?, active=? WHERE id=?')
    .run(name, b.name_hi !== undefined ? b.name_hi || null : m.name_hi, m.type === 'district' && b.target !== undefined ? (b.target ? Number(b.target) : null) : m.target, b.active !== undefined ? (b.active ? 1 : 0) : m.active, m.id)
  log(req, 'UPDATE', 'master', m.id, `${m.type}: ${m.name} → ${name}${b.active === false ? ' (deactivated)' : ''}`)
  res.json(db.prepare('SELECT * FROM masters WHERE id=?').get(m.id))
}))
app.delete('/api/masters/:id', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const m = db.prepare('SELECT * FROM masters WHERE id=?').get(req.params.id)
  if (!m) return res.status(404).json({ message: 'Not found' })
  const used = db.prepare(`SELECT
    (SELECT COUNT(*) FROM submissions WHERE ? IN (district_id,constituency_id,cdpo_block_id,social_category_id,woman_category_id,IFNULL(disability_type_id,-1))) s,
    (SELECT COUNT(*) FROM masters WHERE parent_id=?) c, (SELECT COUNT(*) FROM users WHERE district_id=?) u`).get(m.id, m.id, m.id)
  if (used.s || used.c || used.u) return bad(res, `Cannot delete: in use by ${used.s} submissions, ${used.c} child entries, ${used.u} users. Deactivate it instead.`, null, 409)
  db.prepare('DELETE FROM masters WHERE id=?').run(m.id)
  log(req, 'DELETE', 'master', m.id, `${m.type}: ${m.name}`)
  res.json({ ok: true })
}))

// ---------- users ----------
const userSelect = 'SELECT u.*, m.name district, (SELECT COUNT(*) FROM submissions s WHERE s.created_by=u.id) submissions FROM users u LEFT JOIN masters m ON m.id=u.district_id'
app.get('/api/users', auth, allow('SUPERADMIN'), (req, res) => {
  res.json(db.prepare(userSelect + ' ORDER BY u.role, u.full_name').all().map((u) => ({ ...publicUser(u), submissions: u.submissions })))
})
const userErrors = (b, id) => {
  const e = {}
  if (!String(b.full_name || '').trim()) e.full_name = 'Name is required'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(b.email || '').trim())) e.email = 'Enter a valid email'
  else if (db.prepare('SELECT 1 FROM users WHERE email=? AND id<>?').get(b.email.trim(), id ?? 0)) e.email = 'Email already in use'
  if (!ROLES.includes(b.role)) e.role = 'Select a role'
  if (b.role === 'COLLECTOR' && !db.prepare("SELECT 1 FROM masters WHERE id=? AND type='district'").get(b.district_id)) e.district_id = 'District is required for a District Collector'
  if (b.phone && !/^[6-9]\d{9}$/.test(b.phone)) e.phone = 'Enter a valid 10-digit mobile'
  return e
}
app.post('/api/users', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const b = req.body || {}
  const e = userErrors(b)
  const pwErr = passwordProblem(String(b.password || ''))
  if (pwErr) e.password = pwErr
  if (Object.keys(e).length) return bad(res, 'Please fix the highlighted fields', e)
  const r = db.prepare('INSERT INTO users(full_name,email,phone,designation,password_hash,role,district_id,must_change_password) VALUES (?,?,?,?,?,?,?,1)')
    .run(b.full_name.trim(), b.email.trim(), b.phone || null, b.designation?.trim() || null, bcrypt.hashSync(b.password, 12), b.role, b.role === 'COLLECTOR' ? b.district_id : null)
  log(req, 'CREATE', 'user', r.lastInsertRowid, `${b.email} as ${b.role}`)
  res.status(201).json(publicUser(db.prepare(userSelect + ' WHERE u.id=?').get(r.lastInsertRowid)))
}))
app.put('/api/users/:id', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id)
  if (!u) return res.status(404).json({ message: 'Not found' })
  const b = { ...u, ...req.body }
  const e = userErrors(b, u.id)
  if (u.id === req.user.id && (b.role !== u.role || b.active === false || b.active === 0)) e.role = 'You cannot change your own role or disable your own account'
  if (u.role === 'SUPERADMIN' && (b.role !== 'SUPERADMIN' || !b.active) && db.prepare("SELECT COUNT(*) c FROM users WHERE role='SUPERADMIN' AND active=1").get().c <= 1) e.role = 'At least one active Super Admin is required'
  if (Object.keys(e).length) return bad(res, 'Please fix the highlighted fields', e)
  db.prepare('UPDATE users SET full_name=?,email=?,phone=?,designation=?,role=?,district_id=?,active=?,token_version=token_version+CASE WHEN role<>? OR active<>? OR IFNULL(district_id,0)<>? THEN 1 ELSE 0 END WHERE id=?')
    .run(b.full_name.trim(), b.email.trim(), b.phone || null, b.designation?.trim() || null, b.role, b.role === 'COLLECTOR' ? b.district_id : null, b.active ? 1 : 0, b.role, b.active ? 1 : 0, b.role === 'COLLECTOR' ? b.district_id : 0, u.id)
  log(req, 'UPDATE', 'user', u.id, `${u.email}: role ${u.role}→${b.role}, active ${!!u.active}→${!!b.active}`)
  res.json(publicUser(db.prepare(userSelect + ' WHERE u.id=?').get(u.id)))
}))
app.post('/api/users/:id/reset-password', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id)
  if (!u) return res.status(404).json({ message: 'Not found' })
  const pw = String(req.body?.password || '')
  const err = passwordProblem(pw)
  if (err) return bad(res, err, { password: err })
  db.prepare('UPDATE users SET password_hash=?, must_change_password=1, token_version=token_version+1 WHERE id=?').run(bcrypt.hashSync(pw, 12), u.id)
  log(req, 'RESET_PASSWORD', 'user', u.id, u.email)
  res.json({ ok: true })
}))

// ---------- submissions ----------
const BASE = `SELECT s.*, d.name district, c.name constituency, b.name cdpo_block, wc.name woman_category, sc.name social_category, dt.name disability_type, u.full_name created_by_name, rv.full_name reviewed_by_name
FROM submissions s JOIN masters d ON d.id=s.district_id JOIN masters c ON c.id=s.constituency_id JOIN masters b ON b.id=s.cdpo_block_id
JOIN masters wc ON wc.id=s.woman_category_id JOIN masters sc ON sc.id=s.social_category_id LEFT JOIN masters dt ON dt.id=s.disability_type_id
JOIN users u ON u.id=s.created_by LEFT JOIN users rv ON rv.id=s.reviewed_by`
// Aadhaar is NEVER sent to the browser except through the explicit, audited reveal endpoint below.
const mask = (last4) => (last4 ? `XXXX XXXX ${String(last4).slice(-4)}` : '—') // takes the stored last-4 digits – the full number is never decrypted for display
const maskMobile = (m) => (m ? `XXXXXX${String(m).slice(-4)}` : '')
const shape = (row, user) => ({ ...row, id: row.uid, uid: undefined, has_aadhaar: !!row.aadhaar, aadhaar: mask(row.aadhaar_last4), aadhaar_masked: mask(row.aadhaar_last4), aadhaar_hash: undefined, aadhaar_last4: undefined, is_bpl: row.is_bpl == null ? null : !!row.is_bpl, flags: row.quality ? row.quality.split(',') : [] })
const scopeDistrict = (req) => (req.user.role === 'COLLECTOR' ? req.user.district_id : Number(req.query.district_id) || null)

function filters(req) {
  const w = [], p = []
  const dist = scopeDistrict(req)
  if (dist) { w.push('s.district_id=?'); p.push(dist) }
  const q = String(req.query.q || '').trim()
  if (q) {
    // Aadhaar can only be searched by exact 12-digit match (no partial lookups that could leak digits)
    if (/^\d{12}$/.test(q.replace(/\s/g, ''))) { w.push('s.aadhaar_hash=?'); p.push(blindIndex(q.replace(/\s/g, ''))) }
    else { w.push('(s.woman_name LIKE ? OR s.mobile LIKE ? OR s.ref_no LIKE ? OR s.anganwadi LIKE ?)'); const l = `%${q}%`; p.push(l, l, l, l) }
  }
  for (const [k, col] of [['status', 's.status'], ['woman_category_id', 's.woman_category_id'], ['social_category_id', 's.social_category_id'], ['cdpo_block_id', 's.cdpo_block_id'], ['created_by', 's.created_by'], ['source', 's.source']])
    if (req.query[k]) { w.push(`${col}=?`); p.push(req.query[k]) }
  if (req.query.from) { w.push('date(s.created_at)>=date(?)'); p.push(req.query.from) }
  if (req.query.to) { w.push('date(s.created_at)<=date(?)'); p.push(req.query.to) }
  if (req.query.exclude_dups === '1' || req.query.exclude_dups === 'true') w.push('s.is_duplicate=0')
  const ql = req.query.quality
  if (ql === 'duplicate') w.push('s.is_duplicate=1')
  else if (ql === 'issues') w.push("(s.quality IS NOT NULL AND s.quality<>'')")
  else if (ql === 'clean') w.push("(s.quality IS NULL OR s.quality='') AND s.is_duplicate=0")
  return { where: w.length ? ' WHERE ' + w.join(' AND ') : '', params: p }
}

app.get('/api/submissions', auth, wrap((req, res) => {
  const { where, params } = filters(req)
  const pageSize = Math.min(Number(req.query.page_size) || 15, 100)
  const page = Math.max(Number(req.query.page) || 1, 1)
  const total = db.prepare(`SELECT COUNT(*) c FROM submissions s${where}`).get(...params).c
  const rows = db.prepare(`${BASE}${where} ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize)
  res.json({ total, page, page_size: pageSize, rows: rows.map((r) => shape(r, req.user)) })
}))
// Shared by the CSV and Excel exports. Aadhaar is always masked in exports (mobile is masked for the read-only Admin role).
const EXPORT_COLS = [['ref_no', 'Reference'], ['woman_name', 'Name of Woman'], ['guardian_name', "Father's / Husband's Name"], ['aadhaar', 'Aadhaar (masked)'], ['mobile', 'Mobile'], ['woman_category', 'Woman Category'], ['social_category', 'Social Category'], ['is_bpl', 'BPL Family'], ['disability_type', 'Disability Type'], ['disability_range', 'Disability %'], ['district', 'District'], ['cdpo_block', 'CDPO Block'], ['constituency', 'Assembly Constituency'], ['gram_panchayat', 'Gram Panchayat / Urban Body'], ['village', 'Village'], ['post_office', 'Post Office'], ['anganwadi', 'Anganwadi Centre'], ['income_label', 'Annual Family Income'], ['daughters_0_18', 'Daughters 0-18'], ['unmarried_daughters_18_45', 'Unmarried Daughters 18-45'], ['sons_0_18', 'Sons 0-18'], ['unmarried_sons_18_27', 'Unmarried Sons 18-27'], ['status', 'Review Status'], ['dup_label', 'Suspected Duplicate'], ['flags_label', 'Data-quality Flags'], ['source_label', 'Source'], ['created_by_name', 'Collected By'], ['created_at', 'Submitted At (UTC)']]
function exportRows(req) {
  const { where, params } = filters(req)
  const rows = db.prepare(`${BASE}${where} ORDER BY s.created_at DESC, s.id DESC`).all(...params)
  return rows.map((r) => {
    const o = shape(r, req.user)
    o.is_bpl = o.is_bpl == null ? '' : o.is_bpl ? 'Yes' : 'No'
    o.income_label = INCOME_BANDS[o.income_band] || ''
    o.mobile = req.user.role === 'ADMIN' ? maskMobile(o.mobile) : o.mobile || ''
    o.dup_label = o.is_duplicate ? `Yes (of ${o.duplicate_of})` : 'No'
    o.flags_label = (o.flags || []).join('; ')
    o.source_label = o.source === 'IMPORT' ? 'Migrated from Google Form' : 'Portal entry'
    return o
  })
}
app.get('/api/submissions/export.csv', auth, allow('SUPERADMIN', 'ADMIN', 'COLLECTOR'), wrap((req, res) => {
  const rows = exportRows(req)
  const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s }
  const csv = [EXPORT_COLS.map((c) => c[1]).join(','), ...rows.map((o) => EXPORT_COLS.map(([k]) => esc(o[k])).join(','))].join('\n')
  log(req, 'EXPORT', 'submissions', null, `${rows.length} rows, CSV (Aadhaar masked)`, { format: 'csv', filters: req.query })
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', 'attachment; filename="wcd-survey-export.csv"')
  res.send('\ufeff' + csv)
}))
const NUMERIC = new Set(['daughters_0_18', 'unmarried_daughters_18_45', 'sons_0_18', 'unmarried_sons_18_27'])
app.get('/api/submissions/export.xlsx', auth, allow('SUPERADMIN', 'ADMIN', 'COLLECTOR'), wrap((req, res) => {
  const rows = exportRows(req)
  const safe = (v) => (typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v) // stop spreadsheet-formula injection
  const data = [EXPORT_COLS.map((c) => c[1]), ...rows.map((o) => EXPORT_COLS.map(([k]) => (NUMERIC.has(k) ? Number(o[k]) || 0 : safe(o[k] ?? ''))))]
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const info = [['WCD Himachal Pradesh – Survey data export'], ['Exported by', `${req.user.full_name} (${req.user.role})`], ['Exported at (UTC)', stamp], ['Records', rows.length],
    ['Filters applied', Object.entries(req.query).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ') || 'none (all records visible to this role)'],
    ['Note', 'Aadhaar numbers are masked in exports. Records flagged as suspected duplicates are included unless “Hide duplicates” was selected.']]
  const buf = buildXlsx([
    { name: 'Survey Data', rows: data, widths: [17, 26, 24, 18, 14, 24, 24, 10, 22, 14, 16, 18, 22, 22, 18, 16, 22, 24, 12, 14, 12, 14, 14, 18, 28, 24, 22, 20], filter: true },
    { name: 'About this export', rows: info, widths: [22, 90], headerRows: 1 }
  ])
  log(req, 'EXPORT', 'submissions', null, `${rows.length} rows, Excel (Aadhaar masked)`, { format: 'xlsx', filters: req.query })
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', `attachment; filename="wcd-survey-data-${stamp.slice(0, 10)}.xlsx"`)
  res.send(buf)
}))
app.get('/api/submissions/:id', auth, wrap((req, res) => {
  const row = db.prepare(`${BASE} WHERE s.uid=?`).get(req.params.id)
  if (!row || (req.user.role === 'COLLECTOR' && row.district_id !== req.user.district_id)) return res.status(404).json({ message: 'Record not found' })
  res.json(shape(row, req.user))
}))

// Explicit "reveal full Aadhaar": needs a stated purpose, is rate-limited, and is written to the audit log every time.
app.post('/api/submissions/:id/reveal-aadhaar', auth, allow('SUPERADMIN', 'COLLECTOR'), wrap((req, res) => {
  const row = db.prepare('SELECT id, uid, ref_no, aadhaar, district_id FROM submissions WHERE uid=?').get(req.params.id)
  if (!row || (req.user.role === 'COLLECTOR' && row.district_id !== req.user.district_id)) return res.status(404).json({ message: 'Record not found' })
  const reason = String(req.body?.reason || '').trim()
  if (reason.length < 5) return bad(res, 'State the purpose for viewing the full Aadhaar number (at least 5 characters)', { reason: 'Required' })
  const key = 'reveal|' + req.user.id
  const wait = limited(key, 40, 60 * 60e3)
  if (wait) return res.status(429).json({ message: `Aadhaar reveal limit reached (40 per hour). Try again in ${wait} minute(s).` })
  record(key)
  if (!row.aadhaar) return res.status(404).json({ message: 'No Aadhaar recorded for this entry' })
  log(req, 'VIEW_AADHAAR', 'submission', row.id, `${row.ref_no}: ${reason}`, { reason, ref_no: row.ref_no })
  const plain = decrypt(row.aadhaar)
  res.json({ aadhaar: plain, formatted: plain.replace(/(\d{4})(?=\d)/g, '$1 '), hide_after_seconds: 30 })
}))

// Change history of one record (field-level), from the audit log
app.get('/api/submissions/:id/history', auth, allow('SUPERADMIN', 'ADMIN'), wrap((req, res) => {
  const row = db.prepare('SELECT id, ref_no, created_at, created_by FROM submissions WHERE uid=?').get(req.params.id)
  if (!row) return res.status(404).json({ message: 'Record not found' })
  const rows = db.prepare("SELECT id, at, user_name, user_role, action, detail, meta, ip FROM audit_log WHERE entity='submission' AND entity_id=? ORDER BY id DESC").all(String(row.id))
    .filter((r) => r.action !== 'VIEW_AADHAAR' || req.user.role === 'SUPERADMIN')
    .map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }))
  res.json({ ref_no: row.ref_no, rows })
}))
const nextRef = () => { const n = db.prepare('SELECT IFNULL(MAX(id),0)+1 n FROM submissions').get().n; return `WCD-${new Date().getFullYear()}-${String(n).padStart(6, '0')}` }
const LABELS = { woman_name: 'Name of woman', guardian_name: "Father's / Husband's name", aadhaar: 'Aadhaar', mobile: 'Mobile', social_category_id: 'Social category', is_bpl: 'BPL family', woman_category_id: 'Woman category', disability_type_id: 'Disability type', disability_range: 'Disability %', village: 'Village', post_office: 'Post office', anganwadi: 'Anganwadi centre', gram_panchayat: 'Gram Panchayat', district_id: 'District', constituency_id: 'Assembly constituency', cdpo_block_id: 'CDPO block', income_band: 'Annual family income', daughters_0_18: 'Daughters 0–18', unmarried_daughters_18_45: 'Unmarried daughters 18–45', sons_0_18: 'Sons 0–18', unmarried_sons_18_27: 'Unmarried sons 18–27' }
function diffRecord(before, after) {
  const names = Object.fromEntries(allMasters().map((m) => [m.id, m.name]))
  const show = (k, v) => (v == null || v === '' ? '—' : k === 'mobile' ? maskMobile(v) : k.endsWith('_id') ? names[v] ?? v : k === 'is_bpl' ? (v ? 'Yes' : 'No') : k === 'income_band' ? INCOME_BANDS[v] : String(v))
  const out = []
  for (const k of Object.keys(LABELS)) if (k === 'aadhaar') { if (after.aadhaar && blindIndex(after.aadhaar) !== before.aadhaar_hash) out.push({ field: k, label: LABELS[k], from: mask(before.aadhaar_last4), to: mask(after.aadhaar.slice(-4)) }) } else if (k in after && String(before[k] ?? '') !== String(after[k] ?? '')) out.push({ field: k, label: LABELS[k], from: show(k, before[k]), to: show(k, after[k]) })
  return out
}
function save(req, res, existing) {
  const b = { ...req.body }
  if (req.user.role === 'COLLECTOR') b.district_id = req.user.district_id
  const { out, errors } = validateSubmission(b, allMasters(), { keepAadhaar: !!existing })
  if (Object.keys(errors).length) return bad(res, 'Please fix the highlighted fields', errors)
  if (out.aadhaar) {
    const dupe = db.prepare('SELECT id, ref_no FROM submissions WHERE aadhaar_hash=? AND id<>? LIMIT 1').get(blindIndex(out.aadhaar), existing?.id ?? 0)
    if (dupe) return bad(res, `This Aadhaar is already registered under ${dupe.ref_no}. Duplicate entries are not allowed.`, { aadhaar: 'Already registered' }, 409)
  }
  const plainOut = { ...out } // plain Aadhaar is used only for the change comparison; what gets stored is encrypted
  if (out.aadhaar) Object.assign(out, protect(out.aadhaar))
  const cols = Object.keys(out)
  if (existing) {
    const changes = diffRecord(existing, plainOut)
    if (!changes.length) return res.json(shape(db.prepare(`${BASE} WHERE s.id=?`).get(existing.id), req.user))
    db.prepare(`UPDATE submissions SET ${cols.map((c) => `${c}=?`).join(',')}, updated_at=datetime('now'), status=CASE WHEN status='REJECTED' THEN 'SUBMITTED' ELSE status END WHERE id=?`).run(...cols.map((c) => out[c]), existing.id)
    log(req, 'UPDATE', 'submission', existing.id, `${existing.ref_no}: ${changes.map((c) => c.label).join(', ')}`, { ref_no: existing.ref_no, changes })
    return res.json(shape(db.prepare(`${BASE} WHERE s.id=?`).get(existing.id), req.user))
  }
  const ref = nextRef()
  const r = db.prepare(`INSERT INTO submissions(uid,ref_no,created_by,${cols.join(',')}) VALUES (?,?,?,${cols.map(() => '?').join(',')})`).run(crypto.randomUUID(), ref, req.user.id, ...cols.map((c) => out[c]))
  log(req, 'CREATE', 'submission', r.lastInsertRowid, ref, { ref_no: ref })
  res.status(201).json(shape(db.prepare(`${BASE} WHERE s.id=?`).get(r.lastInsertRowid), req.user))
}
app.post('/api/submissions', auth, allow('SUPERADMIN', 'COLLECTOR'), wrap((req, res) => save(req, res, null)))
app.put('/api/submissions/:id', auth, allow('SUPERADMIN', 'COLLECTOR'), wrap((req, res) => {
  const ex = db.prepare('SELECT * FROM submissions WHERE uid=?').get(req.params.id)
  if (!ex || (req.user.role === 'COLLECTOR' && ex.district_id !== req.user.district_id)) return res.status(404).json({ message: 'Record not found' })
  save(req, res, ex)
}))
app.post('/api/submissions/:id/review', auth, allow('SUPERADMIN', 'ADMIN'), wrap((req, res) => {
  const { status, note = '' } = req.body || {}
  if (!['VERIFIED', 'REJECTED', 'SUBMITTED'].includes(status)) return bad(res, 'Invalid status', { status: 'Invalid' })
  if (status === 'REJECTED' && !String(note).trim()) return bad(res, 'A reason is required to reject a record', { note: 'Required' })
  const ex = db.prepare('SELECT * FROM submissions WHERE uid=?').get(req.params.id)
  if (!ex) return res.status(404).json({ message: 'Record not found' })
  db.prepare("UPDATE submissions SET status=?, review_note=?, reviewed_by=?, reviewed_at=datetime('now') WHERE id=?").run(status, note.trim() || null, req.user.id, ex.id)
  log(req, status, 'submission', ex.id, `${ex.ref_no}${note ? ': ' + note : ''}`, { ref_no: ex.ref_no, from: ex.status, to: status, note: note || null })
  res.json(shape(db.prepare(`${BASE} WHERE s.id=?`).get(ex.id), req.user))
}))
app.delete('/api/submissions/:id', auth, allow('SUPERADMIN'), wrap((req, res) => {
  const ex = db.prepare('SELECT * FROM submissions WHERE uid=?').get(req.params.id)
  if (!ex) return res.status(404).json({ message: 'Record not found' })
  db.prepare('DELETE FROM submissions WHERE id=?').run(ex.id)
  log(req, 'DELETE', 'submission', ex.id, ex.ref_no, { ref_no: ex.ref_no, woman_name: ex.woman_name, aadhaar: mask(ex.aadhaar_last4), district_id: ex.district_id })
  res.json({ ok: true })
}))

// ---------- dashboard ----------
app.get('/api/dashboard', auth, wrap((req, res) => {
  const { where, params } = filters({ ...req, query: { district_id: req.query.district_id, from: req.query.from, to: req.query.to, exclude_dups: req.query.exclude_dups }, user: req.user })
  const q = (sql, ...extra) => db.prepare(sql).all(...params, ...extra)
  const one = (sql) => db.prepare(sql).get(...params)
  const FROM = `FROM submissions s${where}`
  const kpi = one(`SELECT COUNT(*) total, SUM(date(s.created_at)=date('now')) today, SUM(date(s.created_at)>=date('now','-6 day')) last7,
    SUM(status='VERIFIED') verified, SUM(status='SUBMITTED') pending, SUM(status='REJECTED') rejected,
    SUM(income_band='UPTO_1L') upto1l, SUM(is_bpl=1) bpl, SUM(disability_type_id IN (SELECT id FROM masters WHERE type='disability_type' AND name<>'No Disability')) disabled, SUM(is_duplicate) duplicates, SUM(quality IS NOT NULL AND quality<>'') flagged,
    SUM(daughters_0_18+sons_0_18+unmarried_daughters_18_45+unmarried_sons_18_27) dependents ${FROM}`)
  const counts = Object.fromEntries(q(`SELECT s.district_id id, COUNT(*) c, SUM(s.status='VERIFIED') v ${FROM} GROUP BY s.district_id`).map((r) => [r.id, r]))
  const byDistrict = db.prepare("SELECT id, name, target FROM masters WHERE type='district' ORDER BY sort").all()
    .filter((d) => !scopeDistrict(req) || d.id === scopeDistrict(req))
    .map((d) => ({ ...d, count: counts[d.id]?.c ?? 0, verified: counts[d.id]?.v ?? 0 })).sort((x, y) => y.count - x.count)
  const grp = (join, col) => q(`SELECT m.name name, COUNT(*) value FROM submissions s JOIN masters m ON m.id=s.${col}${where} GROUP BY m.id ORDER BY value DESC`)
  const incomeBands = q(`SELECT CASE income_band WHEN 'UPTO_1L' THEN 'Up to ₹1 lakh' ELSE '₹1–2 lakh' END name, COUNT(*) value, income_band o ${FROM} GROUP BY income_band ORDER BY o DESC`)
  const days = Number(req.query.days) || 30
  const raw = Object.fromEntries(db.prepare(`SELECT date(s.created_at) d, COUNT(*) c ${FROM}${where ? ' AND' : ' WHERE'} date(s.created_at)>=date('now',?) GROUP BY d`)
    .all(...params, `-${days - 1} day`).map((r) => [r.d, r.c]))
  const trend = []
  for (let i = days - 1; i >= 0; i--) { const dt = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10); trend.push({ date: dt, value: raw[dt] || 0 }) }
  const blocks = q(`SELECT b.name name, COUNT(*) value FROM submissions s JOIN masters b ON b.id=s.cdpo_block_id${where} GROUP BY b.id ORDER BY value DESC LIMIT 8`)
  const collectors = q(`SELECT u.full_name name, d.name district, COUNT(*) value FROM submissions s JOIN users u ON u.id=s.created_by JOIN masters d ON d.id=s.district_id${where} GROUP BY u.id ORDER BY value DESC LIMIT 5`)
  const recent = db.prepare(`${BASE}${where} ORDER BY s.created_at DESC, s.id DESC LIMIT 7`).all(...params).map((r) => shape(r, req.user))
  res.json({
    scope: req.user.role === 'COLLECTOR' ? 'district' : 'state',
    kpi: Object.fromEntries(Object.entries(kpi).map(([k, v]) => [k, v ?? 0])),
    byDistrict, womanCategory: grp('m', 'woman_category_id'), socialCategory: grp('m', 'social_category_id'),
    disability: q(`SELECT m.name name, COUNT(*) value FROM submissions s JOIN masters m ON m.id=s.disability_type_id${where ? where + ' AND' : ' WHERE'} m.name<>'No Disability' GROUP BY m.id ORDER BY value DESC`),
    bpl: [{ name: 'BPL', value: kpi.bpl ?? 0 }, { name: 'Non-BPL', value: (kpi.total ?? 0) - (kpi.bpl ?? 0) }],
    incomeBands, trend, blocks, collectors, recent
  })
}))

// ---------- reports (department formats) ----------
const reportDistricts = (req) => db.prepare("SELECT id, name FROM masters WHERE type='district' AND (active=1 OR id IN (SELECT district_id FROM submissions)) ORDER BY active DESC, name").all().filter((d) => !scopeDistrict(req) || d.id === scopeDistrict(req))
app.get('/api/reports/beneficiaries', auth, wrap((req, res) => {
  const { where, params } = filters({ ...req, query: { district_id: req.query.district_id, from: req.query.from, to: req.query.to, exclude_dups: req.query.exclude_dups }, user: req.user })
  const categories = db.prepare("SELECT id, name, name_hi FROM masters WHERE type='woman_category' AND active=1 ORDER BY sort").all()
  const cell = {}
  for (const r of db.prepare(`SELECT s.district_id d, s.woman_category_id c, COUNT(*) n FROM submissions s${where} GROUP BY 1,2`).all(...params)) (cell[r.d] ||= {})[r.c] = r.n
  const grand = Object.values(cell).reduce((t, o) => t + Object.values(o).reduce((a, b) => a + b, 0), 0)
  const rows = reportDistricts(req).map((d) => {
    const counts = Object.fromEntries(categories.map((c) => [c.id, cell[d.id]?.[c.id] || 0]))
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    return { id: d.id, district: d.name, counts, total, share: grand ? +((total / grand) * 100).toFixed(2) : 0 }
  }).sort((a, b) => b.total - a.total)
  const totals = { counts: Object.fromEntries(categories.map((c) => [c.id, rows.reduce((t, r) => t + r.counts[c.id], 0)])), total: grand }
  res.json({ categories, rows, totals })
}))
app.get('/api/reports/daughters', auth, wrap((req, res) => {
  const { where, params } = filters({ ...req, query: { district_id: req.query.district_id, from: req.query.from, to: req.query.to, exclude_dups: req.query.exclude_dups }, user: req.user })
  const agg = Object.fromEntries(db.prepare(`SELECT s.district_id d, SUM(daughters_0_18) p, SUM(unmarried_daughters_18_45) q, COUNT(*) n FROM submissions s${where} GROUP BY 1`).all(...params).map((r) => [r.d, r]))
  const rows = reportDistricts(req).map((d) => { const a = agg[d.id] || {}; const p = a.p || 0, q = a.q || 0; return { id: d.id, district: d.name, p, q, total: p + q, entries: a.n || 0 } })
  const t = rows.reduce((o, r) => ({ p: o.p + r.p, q: o.q + r.q, total: o.total + r.total, entries: o.entries + r.entries }), { p: 0, q: 0, total: 0, entries: 0 })
  res.json({ rows, totals: t })
}))

// ---------- Excel (Google Form) import – Super Admin only ----------
// Two steps: upload → preview (nothing written), then commit. Safe to repeat: rows are matched by Excel row number.
app.get('/api/import/template.xlsx', auth, allow('SUPERADMIN'), (req, res) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.setHeader('Content-Disposition', 'attachment; filename="WCD-survey-import-template.xlsx"')
  res.send(templateXlsx())
})
let pending = null // { id, at, analysis, user }
const rawXlsx = express.raw({ type: () => true, limit: '120mb' })
app.post('/api/import/preview', auth, allow('SUPERADMIN'), rawXlsx, wrap((req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return bad(res, 'Choose an .xlsx file to upload', null, 400)
  let analysis
  try { analysis = analyse(req.body, String(req.query.filename || 'upload.xlsx').slice(0, 200)) } catch (e) { return bad(res, e.message || 'Could not read the Excel file', null, e.status || 422) }
  pending = { id: crypto.randomUUID(), at: Date.now(), analysis, userId: req.user.id }
  log(req, 'IMPORT_PREVIEW', 'submissions', null, `${analysis.summary.file}: ${analysis.summary.importable} importable, ${analysis.summary.rejected} rejected`)
  res.json({ importId: pending.id, summary: analysis.summary })
}))
app.post('/api/import/:id/commit', auth, allow('SUPERADMIN'), wrap((req, res) => {
  if (!pending || pending.id !== req.params.id || pending.userId !== req.user.id || Date.now() - pending.at > 60 * 60e3) return bad(res, 'This preview has expired. Upload the file again.', null, 410)
  const autoCreateMin = Math.max(0, Math.min(Number(req.body?.autoCreateMin) || 0, 100000))
  const result = commitImport(pending.analysis, req.user, { autoCreateMin, refresh: !!req.body?.refresh })
  const rejects = pending.analysis.rejects
  pending = rejects.length ? { ...pending, committed: true } : null
  res.json({ result, rejected: rejects.length })
}))
app.get('/api/import/:id/rejects.csv', auth, allow('SUPERADMIN'), (req, res) => {
  if (!pending || pending.id !== req.params.id) return res.status(404).json({ message: 'Nothing to download' })
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="rejected-rows.csv"')
  res.send(rejectsCsv(pending.analysis.rejects))
})

app.get('/api/audit', auth, allow('SUPERADMIN'), (req, res) => {
  const pageSize = 25, page = Math.max(Number(req.query.page) || 1, 1)
  const q = String(req.query.q || '').trim(), action = String(req.query.action || '')
  const w = [], p = []
  if (q) { w.push('(user_name LIKE ? OR action LIKE ? OR detail LIKE ? OR entity LIKE ? OR ip LIKE ?)'); p.push(...Array(5).fill(`%${q}%`)) }
  if (action === 'EDITS') w.push("action IN ('UPDATE','CREATE','DELETE','VERIFIED','REJECTED') AND entity='submission'")
  else if (action) { w.push('action=?'); p.push(action) }
  if (req.query.from) { w.push('date(at)>=date(?)'); p.push(req.query.from) }
  if (req.query.to) { w.push('date(at)<=date(?)'); p.push(req.query.to) }
  const where = w.length ? 'WHERE ' + w.join(' AND ') : ''
  res.json({
    total: db.prepare(`SELECT COUNT(*) c FROM audit_log ${where}`).get(...p).c, page, page_size: pageSize,
    rows: db.prepare(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...p, pageSize, (page - 1) * pageSize).map((r) => ({ ...r, meta: r.meta ? JSON.parse(r.meta) : null }))
  })
})
// Who has viewed full Aadhaar numbers (per user), for oversight
app.get('/api/audit/aadhaar-access', auth, allow('SUPERADMIN'), (req, res) => {
  res.json({
    byUser: db.prepare("SELECT user_name, user_role, COUNT(*) views, COUNT(DISTINCT entity_id) records, MAX(at) last_at FROM audit_log WHERE action='VIEW_AADHAAR' GROUP BY user_id ORDER BY views DESC").all(),
    total: db.prepare("SELECT COUNT(*) c FROM audit_log WHERE action='VIEW_AADHAAR'").get().c
  })
})

app.use('/api', (req, res) => res.status(404).json({ message: 'Not found' }))
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ message: 'Unexpected server error' }) })
app.listen(PORT, () => console.log(`WCD API on http://localhost:${PORT}`))
