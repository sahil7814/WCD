# WCD Himachal Pradesh – Survey Management Portal

Collects the *Survey Form for Eligible Women (Widow / Destitute / Disabled / Divorcee / Abandoned / Single)* from all 12 districts, with role-based access and dashboards.

## Roles
| Role | Can do |
|---|---|
| **Super Admin** | Everything: create users & assign roles, manage all master data (districts, constituencies, CDPO blocks, categories, disability types, district targets), all records, audit log |
| **Admin** | State-wide dashboards, filter by district/date, verify/reject records, export CSV (read-only otherwise) |
| **District Collector** | Enter/edit survey records for **their own district only**; district dashboard |

## Run (Node 22+ — uses built-in SQLite, no Docker/DB install)
```
npm run install:all
npm run seed      # master data, demo users, 900 synthetic demo records
npm run dev       # API :5050, web :5173
```
Initial passwords are random and written once to `backend/seed-credentials.txt` (git-ignored); every user must change theirs at first sign-in.

## Highlights
- 3-step bilingual (Hindi/English) wizard mirroring the Google Form; cascading district → constituency / CDPO block
- Aadhaar Verhoeff checksum, mobile format, income < ₹2,00,000 eligibility and duplicate-Aadhaar checks (client and server)
- Aadhaar masked in lists/exports; Admin never sees the full number
- Excel / CSV export of all (filtered) records, with Aadhaar masked; Excel template for bulk upload
- Dashboards: KPIs, daily trend, district coverage vs target, category/social/BPL/income/disability charts, top blocks & collectors
- Review workflow (pending → verified/rejected), CSV export, full audit log
- Demo data is synthetic. Security: bcrypt(12), lockout after 5 failed logins, revocable 8h tokens, forced first-login password change, 15-min idle sign-out, security headers, CORS allow-list (`ALLOWED_ORIGINS`), audit of logins/Aadhaar views/exports. Serve over HTTPS in production and set `JWT_SECRET`.

## Migrating the Google Form data to production
The department's Google Form export (`.xlsx`, ~78k rows) can be loaded either from the UI (**Super Admin → Import from Excel**) or on the server:

```
# 1. First-time production setup – masters + accounts only, NO demo records (⚠ drops existing tables)
DB_FILE=/var/lib/wcd/wcd.db npm run seed:prod --prefix backend      # initial passwords → /var/lib/wcd/wcd.db.credentials.txt

# 2. Preview (writes nothing), then import
DB_FILE=/var/lib/wcd/wcd.db node backend/src/importCli.js survey.xlsx
DB_FILE=/var/lib/wcd/wcd.db node backend/src/importCli.js survey.xlsx --commit --auto-create-masters=25
```
- Every row is kept: **nothing is dropped** for bad data. Duplicates (same Aadhaar) and problems (bad Aadhaar checksum, invalid mobile, district inferred/corrected, place name not in master…) become flags visible on each record and filterable under *Survey Records → Data quality*; “Hide duplicates” removes them from dashboards/reports.
- Re-running the same file is safe (rows are keyed by Excel row number `GF-000123`). Use `--refresh` after adding masters to re-apply mapping to untouched imported rows.
- Reconciliation on the 77,928-row file: total entries, daughters P (11,451) and Q (13,176) and all six category totals match the department's reports exactly.
- Aadhaar is masked everywhere; “Show” requires a purpose, is rate-limited (40/h), auto-hides after 30 s and is written to the audit log with user, role, IP and time. Every field changed on a record is logged (before → after) and visible under *Change history*.
- Do not commit the Excel file or the credentials file (both are git-ignored). Back up the SQLite file (`DB_FILE`) regularly; serve the app over HTTPS.

## Aadhaar encryption at rest
Aadhaar numbers are stored as **AES-256-GCM ciphertext** (random IV per value); the database never holds the plain number. A separate **HMAC-SHA256 blind index** powers duplicate detection and exact-match search, and the **last 4 digits** are stored for masked display. Only the audited “Show” action decrypts.
- Key: set `WCD_AADHAAR_KEY` (64 hex chars, e.g. `openssl rand -hex 32`) in production, kept **outside** the DB/backups (secrets manager / root-only env). If unset, a key file `<DB_FILE>.aadhaar-key` (mode 600) is generated on first start – back it up **separately** from the database.
- **Losing the key = losing every Aadhaar number** (cannot be recovered). The server refuses to start if the key is missing or wrong.
- Existing plain-text rows are encrypted automatically on first start; imports and portal entries encrypt on write. Use the same key when restoring a backup.
