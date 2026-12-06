// Google-Form (Excel) → portal migration. Two phases: analyse() builds a preview without touching the DB,
// commitImport() writes it. Nothing is silently dropped: bad values become data-quality flags, and rows that
// cannot be placed (no district / blank name …) go to a downloadable "rejected rows" list.
import bcrypt from 'bcryptjs'
import crypto from 'node:crypto'
import { db, tx, audit } from './db.js'
import { readXlsx } from './xlsxReader.js'
import { verhoeffValid } from './validate.js'
import { protect, blindIndex } from './aadhaarCrypto.js'

const DIST_ALIASES = {
  Bilaspur: ['bilaspur', 'बिलासपुर', 'bilaspurhp'],
  Chamba: ['chamba', 'चंबा', 'चम्बा', 'chambaa'],
  Hamirpur: ['hamirpur', 'हमीरपुर', 'himerpur', 'hamerbur', 'hamirpurhp', 'hmr'],
  Kangra: ['kangra', 'कांगडा', 'kangda', 'kanger', 'kagra', 'kagara', 'kagda', 'कागडा', 'काँगडा', 'dharamshala', 'धर्मशाला'],
  Kinnaur: ['kinnaur', 'किन्नौर', 'kinaur', 'reckong peo', 'recong peo'],
  Kullu: ['kullu', 'kulu', 'कुल्लू', 'कुलु', 'कुल्लु', 'कुलू', 'कल्लू', 'कुल्तू', 'kullo'],
  'Lahaul & Spiti': ['lahaul', 'lahul', 'spiti', 'लाहौल', 'स्पीति', 'lahaulspiti', 'lahaul and spiti', 'lahaul & spiti', 'l&s'],
  Mandi: ['mandi', 'मंडी', 'मण्डी', 'मडी', 'मंण्डी', 'msndhi', 'mandhi', 'mandy'],
  Shimla: ['shimla', 'शिमला', 'simla', 'shimlaa', 'शिमली', 'शिमल'],
  Sirmaur: ['sirmaur', 'sirmour', 'sirmor', 'simour', 'sirmoor', 'sarmour', 'sirmoer', 'siemour', 'sirmoue', 'सिरमौर', 'सिरमोर', 'sirmur', 'nahan', 'नाहन'],
  Solan: ['solan', 'सोलन', 'salon', 'solan hp'],
  Una: ['una', 'ऊना', 'oona', 'unaa']
}
const NO_DISABILITY = new Set(['', 'no', 'nil', 'nill', 'nhi', 'nahi', 'na', 'n/a', 'none', 'नहीं', 'नही', '0', '0.0', '-', 'no disability', 'not applicable', 'nahi hai', 'नहीं है', 'nai', 'nahin', 'no.', 'nil.', 'n.a', 'n.a.', 'not', 'null', 'zero', 'x'])
const DISABILITY_KEYWORDS = [
  ['Multiple Disabilities', /multi|बहु|more than one/],
  ['Visual Disability', /visual|blind|blaind|eye|eys|vision|drishti|दृष्टि|अंध|आँख|आंख|नेत्र/],
  ['Hearing Disability', /hearing|deaf|ear\b|श्रवण|बहरा|कान|बधिर/],
  ['Speech and Language Disability', /speech|dumb|dump|mute|mook|gung|language|वाक्|गूंग|बोल/],
  ['Intellectual Disability', /intellect|mental|mantal|mantly|mently|mandbuddhi|mansik|mind|बौद्धिक|मानसिक|मंद/],
  ['Locomotor Disability', /loco|phys|phis|sharirik|shaarik|ortho|leg|limb|arm|hand|foot|polio|poliyo|paraly|bed ?ridden|cerebral|handicap|apang|viklang|sharik|phycal|figical|fizi|lokomot|lame|pair|body|muscular|neurolog|chalne|शारिरिक|शरीरिक|शारीर|पैर|हाथ|चलन|शारीरिक|लंगड|अपंग|विकलांग|पोलियो/]
]
const UNCLASSIFIED = 'Unclassified (verify)'
const RANGES = ['10% to 20%', '20% to 40%', '40% to 60%', '60% to 80%', '80% to 100%']

