import bcrypt from 'bcryptjs'
import { db, tx, init, ensureUid, encryptExistingAadhaar } from './db.js'
import { verhoeffAppend } from './validate.js'
import { HP } from './hpData.js'
import crypto from 'node:crypto'
import fs from 'node:fs'

const reset = process.argv.includes('--reset')
const noDemo = process.argv.includes('--no-demo') // production: masters + accounts only, no synthetic records
if (reset) db.exec('PRAGMA foreign_keys=OFF; DROP TABLE IF EXISTS audit_log; DROP TABLE IF EXISTS submissions; DROP TABLE IF EXISTS users; DROP TABLE IF EXISTS masters; PRAGMA foreign_keys=ON;')
if (reset) init()

const have = db.prepare('SELECT COUNT(*) c FROM masters').get().c
if (have && !reset) { console.log('Already seeded. Use `npm run seed` to reset.'); process.exit(0) }

// deterministic RNG so the demo is repeatable
let seed = 20261206
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const pick = (a) => a[Math.floor(rnd() * a.length)]
const wpick = (pairs) => { let r = rnd() * pairs.reduce((s, p) => s + p[1], 0); for (const [v, w] of pairs) { if ((r -= w) < 0) return v } return pairs[0][0] }

const insM = db.prepare('INSERT INTO masters(type,name,name_hi,parent_id,target,sort) VALUES (?,?,?,?,?,?)')
const mid = (...a) => Number(insM.run(...a).lastInsertRowid)

const WOMAN = [['Abandoned / Single', 'परित्यक्ता / एकल महिला'], ['Destitute', 'निराश्रित'], ['Divorcee', 'तलाकशुदा'], ['Husband with disability', 'पति दिव्यांग'], ['Widow', 'विधवा'], ['Woman with disability', 'महिला दिव्यांग']]
const SOCIAL = [['General', 'सामान्य'], ['Scheduled Caste (SC)', 'अनुसूचित जाति'], ['Scheduled Tribe (ST)', 'अनुसूचित जनजाति'], ['Other Backward Class (OBC)', 'अन्य पिछड़ा वर्ग']]
const DIS = [['No Disability', 'कोई दिव्यांगता नहीं'], ['Visual Disability', 'दृष्टि बाधित'], ['Hearing Disability', 'श्रवण बाधित'], ['Speech and Language Disability', 'वाक् एवं भाषा'], ['Locomotor Disability', 'चलन दिव्यांगता'], ['Intellectual Disability', 'बौद्धिक दिव्यांगता'], ['Multiple Disabilities', 'बहु दिव्यांगता'], ['Other', 'अन्य']]
const HI = { Bilaspur: 'बिलासपुर', Chamba: 'चंबा', Hamirpur: 'हमीरपुर', Kangra: 'कांगड़ा', Kinnaur: 'किन्नौर', Kullu: 'कुल्लू', 'Lahaul & Spiti': 'लाहौल एवं स्पीति', Mandi: 'मंडी', Shimla: 'शिमला', Sirmaur: 'सिरमौर', Solan: 'सोलन', Una: 'ऊना' }
const TARGET = { Bilaspur: 70, Chamba: 110, Hamirpur: 90, Kangra: 250, Kinnaur: 28, Kullu: 85, 'Lahaul & Spiti': 18, Mandi: 180, Shimla: 125, Sirmaur: 85, Solan: 100, Una: 110 }

const ids = { district: {}, con: {}, blk: {}, woman: {}, social: {}, dis: {} }
tx(() => {
  WOMAN.forEach(([n, h], i) => (ids.woman[n] = mid('woman_category', n, h, null, null, i)))
  SOCIAL.forEach(([n, h], i) => (ids.social[n] = mid('social_category', n, h, null, null, i)))
  DIS.forEach(([n, h], i) => (ids.dis[n] = mid('disability_type', n, h, null, null, i)))
  Object.entries(HP).forEach(([d, v], i) => {
    const did = (ids.district[d] = mid('district', d, HI[d], null, TARGET[d], i))
    ids.con[d] = v.assemblyConstituencies.map((n, j) => mid('constituency', n, null, did, null, j))
    ids.blk[d] = v.developmentBlocks.map((n, j) => mid('cdpo_block', n, null, did, null, j))
  })
})

