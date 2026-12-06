// Aadhaar protection at rest: AES-256-GCM (random IV per value) + HMAC-SHA256 blind index for duplicate checks / exact search.
// Key: env WCD_AADHAAR_KEY (64 hex chars or base64 of 32 bytes) – recommended in production – else a key file next to the DB (mode 600).
import crypto from 'node:crypto'
import fs from 'node:fs'

let master = null
export function initKey(dbFile, hasEncryptedRows) {
  const env = process.env.WCD_AADHAAR_KEY
  if (env) {
    const k = /^[0-9a-f]{64}$/i.test(env) ? Buffer.from(env, 'hex') : Buffer.from(env, 'base64')
    if (k.length !== 32) throw new Error('WCD_AADHAAR_KEY must be 32 bytes (64 hex characters or base64)')
    master = k
  } else {
    const f = `${dbFile}.aadhaar-key`
    if (fs.existsSync(f)) master = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex')
    else {
      if (hasEncryptedRows) throw new Error(`Aadhaar encryption key not found (${f} / WCD_AADHAAR_KEY) but the database holds encrypted Aadhaar numbers. Restore the key – without it they cannot be recovered.`)
      master = crypto.randomBytes(32)
      fs.writeFileSync(f, master.toString('hex') + '\n', { mode: 0o600 })
      console.warn(`Generated a new Aadhaar encryption key at ${f} – BACK IT UP separately from the database.`)
    }
  }
  return master
}
const sub = (label) => Buffer.from(crypto.hkdfSync('sha256', master, Buffer.alloc(0), label, 32))
let encKey, macKey
const keys = () => { if (!encKey) { encKey = sub('wcd-aadhaar-enc-v1'); macKey = sub('wcd-aadhaar-mac-v1') } }

export const isEncrypted = (v) => typeof v === 'string' && v.startsWith('v1:')
export function encrypt(plain) {
  keys(); const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', encKey, iv)
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()])
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${ct.toString('base64')}`
}
export function decrypt(blob) {
  keys(); const [, iv, tag, ct] = blob.split(':')
  const d = crypto.createDecipheriv('aes-256-gcm', encKey, Buffer.from(iv, 'base64')); d.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(ct, 'base64')), d.final()]).toString('utf8')
}
export const blindIndex = (plain) => { keys(); return crypto.createHmac('sha256', macKey).update(String(plain)).digest('hex') }
// Columns to store for a plain Aadhaar value: { aadhaar: ciphertext, aadhaar_hash, aadhaar_last4 }
export function protect(plain) {
  if (!plain) return { aadhaar: null, aadhaar_hash: null, aadhaar_last4: null }
  return { aadhaar: encrypt(plain), aadhaar_hash: /^\d{12}$/.test(plain) ? blindIndex(plain) : null, aadhaar_last4: String(plain).slice(-4) }
}