const prep = (s) => String(s ?? '').normalize('NFC').replace(/\u093c/g, '').replace(/\u0901/g, '\u0902').replace(/\u200d|\u200c/g, '')
const stripNum = (s) => prep(s).replace(/[0-9]+([.,][0-9]+)?/g, ' ').replace(/[\/_.:;]+/g, ' ')
const norm = (s) => stripNum(s).toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z\u0900-\u097f ]+/g, ' ').replace(/\s+/g, ' ').trim()
const tokKey = (s) => norm(s).split(' ').filter(Boolean).sort().join(' ')
const compact = (s) => norm(s).replace(/ /g, '')
// Damerau-Levenshtein (a swap of two neighbouring letters counts as one edit: "shmila" ~ "shimla")
function lev(a, b) {
  const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n)
  const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 0; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c)
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
  }
  return d[m][n]
}
// Phonetic "skeleton": consonant sounds only, for Latin and Devanagari alike, so नाचन ~ Nachan and Drang ~ Darang
const DEV = { 'क': 'k', 'ख': 'k', 'ग': 'g', 'घ': 'g', 'ङ': 'n', 'च': 'C', 'छ': 'C', 'ज': 'j', 'झ': 'j', 'ञ': 'n', 'ट': 't', 'ठ': 't', 'ड': 'd', 'ढ': 'd', 'ण': 'n', 'त': 't', 'थ': 't', 'द': 'd', 'ध': 'd', 'न': 'n', 'प': 'p', 'फ': 'p', 'ब': 'b', 'भ': 'b', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 's', 'ष': 's', 'स': 's', 'ह': '', 'ं': 'n', 'ः': '', 'ळ': 'l' }
const skel = (s) => {
  let t = norm(s).replace(/ /g, '')
  if (/[\u0900-\u097f]/.test(t)) t = [...t].map((ch) => (ch in DEV ? DEV[ch] : /[a-z]/.test(ch) ? ch : '')).join('')
  else t = t.replace(/chh|ch/g, 'C').replace(/sh/g, 's').replace(/([kgdtbjp])h/g, '$1').replace(/ph/g, 'p').replace(/f/g, 'p').replace(/[wv]/g, 'v').replace(/[zj]/g, 'j').replace(/[qkc]/g, 'k').replace(/x/g, 'ks').replace(/h/g, '').replace(/[aeiouy]/g, '')
  return t.replace(/(.)\1+/g, '$1').replace(/[aeiou]/g, '')
}
const toInt = (x) => { if (x == null) return null; const s = String(x).trim().replace(/[,\s]/g, ''); if (!/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(s)) return null; const n = Number(s); return Number.isFinite(n) ? Math.round(n) : null }
const clean = (x) => { const s = String(x ?? '').replace(/\s+/g, ' ').trim(); return s || null }
const title = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase())

function excelDate(v) {
  const n = Number(v)
  let ms
  if (Number.isFinite(n) && n > 20000) ms = Math.round((n - 25569) * 864e5) // serial days (local sheet time = IST) → UTC epoch
  else { const t = Date.parse(String(v ?? '')); if (Number.isNaN(t)) return null; ms = t }
  return new Date(ms - 5.5 * 3600e3).toISOString().replace('T', ' ').slice(0, 19)
}

