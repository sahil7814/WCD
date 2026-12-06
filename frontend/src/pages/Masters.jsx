import { useState } from 'react'
import { Pencil, Plus, Power, Trash2 } from 'lucide-react'
import { api } from '../api.js'
import { useApp } from '../auth.jsx'
import { Field, Modal, num } from '../ui.jsx'

export default function Masters() {
  const { masters, loadMasters, notify, byId } = useApp()
  const types = masters.types
  const [type, setType] = useState('district')
  const [parent, setParent] = useState('')
  const [edit, setEdit] = useState(null)
  const [errors, setErrors] = useState({})
  const hasParent = type === 'constituency' || type === 'cdpo_block'
  const districts = masters.items.filter((m) => m.type === 'district')
  const items = masters.items.filter((m) => m.type === type && (!hasParent || !parent || m.parent_id === Number(parent)))

  const save = async () => {
    setErrors({})
    try {
      if (edit.id) await api('/masters/' + edit.id, { method: 'PUT', body: edit })
      else await api('/masters', { method: 'POST', body: { ...edit, type, parent_id: hasParent ? edit.parent_id || parent : null } })
      await loadMasters(); setEdit(null); notify('Saved')
    } catch (e) { setErrors(e.errors || {}); notify(e.message, 'err') }
  }
  const toggle = async (m) => { await api('/masters/' + m.id, { method: 'PUT', body: { active: !m.active } }); await loadMasters(); notify(m.active ? 'Deactivated – no longer offered in forms' : 'Activated') }
  const remove = async (m) => {
    if (!confirm(`Delete “${m.name}”?`)) return
    try { await api('/masters/' + m.id, { method: 'DELETE' }); await loadMasters(); notify('Deleted') } catch (e) { notify(e.message, 'err') }
  }

  return (
    <>
      <div className="page-h">
        <div><h1>Master data</h1><p>Manage every dropdown used in the survey form. Deactivate (rather than delete) entries that already have records.</p></div>
        <button className="btn primary" onClick={() => { setErrors({}); setEdit({ name: '', name_hi: '', target: '', parent_id: parent }) }}><Plus size={16} />Add {types[type]?.replace(/s$/, '').toLowerCase()}</button>
      </div>
      <div className="tabs">{Object.entries(types).map(([k, l]) => <button key={k} className={type === k ? 'on' : ''} onClick={() => { setType(k); setParent('') }}>{l}<span style={{ opacity: .7 }}> · {masters.items.filter((m) => m.type === k).length}</span></button>)}</div>
      {hasParent && <div className="filters"><select value={parent} onChange={(e) => setParent(e.target.value)}><option value="">All districts</option>{districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>}
      <div className="tablewrap"><table>
        <thead><tr><th>Name</th><th>Name (हिन्दी)</th>{hasParent && <th>District</th>}{type === 'district' && <th className="right">Survey target</th>}<th>Status</th><th className="right">Actions</th></tr></thead>
        <tbody>
          {items.map((m) => (
            <tr key={m.id} style={m.active ? null : { opacity: .55 }}>
              <td><b>{m.name}</b></td><td>{m.name_hi || '—'}</td>{hasParent && <td>{byId[m.parent_id]?.name}</td>}{type === 'district' && <td className="right">{m.target ? num(m.target) : '—'}</td>}
              <td><span className={`chip ${m.active ? 'ok' : ''}`}>{m.active ? 'Active' : 'Inactive'}</span></td>
              <td className="right nowrap">
                <button className="btn sm ghost" title="Edit" onClick={() => { setErrors({}); setEdit({ ...m }) }}><Pencil size={14} /></button>
                <button className="btn sm ghost" title={m.active ? 'Deactivate' : 'Activate'} onClick={() => toggle(m)}><Power size={14} /></button>
                <button className="btn sm ghost danger" title="Delete" onClick={() => remove(m)}><Trash2 size={14} /></button>
              </td>
            </tr>))}
          {!items.length && <tr><td colSpan="6" className="empty">Nothing here yet.</td></tr>}
        </tbody>
      </table></div>
      {edit && (
        <Modal title={`${edit.id ? 'Edit' : 'Add'} ${types[type]?.replace(/s$/, '').toLowerCase()}`} onClose={() => setEdit(null)}
          footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={save}>Save</button></>}>
          <div style={{ display: 'grid', gap: 14 }}>
            {hasParent && !edit.id && <Field label="District" req error={errors.parent_id}><select value={edit.parent_id} onChange={(e) => setEdit({ ...edit, parent_id: e.target.value })}><option value="">Select…</option>{districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>}
            <Field label="Name (English)" req error={errors.name}><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus /></Field>
            <Field label="Name (हिन्दी)"><input value={edit.name_hi || ''} onChange={(e) => setEdit({ ...edit, name_hi: e.target.value })} /></Field>
            {type === 'district' && <Field label="Survey target (number of women)" hint="Used for progress bars on the dashboard"><input type="number" min="0" value={edit.target || ''} onChange={(e) => setEdit({ ...edit, target: e.target.value })} /></Field>}
          </div>
        </Modal>
      )}
    </>
  )
}
