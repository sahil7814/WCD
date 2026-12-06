import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import crypto from 'node:crypto'
import { initKey, isEncrypted, protect, decrypt } from './aadhaarCrypto.js'

const file = process.env.DB_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'wcd.db')
export const db = new DatabaseSync(file)
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')

export const init = () => db.exec(`
CREATE TABLE IF NOT EXISTS masters (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,            -- district | constituency | cdpo_block | woman_category | social_category | disability_type
  name TEXT NOT NULL,
  name_hi TEXT,
  parent_id INTEGER REFERENCES masters(id),
  target INTEGER,                -- districts only: survey target (number of women)
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  UNIQUE(type, name, parent_id)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  designation TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SUPERADMIN','ADMIN','COLLECTOR')),
  district_id INTEGER REFERENCES masters(id),
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 0,
  last_login TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT UNIQUE,
  ref_no TEXT NOT NULL UNIQUE,
  woman_name TEXT NOT NULL,
  guardian_name TEXT,
  aadhaar TEXT,                 -- AES-256-GCM ciphertext (v1:iv:tag:data), never plain text
  aadhaar_hash TEXT,            -- HMAC blind index (duplicate check / exact search)
  aadhaar_last4 TEXT,           -- for masked display without decrypting
  mobile TEXT,
  social_category_id INTEGER NOT NULL REFERENCES masters(id),
  is_bpl INTEGER,
  woman_category_id INTEGER NOT NULL REFERENCES masters(id),
  disability_type_id INTEGER REFERENCES masters(id),
  disability_range TEXT,
  village TEXT, post_office TEXT, anganwadi TEXT, gram_panchayat TEXT,
  district_id INTEGER NOT NULL REFERENCES masters(id),
  constituency_id INTEGER NOT NULL REFERENCES masters(id),
  cdpo_block_id INTEGER NOT NULL REFERENCES masters(id),
  income_band TEXT NOT NULL CHECK (income_band IN ('UPTO_1L','UPTO_2L')),
  daughters_0_18 INTEGER NOT NULL DEFAULT 0,
  unmarried_daughters_18_45 INTEGER NOT NULL DEFAULT 0,
  sons_0_18 INTEGER NOT NULL DEFAULT 0,
  unmarried_sons_18_27 INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','VERIFIED','REJECTED')),
  review_note TEXT,
  reviewed_by INTEGER REFERENCES users(id),
  reviewed_at TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  source TEXT NOT NULL DEFAULT 'FORM',   -- FORM (entered in portal) | IMPORT (migrated from Google Form)
  raw_district TEXT, raw_constituency TEXT, raw_cdpo_block TEXT,
  quality TEXT,                           -- comma-separated data-quality flags
  is_duplicate INTEGER NOT NULL DEFAULT 0,
  duplicate_of TEXT
);
CREATE INDEX IF NOT EXISTS sub_district ON submissions(district_id);
CREATE INDEX IF NOT EXISTS sub_created ON submissions(created_at);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  user_id INTEGER, user_name TEXT, action TEXT NOT NULL, entity TEXT, entity_id TEXT, detail TEXT
);
`)
init()