const COLS = {
  ts: (h) => /^timestamp/i.test(h),
  name: (h) => /Name of Woman/i.test(h),
  guardian: (h) => /Father/i.test(h),
  mobile: (h) => /Contact Number/i.test(h),
  woman_category: (h) => h.includes('महिला श्रेणी'),
  social: (h) => /^वर्ग/.test(h),
  disability: (h) => /specify the type of disability/i.test(h),
  dis_pct: (h) => /Percentage of Disability/i.test(h),
  village: (h) => /Name of Village/i.test(h),
  po: (h) => /Post Office/i.test(h),
  anganwadi: (h) => /Anganwadi/i.test(h),
  gp: (h) => /Gram Panchayat/i.test(h),
  district: (h) => /\(District\)/i.test(h),
  constituency: (h) => /Assembly Constituency/i.test(h),
  cdpo: (h) => /CDPO Block/i.test(h),
  income: (h) => /Total Annual Income/i.test(h),
  d0_18: (h) => /^0-18/.test(h) && h.includes('पुत्रियों'),
  d18_45: (h) => /^18-45/.test(h) && h.includes('पुत्रियों'),
  s0_18: (h) => /^0-18/.test(h) && h.includes('पुत्रों'),
  s18_27: (h) => /^18-27/.test(h) && h.includes('पुत्रों'),
  aadhaar: (h) => /Aadhaar/i.test(h),
  bpl: (h) => /BPL/i.test(h)
}
const REQUIRED = ['name', 'woman_category', 'social', 'district', 'income', 'aadhaar', 'mobile']

function loadMasters() {
  const all = db.prepare('SELECT * FROM masters').all()
  const byType = (t) => all.filter((m) => m.type === t)
  const districts = byType('district')
  const children = (type) => { const o = {}; for (const m of byType(type)) (o[m.parent_id] ||= []).push(m); return o }
  const geoIndex = (type) => { const idx = new Map(); for (const m of byType(type)) for (const k of [tokKey(m.name), compact(m.name), 'S:' + skel(m.name)]) { const set = idx.get(k) || new Set(); set.add(m.parent_id); idx.set(k, set) } return idx }
  return { all, districts, byName: Object.fromEntries(all.map((m) => [m.type + '|' + m.name.toLowerCase() + '|' + (m.parent_id ?? ''), m])), cons: children('constituency'), blocks: children('cdpo_block'), conIdx: geoIndex('constituency'), blkIdx: geoIndex('cdpo_block'), find: (type, name) => all.find((m) => m.type === type && m.name.toLowerCase() === name.toLowerCase()) }
}

function resolveDistrict(raw, con, blk, M) {
  const n = norm(raw), c = compact(raw)
  if (n) {
    for (const d of M.districts) { const al = DIST_ALIASES[d.name] || [norm(d.name)]; if (al.some((a) => norm(a) === n || compact(a) === c)) return { d, how: 'exact' } }
    for (const d of M.districts) { const al = DIST_ALIASES[d.name] || []; if (al.some((a) => norm(a).length >= 4 && n.includes(norm(a)))) return { d, how: 'alias' } }
    for (const d of M.districts) {
      const al = DIST_ALIASES[d.name] || []
      if (al.some((a) => { const ac = compact(a); const dev = /[\u0900-\u097f]/.test(ac); return ac.length >= (dev ? 3 : 4) && c.length >= (dev ? 3 : 4) && lev(ac, c) <= (ac.length >= 7 ? 2 : 1) })) return { d, how: 'fuzzy' }
    }
  }
  // placeholder / unusable district text (e.g. "Option 1") – infer it from the constituency or block name instead
  const cand = (idx, v) => { if (!v) return null; for (const k of [tokKey(v), compact(v), 'S:' + skel(v)]) { const s = idx.get(k); if (s && s.size === 1) return [...s][0] } return null }
  const ids = [cand(M.conIdx, con), cand(M.blkIdx, blk), cand(M.blkIdx, con), cand(M.conIdx, blk)].filter(Boolean)
  const uniq = [...new Set(ids)]
  if (uniq.length === 1) return { d: M.districts.find((x) => x.id === uniq[0]), how: 'inferred' }
  return null
}

