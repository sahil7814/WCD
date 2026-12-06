// Verhoeff checksum used by Aadhaar numbers
const d = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
const p = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]
const inv = [0,4,3,2,1,5,6,7,8,9]
export function verhoeffValid(num) {
  let c = 0
  const a = String(num).split('').reverse().map(Number)
  for (let i = 0; i < a.length; i++) c = d[c][p[i % 8][a[i]]]
  return c === 0
}
export function verhoeffAppend(base11) {
  let c = 0
  const a = String(base11).split('').reverse().map(Number)
  for (let i = 0; i < a.length; i++) c = d[c][p[(i + 1) % 8][a[i]]]
  return base11 + inv[c]
}
export const INCOME_BANDS = { UPTO_1L: 'Up to ₹1 lakh', UPTO_2L: '₹1 lakh to below ₹2 lakh' }
export const DISABILITY_RANGES = ['10% to 20%', '20% to 40%', '40% to 60%', '60% to 80%', '80% to 100%']

const int = (v) => (v === '' || v == null ? null : Number(v))
// opts.keepAadhaar: editing an existing record – a blank Aadhaar means "leave unchanged"
export function validateSubmission(b, masters, opts = {}) {
  const e = {}
  const s = (v) => (typeof v === 'string' ? v.trim() : '')
  const out = {
    woman_name: s(b.woman_name), guardian_name: s(b.guardian_name),
    aadhaar: s(b.aadhaar).replace(/\s/g, ''), mobile: s(b.mobile).replace(/\s/g, ''),
    social_category_id: int(b.social_category_id), is_bpl: b.is_bpl === true || b.is_bpl === 1 || b.is_bpl === 'yes' ? 1 : b.is_bpl === false || b.is_bpl === 0 || b.is_bpl === 'no' ? 0 : null,
    woman_category_id: int(b.woman_category_id), disability_type_id: int(b.disability_type_id), disability_range: s(b.disability_range) || null,
    village: s(b.village), post_office: s(b.post_office), anganwadi: s(b.anganwadi), gram_panchayat: s(b.gram_panchayat),
    district_id: int(b.district_id), constituency_id: int(b.constituency_id), cdpo_block_id: int(b.cdpo_block_id),
    income_band: s(b.income_band),
    daughters_0_18: int(b.daughters_0_18) ?? 0, unmarried_daughters_18_45: int(b.unmarried_daughters_18_45) ?? 0,
    sons_0_18: int(b.sons_0_18) ?? 0, unmarried_sons_18_27: int(b.unmarried_sons_18_27) ?? 0
  }
  if (out.woman_name.length < 3) e.woman_name = 'Enter the full name of the woman'
  if (opts.keepAadhaar && !out.aadhaar) delete out.aadhaar
  else if (!/^\d{12}$/.test(out.aadhaar) || /^[01]/.test(out.aadhaar)) e.aadhaar = 'Aadhaar must be 12 digits and cannot start with 0 or 1'
  else if (!verhoeffValid(out.aadhaar)) e.aadhaar = 'Aadhaar number failed the checksum – please re-check the digits'
  if (!/^[6-9]\d{9}$/.test(out.mobile)) e.mobile = 'Enter a valid 10-digit mobile number'
  const inType = (id, type) => masters.some((m) => m.id === id && m.type === type && m.active)
  if (!inType(out.social_category_id, 'social_category')) e.social_category_id = 'Select a category'
  if (out.is_bpl === null) e.is_bpl = 'Select Yes or No'
  if (!inType(out.woman_category_id, 'woman_category')) e.woman_category_id = 'Select the woman category'
  if (out.disability_type_id != null && !inType(out.disability_type_id, 'disability_type')) e.disability_type_id = 'Invalid selection'
  const dis = masters.find((m) => m.id === out.disability_type_id)
  const hasDis = dis && !/^no disability/i.test(dis.name)
  if (hasDis) { if (!DISABILITY_RANGES.includes(out.disability_range)) e.disability_range = 'Select the percentage of disability' }
  else out.disability_range = null
  if (!out.anganwadi) e.anganwadi = 'Anganwadi centre name is required'
  if (!out.gram_panchayat) e.gram_panchayat = 'Gram Panchayat / Urban Body is required'
  if (!inType(out.district_id, 'district')) e.district_id = 'Select a district'
  const con = masters.find((m) => m.id === out.constituency_id)
  if (!con || con.type !== 'constituency' || con.parent_id !== out.district_id) e.constituency_id = 'Select a constituency of this district'
  const blk = masters.find((m) => m.id === out.cdpo_block_id)
  if (!blk || blk.type !== 'cdpo_block' || blk.parent_id !== out.district_id) e.cdpo_block_id = 'Select a CDPO block of this district'
  if (!INCOME_BANDS[out.income_band]) e.income_band = 'Select the total annual family income (must be below ₹2,00,000)'
  for (const k of ['daughters_0_18', 'unmarried_daughters_18_45', 'sons_0_18', 'unmarried_sons_18_27'])
    if (!Number.isInteger(out[k]) || out[k] < 0 || out[k] > 3) e[k] = 'Select 0, 1, 2 or 3 (3 = three or more)'
  return { out, errors: e }
}

export const passwordProblem = (p) => (p.length < 10 ? 'Password must be at least 10 characters' : !/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p) ? 'Password must contain upper-case, lower-case letters and a number' : null)