// users
const insU0 = db.prepare('INSERT INTO users(full_name,email,phone,designation,password_hash,role,district_id,must_change_password) VALUES (?,?,?,?,?,?,?,1)')
const insU = { run: (n, e, ph, des, _h, role, did) => { const pw = newPw(); creds.push(`${role.padEnd(10)} ${e.padEnd(34)} ${pw}`); return insU0.run(n, e, ph, des, bcrypt.hashSync(pw, 12), role, did) } }
const creds = []
const newPw = () => `Wcd-${crypto.randomBytes(5).toString('hex')}-${crypto.randomInt(10, 99)}`
tx(() => {
  insU.run('State Super Administrator', 'superadmin@wcd.hp.gov.in', '9800000001', 'System Administrator, WCD HP', null, 'SUPERADMIN', null)
  insU.run('Director, WCD (Dashboard)', 'admin@wcd.hp.gov.in', '9800000002', 'Director, Directorate of WCD', null, 'ADMIN', null)
  insU.run('Programme Officer (Dashboard)', 'po@wcd.hp.gov.in', '9800000003', 'State Programme Officer', null, 'ADMIN', null)
  for (const d of Object.keys(HP)) {
    const slug = d.toLowerCase().replace(/[^a-z]/g, '')
    insU.run(`DPO ${d}`, `${slug}@wcd.hp.gov.in`, '98' + String(Math.floor(rnd() * 1e8)).padStart(8, '0'), `District Programme Officer, ${d}`, null, 'COLLECTOR', ids.district[d])
  }
})