function matchGeo(raw, list) {
  if (!raw || !list?.length) return null
  const t = tokKey(raw), c = compact(raw)
  if (!c) return null
  for (const m of list) if (tokKey(m.name) === t || compact(m.name) === c) return m
  let best = null, bd = 9
  for (const m of list) { const mc = compact(m.name); const d = lev(mc, c); const lim = Math.max(1, Math.floor(Math.min(mc.length, c.length) * 0.2)); if (d <= lim && d < bd) { best = m; bd = d } }
  if (best) return best
  const sk = skel(raw)
  if (sk.length >= 3) { const hits = list.filter((m) => skel(m.name) === sk); if (hits.length === 1) return hits[0] }
  for (const m of list) { const mc = compact(m.name); if (mc.length >= 5 && c.length >= 5 && (c.includes(mc) || mc.includes(c))) return m }
  return null
}

const NO_RE = /^(n0|no|non|nil+|nh?i|nahi|neh?i|nahin|nai|n\/a|na|n|o|0|none|not|null|x)(\b|$)/
const NOT_DISABILITY_WORDS = /^(widow|vidhva|vidhwa|विधवा|death|woman|women|female|husband death|late|dead)/
function classifyDisability(raw, womanCat) {
  const t = String(raw ?? '').trim().toLowerCase()
  const disCat = /disab/i.test(womanCat)
  if (NO_DISABILITY.has(t) || NO_RE.test(t) || NOT_DISABILITY_WORDS.test(t)) return { name: disCat ? null : 'No Disability', flag: disCat ? 'DISABILITY_TYPE_MISSING' : null }
  for (const [name, re] of DISABILITY_KEYWORDS) if (re.test(t)) return { name }
  if (/^(yes|yas|yeah|हां|हाँ|self|husband|specially|disab|handicap|divyang|दिव्यांग)/.test(t)) return { name: 'Other' }
  return { name: 'Other', flag: 'DISABILITY_TYPE_UNCLEAR' }
}
const WOMAN_MAP = [[/^widow/i, 'Widow'], [/^specially-abled woman/i, 'Woman with disability'], [/^abandoned/i, 'Abandoned / Single'], [/^in case husband/i, 'Husband with disability'], [/^divorcee/i, 'Divorcee'], [/^destitute/i, 'Destitute']]
const socialOf = (t) => /Scheduled Caste|अनुसूचित जाति/i.test(t) ? 'Scheduled Caste (SC)' : /Scheduled Tribe|अनुसूचित जनजाति/i.test(t) ? 'Scheduled Tribe (ST)' : /OBC|Backward|पिछड़ा/i.test(t) ? 'Other Backward Class (OBC)' : /General|सामान्य/i.test(t) ? 'General' : null

