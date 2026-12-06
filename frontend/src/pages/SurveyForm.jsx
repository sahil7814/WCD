import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, Check, Save } from 'lucide-react'
import { api } from '../api.js'
import { useApp } from '../auth.jsx'
import { AadhaarReveal, Field, INCOME_BAND, Radio } from '../ui.jsx'

const RANGES = ['10% to 20%', '20% to 40%', '40% to 60%', '60% to 80%', '80% to 100%']
const KIDS = [[0, '0 – अथवा कोई नहीं / None'], [1, '1'], [2, '2'], [3, '3 – अथवा उससे अधिक / 3 or more']]
const EMPTY = {
  woman_name: '', guardian_name: '', aadhaar: '', mobile: '', social_category_id: '', is_bpl: null, woman_category_id: '',
  disability_type_id: '', disability_range: '', village: '', post_office: '', anganwadi: '', gram_panchayat: '', district_id: '',
  constituency_id: '', cdpo_block_id: '', income_band: '', daughters_0_18: 0, unmarried_daughters_18_45: 0, sons_0_18: 0, unmarried_sons_18_27: 0
}
const STEPS = ['Woman details', 'Address details', 'Family income & children', 'Review & submit']

// Verhoeff (same checksum as Aadhaar) so mistakes are caught while typing
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]]
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]]
const aadhaarOk = (n) => /^[2-9]\d{11}$/.test(n) && n.split('').reverse().reduce((c, ch, i) => D[c][P[i % 8][+ch]], 0) === 0

function check(f, step, hasDis, editing) {
  const e = {}
  if (step === 0) {
    if (f.woman_name.trim().length < 3) e.woman_name = 'Enter the full name of the woman'
    if (!(editing && !f.aadhaar) && !aadhaarOk(f.aadhaar)) e.aadhaar = /^\d{12}$/.test(f.aadhaar) ? 'This Aadhaar number looks incorrect – please re-check the digits' : 'Aadhaar must be 12 digits'
    if (!/^[6-9]\d{9}$/.test(f.mobile)) e.mobile = 'Enter a valid 10-digit mobile number'
    if (!f.social_category_id) e.social_category_id = 'Select a category'
    if (f.is_bpl === null) e.is_bpl = 'Select Yes or No'
    if (!f.woman_category_id) e.woman_category_id = 'Select the woman category'
    if (hasDis && !f.disability_range) e.disability_range = 'Select the percentage of disability'
  }
  if (step === 1) {
    if (!f.anganwadi.trim()) e.anganwadi = 'Required'
    if (!f.gram_panchayat.trim()) e.gram_panchayat = 'Required'
    if (!f.district_id) e.district_id = 'Select a district'
    if (!f.constituency_id) e.constituency_id = 'Select a constituency'
    if (!f.cdpo_block_id) e.cdpo_block_id = 'Select a CDPO block'
  }
  if (step === 2) {
    if (!f.income_band) e.income_band = 'Select the total annual family income'
  }
  return e
}

