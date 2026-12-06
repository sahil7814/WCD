// Usage (on the server):  node src/importCli.js <file.xlsx> [--commit] [--auto-create-masters=25] [--refresh]
// Without --commit it only prints the preview. Safe to re-run: rows are matched by their Excel row number (GF-000123).
import fs from 'node:fs'
import { db } from './db.js'
import { analyse, commitImport, rejectsCsv } from './importer.js'

const file = process.argv[2]
if (!file) { console.error('Usage: node src/importCli.js <file.xlsx> [--commit] [--auto-create-masters=25] [--refresh]'); process.exit(1) }
const a = analyse(fs.readFileSync(file), file.split('/').pop())
const s = a.summary
console.log(JSON.stringify({ ...s, sample: undefined, unmappedConstituency: { ...s.unmappedConstituency, top: s.unmappedConstituency.top.slice(0, 10) }, unmappedBlock: { ...s.unmappedBlock, top: s.unmappedBlock.top.slice(0, 10) } }, null, 2))
if (a.rejects.length) { const f = file.replace(/\.xlsx$/i, '') + '.rejected.csv'; fs.writeFileSync(f, rejectsCsv(a.rejects)); console.log('Rejected rows written to', f) }
if (process.argv.includes('--commit')) {
  const min = Number(process.argv.find((x) => x.startsWith('--auto-create-masters='))?.split('=')[1] || 0)
  const user = db.prepare("SELECT id, full_name, role FROM users WHERE role='SUPERADMIN' AND active=1 ORDER BY id LIMIT 1").get()
  console.log('Committing…', commitImport(a, user, { autoCreateMin: min, refresh: process.argv.includes('--refresh') }))
} else console.log('\nPreview only. Re-run with --commit to write to the database.')