export function analyse(buffer, fileName = 'upload.xlsx') {
  const { rows, sheet } = readXlsx(buffer, { sheetName: 'Form Responses 1' })
  const header = rows[0] || []
  const col = {}
  for (const [k, fn] of Object.entries(COLS)) { const i = header.findIndex((h) => typeof h === 'string' && fn(h)); if (i >= 0) col[k] = i }
  const missing = REQUIRED.filter((k) => col[k] == null)
  if (missing.length) throw Object.assign(new Error(`This does not look like the survey-form export. Could not find column(s): ${missing.join(', ')}`), { status: 422 })

  const M = loadMasters()
  const woman = Object.fromEntries(M.all.filter((m) => m.type === 'woman_category').map((m) => [m.name, m]))
  const social = Object.fromEntries(M.all.filter((m) => m.type === 'social_category').map((m) => [m.name, m]))
  const dis = Object.fromEntries(M.all.filter((m) => m.type === 'disability_type').map((m) => [m.name, m]))
  const records = [], rejects = []
  const flagCount = {}, methods = { exact: 0, alias: 0, fuzzy: 0, inferred: 0 }, perDistrict = {}, unmapped = { constituency: new Map(), block: new Map() }
  const seenAadhaar = new Map()
  const reject = (rowNo, r, reason) => rejects.push({ rowNo, reason, name: clean(r[col.name]), district: clean(r[col.district]), constituency: clean(r[col.constituency]), block: clean(r[col.cdpo]) })
  const sample = []
  let empty = 0

  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || []; const rowNo = i + 1
    if (!r.some((v) => v != null && String(v).trim() !== '')) { empty++; continue }
    const get = (k) => (col[k] == null ? null : r[col[k]])
    const flags = []
    let name = clean(get('name'))
    if (!name) { name = '(Name not provided)'; flags.push('NAME_MISSING') }
    const rawDistrict = clean(get('district')), rawCon = clean(get('constituency')), rawBlk = clean(get('cdpo'))
    const dres = resolveDistrict(rawDistrict, rawCon, rawBlk, M)
    let d
    if (!dres) { d = { id: -1, name: UNCLASSIFIED }; methods.unclassified++; flags.push('DISTRICT_UNCLASSIFIED') }
    else { d = dres.d; methods[dres.how]++; if (dres.how !== 'exact') flags.push(dres.how === 'inferred' ? 'DISTRICT_INFERRED' : 'DISTRICT_CORRECTED') }
    const wRaw = String(get('woman_category') ?? '').trim()
    const wName = WOMAN_MAP.find(([re]) => re.test(wRaw))?.[1]
    if (!wName) { reject(rowNo, r, `Unrecognised woman category (${wRaw || 'blank'})`); continue }
    const socParts = String(get('social') ?? '').split(/,(?=\s*(?:सामान्य|अनुसूचित|अन्य))/).map(socialOf).filter(Boolean)
    if (!socParts.length) { reject(rowNo, r, 'Social category is blank'); continue }
    if (socParts.length > 1) flags.push('MULTIPLE_SOCIAL_CATEGORIES')
    const income = /1\s*लाख/.test(String(get('income'))) ? 'UPTO_1L' : /2\s*लाख/.test(String(get('income'))) ? 'UPTO_2L' : null
    if (!income) { reject(rowNo, r, 'Annual income is blank / unrecognised'); continue }
    const bplRaw = String(get('bpl') ?? '')
    const yes = /Yes|हाँ/.test(bplRaw), no = /No\b|नहीं/.test(bplRaw)
    if (yes && no) flags.push('BPL_BOTH_SELECTED')
    const is_bpl = yes && !no ? 1 : no && !yes ? 0 : null

    // numbers that Excel stored as floats (e.g. 9.69E11)
    const aN = toInt(get('aadhaar')); const aadhaar = aN == null ? null : String(aN)
    if (!aadhaar) flags.push('AADHAAR_MISSING')
    else if (!/^\d{12}$/.test(aadhaar)) flags.push('AADHAAR_BAD_LENGTH')
    else if (/^[01]/.test(aadhaar) || !verhoeffValid(aadhaar)) flags.push('AADHAAR_CHECKSUM_FAIL')
    const mN = toInt(get('mobile')); const mobile = mN == null ? null : String(mN)
    if (!mobile) flags.push('MOBILE_MISSING'); else if (!/^[6-9]\d{9}$/.test(mobile)) flags.push('MOBILE_INVALID')

    const dc = classifyDisability(get('disability'), wName)
    if (dc.flag) flags.push(dc.flag)
    const pctRaw = String(get('dis_pct') ?? '').replace(/\s+/g, ' ').trim()
    const range = dc.name && dc.name !== 'No Disability' ? RANGES.find((x) => x === pctRaw) || null : null

    // geography
    let con = d.id > 0 ? matchGeo(rawCon, M.cons[d.id]) : null, blk = d.id > 0 ? matchGeo(rawBlk, M.blocks[d.id]) : null
    if (!con) { flags.push('CONSTITUENCY_UNMAPPED'); if (rawCon) { const k = d.id + '|' + tokKey(rawCon); const e = unmapped.constituency.get(k) || { district: d.name, value: rawCon, count: 0 }; e.count++; unmapped.constituency.set(k, e) } }
    if (!blk) { flags.push('CDPO_BLOCK_UNMAPPED'); if (rawBlk) { const k = d.id + '|' + tokKey(rawBlk); const e = unmapped.block.get(k) || { district: d.name, value: rawBlk, count: 0 }; e.count++; unmapped.block.set(k, e) } }
    // district stated vs. place names disagree
    if (dres && dres.how !== 'inferred' && con == null && rawCon) { const s = M.conIdx.get(tokKey(rawCon)); if (s?.size === 1 && !s.has(d.id)) flags.push('DISTRICT_CONSTITUENCY_MISMATCH') }

    const ref = 'GF-' + String(rowNo).padStart(6, '0')
    let dupOf = null
    if (aadhaar && /^\d{12}$/.test(aadhaar)) { if (seenAadhaar.has(aadhaar)) { dupOf = seenAadhaar.get(aadhaar); flags.push('DUPLICATE_AADHAAR') } else seenAadhaar.set(aadhaar, ref) }
    const kid = (k) => { const m = /^\s*(\d)/.exec(String(get(k) ?? '')); return m ? Math.min(+m[1], 3) : 0 }
    const rec = {
      rowNo, ref_no: ref, woman_name: name, guardian_name: clean(get('guardian')), aadhaar, mobile,
      social_name: socParts[0], is_bpl, woman_name_cat: wName, dis_name: dc.name, disability_range: range,
      village: clean(get('village')), post_office: clean(get('po')), anganwadi: clean(get('anganwadi')), gram_panchayat: clean(get('gp')),
      district_id: d.id, district: d.name, constituency_id: con?.id ?? null, cdpo_block_id: blk?.id ?? null, income_band: income,
      daughters_0_18: kid('d0_18'), unmarried_daughters_18_45: kid('d18_45'), sons_0_18: kid('s0_18'), unmarried_sons_18_27: kid('s18_27'),
      created_at: excelDate(get('ts')), raw_district: rawDistrict, raw_constituency: rawCon, raw_cdpo_block: rawBlk,
      flags, is_duplicate: dupOf ? 1 : 0, duplicate_of: dupOf, wc: woman[wName]?.id, sc: social[socParts[0]]?.id, dt: dc.name ? dis[dc.name]?.id ?? null : null
    }
    records.push(rec)
    for (const f of flags) flagCount[f] = (flagCount[f] || 0) + 1
    perDistrict[d.name] = (perDistrict[d.name] || 0) + 1
    if (sample.length < 4) sample.push({ ref_no: ref, woman_name: name, aadhaar: aadhaar ? 'XXXX XXXX ' + aadhaar.slice(-4) : '—', district: d.name, woman_category: wName, income_band: income, flags })
  }

  const existing = new Set(db.prepare("SELECT ref_no FROM submissions WHERE source='IMPORT'").all().map((r) => r.ref_no))
  const rejectReasons = {}
  for (const r of rejects) { const k = r.reason.replace(/\(entered:.*\)|\(.*\)/g, '').trim(); rejectReasons[k] = (rejectReasons[k] || 0) + 1 }
  const top = (m) => [...m.values()].sort((a, b) => b.count - a.count)
  const summary = {
    file: fileName, sheet, totalRows: rows.length - 1 - empty, importable: records.length, rejected: rejects.length, rejectReasons,
    alreadyImported: records.filter((r) => existing.has(r.ref_no)).length,
    suspectedDuplicates: records.filter((r) => r.is_duplicate).length,
    districtMethods: methods, perDistrict: Object.entries(perDistrict).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
    flags: Object.entries(flagCount).sort((a, b) => b[1] - a[1]).map(([flag, count]) => ({ flag, count })),
    unmappedConstituency: { distinct: unmapped.constituency.size, rows: records.filter((r) => r.constituency_id == null).length, top: top(unmapped.constituency).slice(0, 30) },
    unmappedBlock: { distinct: unmapped.block.size, rows: records.filter((r) => r.cdpo_block_id == null).length, top: top(unmapped.block).slice(0, 30) },
    womanCategories: Object.entries(records.reduce((o, r) => ((o[r.woman_name_cat] = (o[r.woman_name_cat] || 0) + 1), o), {})).map(([name, count]) => ({ name, count })),
    sample
  }
  return { records, rejects, summary, unmapped }
}