// ---- demo submissions (synthetic) ----
const FIRST = ['Sunita', 'Kamla', 'Anita', 'Shanti', 'Rekha', 'Sarla', 'Meena', 'Pushpa', 'Kanta', 'Saroj', 'Reena', 'Usha', 'Poonam', 'Neelam', 'Veena', 'Savitri', 'Geeta', 'Seema', 'Kiran', 'Bimla', 'Renu', 'Santosh', 'Durga', 'Lata', 'Sushma', 'Nirmala', 'Roshni', 'Tara', 'Indira', 'Mamta']
const LAST = ['Devi', 'Kumari', 'Thakur', 'Sharma', 'Verma', 'Chauhan', 'Negi', 'Rana', 'Kanwar', 'Bhardwaj', 'Katoch', 'Pathania', 'Mehta', 'Sood', 'Guleria']
const MALE = ['Ram', 'Mohan', 'Kishan', 'Dev', 'Hari', 'Jagdish', 'Roshan', 'Bhagat', 'Tek', 'Prem', 'Mast', 'Surjeet', 'Daulat']
const VIL = ['Rajpur', 'Kotla', 'Bhatoli', 'Sarahan', 'Thalli', 'Dhar', 'Nagwain', 'Chamunda', 'Patti', 'Kuthar', 'Jhakri', 'Bagi', 'Dehar', 'Manjhi', 'Garli', 'Sunhet']
const district_w = Object.keys(HP).map((d) => [d, TARGET[d]])
const insS = db.prepare(`INSERT INTO submissions(ref_no,woman_name,guardian_name,aadhaar,mobile,social_category_id,is_bpl,woman_category_id,disability_type_id,disability_range,village,post_office,anganwadi,gram_panchayat,district_id,constituency_id,cdpo_block_id,income_band,daughters_0_18,unmarried_daughters_18_45,sons_0_18,unmarried_sons_18_27,status,review_note,reviewed_by,reviewed_at,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
const collectorOf = Object.fromEntries(db.prepare("SELECT id, district_id FROM users WHERE role='COLLECTOR'").all().map((u) => [u.district_id, u.id]))
const N = noDemo ? 0 : 900
const used = new Set()
const fmt = (t) => new Date(t).toISOString().replace('T', ' ').slice(0, 19)
const now = Date.now()
tx(() => {
  for (let i = 0; i < N; i++) {
    const d = wpick(district_w), did = ids.district[d]
    let aad; do { aad = verhoeffAppend(String(2 + Math.floor(rnd() * 8)) + String(Math.floor(rnd() * 1e10)).padStart(10, '0')) } while (used.has(aad)); used.add(aad)
    const wc = wpick([['Widow', 84], ['Abandoned / Single', 4], ['Destitute', 2], ['Divorcee', 3], ['Husband with disability', 2], ['Woman with disability', 5]])
    const dis = wc === 'Woman with disability' || wc === 'Husband with disability' || rnd() < 0.07 ? pick(DIS.slice(1))[0] : 'No Disability'
    const sc = wpick([['General', 44], ['Scheduled Caste (SC)', 30], ['Scheduled Tribe (ST)', d === 'Kinnaur' || d === 'Lahaul & Spiti' ? 70 : 6], ['Other Backward Class (OBC)', 14]])
    const income = rnd() < 0.92 ? 'UPTO_1L' : 'UPTO_2L'
    const day = Math.floor((1 - rnd() ** 1.8) * 75) // more recent submissions
    const t = now - day * 864e5 - Math.floor(rnd() * 864e5)
    const st = wpick([['VERIFIED', 55], ['SUBMITTED', 38], ['REJECTED', 7]])
    const rev = st === 'SUBMITTED' ? [null, null, null] : [st === 'REJECTED' ? 'Income proof not matching' : null, 2, fmt(t + 864e5)]
    const nm = `${pick(FIRST)} ${pick(LAST)}`
    const v = pick(VIL)
    const ref = `WCD-${new Date(t).getFullYear()}-${String(i + 1).padStart(6, '0')}`
    insS.run(ref, nm, `${pick(MALE)} ${pick(['Singh', 'Lal', 'Chand', 'Ram', 'Dass'])}`, aad, String(wpick([[9, 5], [8, 3], [7, 2], [6, 1]])) + String(Math.floor(rnd() * 1e9)).padStart(9, '0'),
      ids.social[sc], rnd() < 0.62 ? 1 : 0, ids.woman[wc], ids.dis[dis], dis === 'No Disability' ? null : pick(['10% to 20%', '20% to 40%', '40% to 60%', '60% to 80%', '80% to 100%']),
      v, v, `AWC ${v} ${1 + Math.floor(rnd() * 4)}`, `GP ${pick(VIL)}`, did, pick(ids.con[d]), pick(ids.blk[d]), income,
      rnd() < 0.12 ? 1 : rnd() < 0.03 ? 2 : 0, rnd() < 0.14 ? 1 : rnd() < 0.03 ? 2 : 0, rnd() < 0.1 ? 1 : 0, rnd() < 0.1 ? 1 : 0,
      st, rev[0], rev[1], rev[2], collectorOf[did], fmt(t), fmt(t))
  }
})
const credFile = process.env.DB_FILE ? process.env.DB_FILE + '.credentials.txt' : new URL('../seed-credentials.txt', import.meta.url)
fs.writeFileSync(credFile, '# One-time initial passwords (git-ignored). Each user must change theirs at first sign-in. Delete this file after distributing.\n' + creds.join('\n') + '\n', { mode: 0o600 })
ensureUid()
encryptExistingAadhaar() // demo rows are inserted as plain text above; encrypt before anything else can read them
console.log(`Seeded ${Object.keys(HP).length} districts, ${creds.length} users and ${N} demo submissions.\nInitial credentials written to ${process.env.DB_FILE ? credFile : 'backend/seed-credentials.txt'}`)