// v2: department-format fields (income band, disability range) + import/data-quality columns
function migrateV2() {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('submissions') WHERE name='annual_income'").get()) return
  db.exec('PRAGMA foreign_keys = OFF; BEGIN;')
  try {
    db.exec('ALTER TABLE submissions RENAME TO submissions_old;')
    db.exec(`DROP INDEX IF EXISTS sub_district; DROP INDEX IF EXISTS sub_created; DROP INDEX IF EXISTS sub_uid; DROP INDEX IF EXISTS sub_aadhaar;`)
    init()
    db.exec(`INSERT INTO submissions(id,uid,ref_no,woman_name,guardian_name,aadhaar,mobile,social_category_id,is_bpl,woman_category_id,disability_type_id,disability_range,village,post_office,anganwadi,gram_panchayat,district_id,constituency_id,cdpo_block_id,income_band,daughters_0_18,unmarried_daughters_18_45,sons_0_18,unmarried_sons_18_27,status,review_note,reviewed_by,reviewed_at,created_by,created_at,updated_at)
      SELECT id,uid,ref_no,woman_name,guardian_name,aadhaar,mobile,social_category_id,is_bpl,woman_category_id,disability_type_id,
        CASE WHEN disability_pct IS NULL THEN NULL WHEN disability_pct<=20 THEN '10% to 20%' WHEN disability_pct<=40 THEN '20% to 40%' WHEN disability_pct<=60 THEN '40% to 60%' WHEN disability_pct<=80 THEN '60% to 80%' ELSE '80% to 100%' END,
        village,post_office,anganwadi,gram_panchayat,district_id,constituency_id,cdpo_block_id,
        CASE WHEN annual_income<=100000 THEN 'UPTO_1L' ELSE 'UPTO_2L' END,
        MIN(daughters_0_18,3),MIN(unmarried_daughters_18_45,3),MIN(sons_0_18,3),MIN(unmarried_sons_18_27,3),status,review_note,reviewed_by,reviewed_at,created_by,created_at,updated_at
      FROM submissions_old;`)
    db.exec('DROP TABLE submissions_old; COMMIT;')
  } catch (e) { db.exec('ROLLBACK;'); throw e } finally { db.exec('PRAGMA foreign_keys = ON;') }
}
migrateV2()
// ---- Aadhaar encryption at rest -------------------------------------------------------------
for (const c of ['aadhaar_hash', 'aadhaar_last4']) if (!db.prepare('SELECT 1 FROM pragma_table_info(\'submissions\') WHERE name=?').get(c)) db.exec(`ALTER TABLE submissions ADD COLUMN ${c} TEXT`)
initKey(file, !!db.prepare("SELECT 1 FROM submissions WHERE aadhaar LIKE 'v1:%' LIMIT 1").get())
{ // key sanity check: refuse to start with a wrong key
  const probe = db.prepare("SELECT aadhaar FROM submissions WHERE aadhaar LIKE 'v1:%' LIMIT 1").get()
  if (probe) { try { decrypt(probe.aadhaar) } catch { throw new Error('The Aadhaar encryption key does not match this database (decryption failed). Refusing to start.') } }
}
export function encryptExistingAadhaar() { // one-off, idempotent: converts any plain-text values in place
  const rows = db.prepare("SELECT id, aadhaar FROM submissions WHERE aadhaar IS NOT NULL AND aadhaar NOT LIKE 'v1:%'").all()
  if (!rows.length) return 0
  const upd = db.prepare('UPDATE submissions SET aadhaar=?, aadhaar_hash=?, aadhaar_last4=? WHERE id=?')
  db.exec('BEGIN')
  try { for (const r of rows) { const p = protect(r.aadhaar); upd.run(p.aadhaar, p.aadhaar_hash, p.aadhaar_last4, r.id) }; db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e }
  return rows.length
}
db.exec("DROP INDEX IF EXISTS sub_aadhaar; DROP INDEX IF EXISTS sub_aadhaar_form")
const converted = encryptExistingAadhaar()
if (converted) console.log(`Encrypted ${converted} Aadhaar numbers at rest`)
db.exec('CREATE INDEX IF NOT EXISTS sub_aadhaar_hash ON submissions(aadhaar_hash)')
// New portal entries must have a unique Aadhaar; legacy imports may legitimately contain duplicates (flagged, not dropped)
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS sub_aadhaar_form ON submissions(aadhaar_hash) WHERE source='FORM' AND aadhaar_hash IS NOT NULL")

// Public, unguessable record identifiers (URLs/API never expose sequential row numbers)
export function ensureUid() {
  if (!db.prepare("SELECT 1 FROM pragma_table_info('submissions') WHERE name='uid'").get()) db.exec('ALTER TABLE submissions ADD COLUMN uid TEXT')
  const upd = db.prepare('UPDATE submissions SET uid=? WHERE id=?')
  for (const r of db.prepare('SELECT id FROM submissions WHERE uid IS NULL').all()) upd.run(crypto.randomUUID(), r.id)
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS sub_uid ON submissions(uid)')
}
ensureUid()

if (!db.prepare("SELECT 1 FROM pragma_table_info('audit_log') WHERE name='meta'").get()) db.exec('ALTER TABLE audit_log ADD COLUMN meta TEXT; ALTER TABLE audit_log ADD COLUMN ip TEXT; ALTER TABLE audit_log ADD COLUMN user_role TEXT;')
db.exec('CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity, entity_id); CREATE INDEX IF NOT EXISTS audit_action ON audit_log(action)')

// meta: structured details (e.g. field-level changes, access reason) stored as JSON
export const audit = (user, action, entity, entityId, detail, meta, ip) =>
  db.prepare('INSERT INTO audit_log(user_id,user_name,user_role,action,entity,entity_id,detail,meta,ip) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(user?.id ?? null, user?.full_name ?? null, user?.role ?? null, action, entity ?? null, entityId == null ? null : String(entityId), detail ?? null, meta ? JSON.stringify(meta) : null, ip ?? null)

export const tx = (fn) => {
  db.exec('BEGIN')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
}