export default function SurveyForm() {
  const { id } = useParams()
  const nav = useNavigate()
  const { user, by, byId, notify } = useApp()
  const [f, setF] = useState({ ...EMPTY, district_id: user.role === 'COLLECTOR' ? user.district_id : '' })
  const [step, setStep] = useState(0)
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(null)
  const [maskedAadhaar, setMaskedAadhaar] = useState('')
  const set = (k, v) => { setF((p) => ({ ...p, [k]: v })); setErrors((p) => ({ ...p, [k]: undefined })) }

  useEffect(() => {
    if (id) api('/submissions/' + id).then((r) => { setMaskedAadhaar(r.aadhaar_masked); setF({ ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, r[k] ?? EMPTY[k]])), aadhaar: '' }) }).catch((e) => notify(e.message, 'err'))
  }, [id, notify])

  const dis = byId[f.disability_type_id]
  const hasDis = !!dis && !/^no disability/i.test(dis.name)
  const cons = useMemo(() => by('constituency').filter((m) => m.parent_id === Number(f.district_id)), [by, f.district_id])
  const blocks = useMemo(() => by('cdpo_block').filter((m) => m.parent_id === Number(f.district_id)), [by, f.district_id])
  const nameOf = (i) => byId[i]?.name || '—'

  const next = () => { const e = check(f, step, hasDis, !!id); setErrors(e); if (!Object.keys(e).length) setStep(step + 1) }
  const submit = async () => {
    setBusy(true)
    try {
      const body = { ...f, is_bpl: f.is_bpl === null ? null : f.is_bpl ? 'yes' : 'no' }
      const r = await api(id ? '/submissions/' + id : '/submissions', { method: id ? 'PUT' : 'POST', body })
      if (id) { notify('Record updated'); nav('/submissions') } else setDone(r)
    } catch (x) {
      setErrors(x.errors || {}); notify(x.message, 'err')
      const order = [['woman_name', 'aadhaar', 'mobile', 'social_category_id', 'woman_category_id', 'disability_range'], ['anganwadi', 'gram_panchayat', 'district_id', 'constituency_id', 'cdpo_block_id'], ['income_band', 'daughters_0_18', 'unmarried_daughters_18_45', 'sons_0_18', 'unmarried_sons_18_27']]
      const s = order.findIndex((ks) => ks.some((k) => x.errors?.[k])); if (s >= 0) setStep(s)
    } finally { setBusy(false) }
  }

  if (done) return (
    <div className="card" style={{ maxWidth: 560, margin: '40px auto', textAlign: 'center', display: 'grid', gap: 14 }}>
      <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--ok-bg)', color: 'var(--ok)', display: 'grid', placeItems: 'center', margin: '0 auto' }}><Check size={30} /></div>
      <h2>Survey record submitted</h2>
      <p className="muted" style={{ margin: 0 }}>Reference number <b style={{ color: 'var(--ink)' }}>{done.ref_no}</b> for {done.woman_name}</p>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button className="btn primary" onClick={() => { setDone(null); setF({ ...EMPTY, district_id: user.role === 'COLLECTOR' ? user.district_id : '' }); setStep(0) }}>Add another entry</button>
        <button className="btn" onClick={() => nav('/submissions')}>View records</button>
      </div>
    </div>
  )

  const E = errors
  return (
    <>
      <div className="page-h"><div><h1>{id ? 'Edit survey record' : 'New survey entry'}</h1><p>पात्र महिलाओं हेतु सर्वेक्षण प्रपत्र · Survey form for eligible women</p></div></div>
      <div className="steps">{STEPS.map((s, i) => <div key={s} className={`step ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`}><b>{i < step ? <Check size={14} /> : i + 1}</b><span>{s}</span></div>)}</div>

      <div className="card">
        {step === 0 && (
          <>
            <div className="notice" style={{ marginBottom: 18 }}>
              <b>पात्रता / Eligibility:</b> to be filled by the Anganwadi Worker / Helper only for Himachali women whose family’s total annual income from all sources is below <b>₹2,00,000</b>, and where neither the woman nor any family member is in government / semi-government service.
            </div>
            <div className="form-grid">
              <Field label="Name of Woman" hi="महिला का पूरा नाम" req error={E.woman_name}><input value={f.woman_name} onChange={(e) => set('woman_name', e.target.value)} /></Field>
              <Field label="Father's / Husband's Name" hi="पिता / पति का नाम" error={E.guardian_name}><input value={f.guardian_name} onChange={(e) => set('guardian_name', e.target.value)} /></Field>
              <Field label="Aadhaar Number of the Woman" hi="महिला का आधार नंबर" req={!id} error={E.aadhaar} hint={id ? 'Leave blank to keep the existing number. Enter 12 digits only to change it.' : f.aadhaar.length === 12 && aadhaarOk(f.aadhaar) ? '✓ Valid format' : '12 digits, validated with checksum'}>
                {id && <div style={{ marginBottom: 6 }}><AadhaarReveal id={id} masked={maskedAadhaar} canReveal /></div>}
                <input inputMode="numeric" maxLength={12} autoComplete="off" placeholder={id ? 'New Aadhaar number (optional)' : ''} value={f.aadhaar} onChange={(e) => set('aadhaar', e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Field label="Mobile / Contact Number" hi="यदि महिला के पास मोबाइल नहीं है, तो आंगनवाड़ी कार्यकर्ता अपना नंबर दर्ज करें" req error={E.mobile}>
                <input inputMode="numeric" maxLength={10} value={f.mobile} onChange={(e) => set('mobile', e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Field label="Category to which the woman belongs" hi="वर्ग, जिससे महिला सम्बंधित है" req error={E.social_category_id}>
                <select value={f.social_category_id} onChange={(e) => set('social_category_id', e.target.value)}><option value="">Select…</option>{by('social_category').map((m) => <option key={m.id} value={m.id}>{m.name}{m.name_hi ? ` / ${m.name_hi}` : ''}</option>)}</select>
              </Field>
              <Field label="Woman category" hi="महिला श्रेणी, जिससे संबंधित है" req error={E.woman_category_id}>
                <select value={f.woman_category_id} onChange={(e) => set('woman_category_id', e.target.value)}><option value="">Select…</option>{by('woman_category').map((m) => <option key={m.id} value={m.id}>{m.name}{m.name_hi ? ` / ${m.name_hi}` : ''}</option>)}</select>
              </Field>
              <Field label="Does the woman belong to a BPL family?" hi="क्या महिला BPL परिवार से संबंधित है" req error={E.is_bpl}><Radio value={f.is_bpl} onChange={(v) => set('is_bpl', v)} options={[[true, 'Yes / हाँ'], [false, 'No / नहीं']]} /></Field>
              <Field label="Type of disability (woman or her husband)" hi="यदि महिला अथवा उसका पति दिव्यांग हैं, तो विकलांगता का प्रकार" error={E.disability_type_id}>
                <select value={f.disability_type_id} onChange={(e) => set('disability_type_id', e.target.value)}><option value="">Select…</option>{by('disability_type').map((m) => <option key={m.id} value={m.id}>{m.name}{m.name_hi ? ` / ${m.name_hi}` : ''}</option>)}</select>
              </Field>
              {hasDis && <Field label="Percentage of disability" hi="विकलांगता का प्रतिशत" req error={E.disability_range}><select value={f.disability_range} onChange={(e) => set('disability_range', e.target.value)}><option value="">Select…</option>{RANGES.map((r) => <option key={r} value={r}>{r}</option>)}</select></Field>}
            </div>
          </>
        )}
        {step === 1 && (
          <div className="form-grid">
            <Field label="District" hi="जिला" req error={E.district_id} hint={user.role === 'COLLECTOR' ? 'Locked to your district' : null}>
              <select value={f.district_id} disabled={user.role === 'COLLECTOR'} onChange={(e) => setF((p) => ({ ...p, district_id: e.target.value, constituency_id: '', cdpo_block_id: '' }))}><option value="">Select…</option>{by('district').map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            </Field>
            <Field label="Assembly Constituency" hi="विधानसभा निर्वाचन क्षेत्र" req error={E.constituency_id}>
              <select value={f.constituency_id} disabled={!f.district_id} onChange={(e) => set('constituency_id', e.target.value)}><option value="">Select…</option>{cons.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            </Field>
            <Field label="CDPO Block" hi="बाल विकास परियोजना अधिकारी (सीडीपीओ) का विकास खंड" req error={E.cdpo_block_id}>
              <select value={f.cdpo_block_id} disabled={!f.district_id} onChange={(e) => set('cdpo_block_id', e.target.value)}><option value="">Select…</option>{blocks.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            </Field>
            <Field label="Gram Panchayat / Urban Body" hi="ग्राम पंचायत / शहरी निकाय का नाम" req error={E.gram_panchayat}><input value={f.gram_panchayat} onChange={(e) => set('gram_panchayat', e.target.value)} /></Field>
            <Field label="Name of Anganwadi Centre" hi="आंगनवाड़ी केंद्र का नाम" req error={E.anganwadi}><input value={f.anganwadi} onChange={(e) => set('anganwadi', e.target.value)} /></Field>
            <Field label="Name of Village" hi="गाँव का नाम"><input value={f.village} onChange={(e) => set('village', e.target.value)} /></Field>
            <Field label="Post Office" hi="डाकघर"><input value={f.post_office} onChange={(e) => set('post_office', e.target.value)} /></Field>
          </div>
        )}
        {step === 2 && (
          <div className="form-grid">
            <Field className="full" label="Total Annual Income from All Sources" hi="सभी स्रोतों से प्राप्त कुल वार्षिक आय" req error={E.income_band} hint="Combined income of the woman, husband and unmarried children. Families with income of ₹2,00,000 or more are not eligible for this survey.">
              <Radio value={f.income_band} onChange={(v) => set('income_band', v)} options={[['UPTO_1L', '₹1 लाख तक / Up to ₹1 lakh'], ['UPTO_2L', '₹2 लाख तक / Up to ₹2 lakh']]} />
            </Field>
            <Field label="Daughters aged 0–18 years" hi="0–18 वर्ष की आयु वर्ग में आने वाली पुत्रियों की संख्या" req error={E.daughters_0_18}><select value={f.daughters_0_18} onChange={(e) => set('daughters_0_18', +e.target.value)}>{KIDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
            <Field label="Unmarried daughters aged 18–45 years" hi="18–45 वर्ष की आयु वर्ग में आने वाली अविवाहित पुत्रियों की संख्या" req error={E.unmarried_daughters_18_45}><select value={f.unmarried_daughters_18_45} onChange={(e) => set('unmarried_daughters_18_45', +e.target.value)}>{KIDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
            <Field label="Sons aged 0–18 years" hi="0–18 वर्ष की आयु वर्ग में आने वाले पुत्रों की संख्या" req error={E.sons_0_18}><select value={f.sons_0_18} onChange={(e) => set('sons_0_18', +e.target.value)}>{KIDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
            <Field label="Unmarried sons aged 18–27 years" hi="18–27 वर्ष की आयु वर्ग में आने वाले अविवाहित पुत्रों की संख्या" req error={E.unmarried_sons_18_27}><select value={f.unmarried_sons_18_27} onChange={(e) => set('unmarried_sons_18_27', +e.target.value)}>{KIDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
          </div>
        )}
        {step === 3 && (
          <>
            <p className="muted" style={{ marginTop: 0 }}>Please review all details before submitting.</p>
            {Object.values(E).some(Boolean) && <div className="notice bad" style={{ marginBottom: 14 }}>{Object.values(E).filter(Boolean).join(' · ')}</div>}
            <dl className="summary">
              {[['Name of woman', f.woman_name], ["Father's / Husband's", f.guardian_name || '—'], ['Aadhaar', f.aadhaar ? 'XXXX XXXX ' + f.aadhaar.slice(-4) : maskedAadhaar + ' (unchanged)'], ['Mobile', f.mobile],
                ['Social category', nameOf(+f.social_category_id)], ['Woman category', nameOf(+f.woman_category_id)], ['BPL family', f.is_bpl ? 'Yes' : 'No'], ['Disability', hasDis ? `${dis.name} (${f.disability_range})` : 'None'],
                ['District', nameOf(+f.district_id)], ['Constituency', nameOf(+f.constituency_id)], ['CDPO block', nameOf(+f.cdpo_block_id)], ['Gram Panchayat', f.gram_panchayat],
                ['Anganwadi centre', f.anganwadi], ['Village / Post office', `${f.village || '—'} / ${f.post_office || '—'}`], ['Annual income', INCOME_BAND[f.income_band]],
                ['Children', `Daughters ${f.daughters_0_18} (0–18), ${f.unmarried_daughters_18_45} unmarried (18–45) · Sons ${f.sons_0_18} (0–18), ${f.unmarried_sons_18_27} unmarried (18–27) — 3 means three or more`]].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
            <div className="notice">I confirm that the information entered has been collected from the woman / family and is correct to the best of my knowledge.</div>
          </>
        )}
        <div className="row spread" style={{ marginTop: 22 }}>
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowLeft size={16} />Back</button>
          {step < 3 ? <button className="btn primary" onClick={next}>Next<ArrowRight size={16} /></button>
            : <button className="btn ok" disabled={busy} onClick={submit}><Save size={16} />{busy ? 'Saving…' : id ? 'Save changes' : 'Submit survey'}</button>}
        </div>
      </div>
    </>
  )
}