export const rejectsCsv = (rejects) => {
  const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return '﻿' + [['Excel row', 'Reason', 'Name', 'District (as entered)', 'Constituency', 'CDPO block'], ...rejects.map((r) => [r.rowNo, r.reason, r.name, r.district, r.constituency, r.block])].map((r) => r.map(esc).join(',')).join('\n')
}

function systemUser() {
  let u = db.prepare("SELECT id FROM users WHERE email='legacy-import@system.local'").get()
  if (!u) u = { id: Number(db.prepare("INSERT INTO users(full_name,email,designation,password_hash,role,active) VALUES ('Google Form import (legacy)','legacy-import@system.local','System account – cannot sign in',?, 'ADMIN',0)").run(bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 10)).lastInsertRowid) }
  return u.id
}
function unmappedMaster(type, districtId) {
  const name = 'Other / Unmapped (verify)'
  const m = db.prepare('SELECT id FROM masters WHERE type=? AND name=? AND parent_id=?').get(type, name, districtId)
  if (m) return m.id
  return Number(db.prepare('INSERT INTO masters(type,name,name_hi,parent_id,sort) VALUES (?,?,?,?,9999)').run(type, name, null, districtId).lastInsertRowid)
}

// opts.autoCreateMin: create masters for place names that occur at least N times in the unmapped list (0 = off)
// opts.refresh: re-apply mapping/flags on rows imported earlier (only rows nobody has edited since)
export function commitImport(analysis, user, opts = {}) {
  const { records } = analysis
  const by = systemUser()
  let unclassifiedId = null
  const realDistrict = (id) => { if (id > 0) return id; if (!unclassifiedId) unclassifiedId = db.prepare("SELECT id FROM masters WHERE type='district' AND name=?").get(UNCLASSIFIED)?.id ?? Number(db.prepare("INSERT INTO masters(type,name,name_hi,active,sort) VALUES ('district',?,?,0,999)").run(UNCLASSIFIED, 'अवर्गीकृत').lastInsertRowid); return unclassifiedId }
  for (const r of records) if (r.district_id < 0) r.district_id = realDistrict(r.district_id)
  const created = { constituency: 0, block: 0 }
  if (opts.autoCreateMin > 0) {
    const groups = new Map()
    for (const r of records) for (const [k, idField, rawField, type] of [['c', 'constituency_id', 'raw_constituency', 'constituency'], ['b', 'cdpo_block_id', 'raw_cdpo_block', 'cdpo_block']]) {
      if (r[idField] != null || !r[rawField]) continue
      const key = `${type}|${r.district_id}|${tokKey(r[rawField])}`
      const g = groups.get(key) || { type, district_id: r.district_id, spellings: new Map(), recs: [], idField }
      g.spellings.set(r[rawField], (g.spellings.get(r[rawField]) || 0) + 1); g.recs.push(r); groups.set(key, g)
    }
    tx(() => {
      for (const g of groups.values()) {
        if (g.recs.length < opts.autoCreateMin || !tokKey([...g.spellings.keys()][0])) continue
        const best = [...g.spellings].sort((a, b) => b[1] - a[1])[0][0]
        const nm = /[a-z]/i.test(best) ? title(best.trim()) : best.trim()
        const exist = db.prepare('SELECT id FROM masters WHERE type=? AND parent_id=? AND lower(name)=lower(?)').get(g.type, g.district_id, nm)
        const id = exist?.id ?? Number(db.prepare('INSERT INTO masters(type,name,parent_id,sort) VALUES (?,?,?,(SELECT IFNULL(MAX(sort),0)+1 FROM masters WHERE type=?))').run(g.type, nm, g.district_id, g.type).lastInsertRowid)
        if (!exist) created[g.type === 'constituency' ? 'constituency' : 'block']++
        for (const r of g.recs) { r[g.idField] = id; r.flags = r.flags.filter((f) => f !== (g.type === 'constituency' ? 'CONSTITUENCY_UNMAPPED' : 'CDPO_BLOCK_UNMAPPED')) }
      }
    })
  }
  const ins = db.prepare(`INSERT INTO submissions(uid,ref_no,woman_name,guardian_name,aadhaar,aadhaar_hash,aadhaar_last4,mobile,social_category_id,is_bpl,woman_category_id,disability_type_id,disability_range,village,post_office,anganwadi,gram_panchayat,district_id,constituency_id,cdpo_block_id,income_band,daughters_0_18,unmarried_daughters_18_45,sons_0_18,unmarried_sons_18_27,status,created_by,created_at,updated_at,source,raw_district,raw_constituency,raw_cdpo_block,quality,is_duplicate,duplicate_of)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'SUBMITTED',?,?,?,'IMPORT',?,?,?,?,?,?)`)
  const upd = db.prepare("UPDATE submissions SET district_id=?,constituency_id=?,cdpo_block_id=?,quality=?,is_duplicate=?,duplicate_of=? WHERE ref_no=? AND source='IMPORT' AND updated_at=created_at")
  const exists = db.prepare('SELECT 1 FROM submissions WHERE ref_no=?')
  const formDup = db.prepare("SELECT ref_no FROM submissions WHERE aadhaar_hash=? AND source='FORM' LIMIT 1")
  const res = { inserted: 0, skippedExisting: 0, refreshed: 0, duplicatesFlagged: 0, flaggedAgainstPortal: 0 }
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19)
  const mid = { c: new Map(), b: new Map() }
  const geo = (type, did) => { const m = type === 'constituency' ? mid.c : mid.b; if (!m.has(did)) m.set(did, unmappedMaster(type, did)); return m.get(did) }
  tx(() => {
    for (const r of records) {
      const conId = r.constituency_id ?? geo('constituency', r.district_id), blkId = r.cdpo_block_id ?? geo('cdpo_block', r.district_id)
      let dupOf = r.duplicate_of, isDup = r.is_duplicate, flags = [...r.flags]
      if (!isDup && r.aadhaar) { const f = formDup.get(blindIndex(r.aadhaar)); if (f) { dupOf = f.ref_no; isDup = 1; flags.push('DUPLICATE_AADHAAR'); res.flaggedAgainstPortal++ } }
      const q = flags.join(',') || null
      if (exists.get(r.ref_no)) {
        if (opts.refresh) { const x = upd.run(r.district_id, conId, blkId, q, isDup, dupOf, r.ref_no); if (x.changes) res.refreshed++; else res.skippedExisting++ } else res.skippedExisting++
        continue
      }
      const pa = protect(r.aadhaar)
      ins.run(crypto.randomUUID(), r.ref_no, r.woman_name, r.guardian_name, pa.aadhaar, pa.aadhaar_hash, pa.aadhaar_last4, r.mobile, r.sc, r.is_bpl, r.wc, r.dt, r.disability_range, r.village, r.post_office, r.anganwadi, r.gram_panchayat, r.district_id, conId, blkId, r.income_band, r.daughters_0_18, r.unmarried_daughters_18_45, r.sons_0_18, r.unmarried_sons_18_27, by, r.created_at || now, r.created_at || now, r.raw_district, r.raw_constituency, r.raw_cdpo_block, q, isDup, dupOf)
      res.inserted++; if (isDup) res.duplicatesFlagged++
    }
  })
  res.mastersCreated = created
  audit(user, 'IMPORT', 'submissions', null, `Google Form import: ${res.inserted} inserted, ${res.skippedExisting} already present, ${res.refreshed} refreshed, ${analysis.rejects.length} rejected (${analysis.summary.file})`, { ...res, rejected: analysis.rejects.length, file: analysis.summary.file, options: opts })
  return res
}
