import { useState } from 'react'
import { supabase } from '../supabaseClient'
import { formatDateDots } from '../lib/format'
import { today, money, PAYERS, METHODS } from '../lib/receipts'
import { allocate, r2, sum, NONE } from '../lib/suppliers'
import { monthOptions } from './SupplierPaysTable'

// רישום תשלום לספק. הסכום מתחלק בין התעודות שסומנו, ואם לא סומן כלום: מהתעודה הפתוחה הישנה לחדשה. מה שנשאר = יתרת זכות
export default function SupplierPayment({ suppliers, supplierId = '', docIds = [], onClose, onSaved }) {
  const [sid, setSid] = useState(supplierId)
  const s = suppliers.find(x => x.id === sid)
  const open = s?.openDocs || []
  const [sel, setSel] = useState(() => new Set(docIds))
  const [amount, setAmount] = useState(() => docIds.length ? String(r2(sum(open.filter(d => docIds.includes(d.id)), d => d.open))) : '')
  const [typed, setTyped] = useState(false) // הסכום הוקלד ידנית: סימון תעודות לא משנה אותו
  const [date, setDate] = useState(today)
  const [forMonth, setForMonth] = useState('') // על איזה חודש התשלום. ריק = חודש התאריך
  const [method, setMethod] = useState('')
  const [payer, setPayer] = useState('')
  const [ref, setRef] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const chosen = open.filter(d => sel.has(d.id))
  const { alloc, left } = allocate(amount, chosen.length ? chosen : open)
  const part = new Map(alloc.map(a => [a.id, a.amount]))
  function toggle(id) {
    const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id)
    setSel(n)
    if (!typed) setAmount(n.size ? String(r2(sum(open.filter(d => n.has(d.id)), d => d.open))) : '')
  }
  async function save() {
    setError('')
    if (!s) { setError('בחר ספק'); return }
    if (!(Number(amount) > 0)) { setError('הזן סכום'); return }
    if (!date || date > today()) { setError('תאריך התשלום לא תקין'); return }
    if (left > 0.005 && !window.confirm(`${money(left)} מהתשלום לא שייכים לתעודה פתוחה ויירשמו כיתרת זכות אצל ${s.name}. להמשיך?`)) return
    setBusy(true)
    const { error: e } = await supabase.rpc('record_supplier_payment', { p_supplier: s.id, p_amount: r2(Number(amount)), p_paid_at: date, p_method: method, p_ref: ref, p_paid_by: payer, p_notes: notes, p_alloc: alloc, p_for_month: forMonth || null })
    setBusy(false)
    if (e) { setError(e.message); return }
    onSaved(); onClose()
  }
  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <h2>רישום תשלום{supplierId && s ? ` ל${s.name}` : ' לספק'}</h2>
        <div className="fields-grid">
          {!supplierId && <div className="field full"><label>ספק</label>
            <select value={sid} onChange={e => { setSid(e.target.value); setSel(new Set()); if (!typed) setAmount('') }}>
              <option value="">בחר ספק</option>
              {suppliers.filter(x => x.id !== NONE).map(x => <option key={x.id} value={x.id}>{x.name}{x.balance > 0 ? ` · חוב ${money(x.balance)}` : ''}</option>)}
            </select></div>}
          <div className="field"><label>סכום ששולם (₪, כולל מע״מ)</label><input type="number" min="0" step="0.01" autoFocus value={amount} onChange={e => { setAmount(e.target.value); setTyped(e.target.value !== '') }} /></div>
          <div className="field"><label>תאריך תשלום</label><input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} /></div>
          <div className="field"><label>על חודש (בסיכומים)</label><select value={forMonth} onChange={e => setForMonth(e.target.value)}><option value="">חודש התאריך ({date.slice(0, 7).split('-').reverse().join('/')})</option>{monthOptions(date.slice(0, 7)).map(m => <option key={m} value={m}>{m.split('-').reverse().join('/')}</option>)}</select></div>
          <div className="field"><label>איך שולם</label><select value={method} onChange={e => setMethod(e.target.value)}><option value="">—</option>{METHODS.map(m => <option key={m}>{m}</option>)}</select></div>
          <div className="field"><label>מי שילם</label><select value={payer} onChange={e => setPayer(e.target.value)}><option value="">—</option>{PAYERS.map(m => <option key={m}>{m}</option>)}</select></div>
          <div className="field"><label>אסמכתא (לא חובה)</label><input value={ref} placeholder="מס׳ העברה / צ׳ק" onChange={e => setRef(e.target.value)} /></div>
          <div className="field"><label>הערה (לא חובה)</label><input value={notes} onChange={e => setNotes(e.target.value)} /></div>
        </div>
        {s && (open.length ? <>
          <div className="cmp-sub" style={{ margin: '8px 0 6px' }}>על מה התשלום? אם לא מסמנים, הוא מכסה את הפתוחות מהישנה לחדשה. חוב נוכחי: <b>{money(s.balance)}</b></div>
          <div className="pay-docs">
            {open.map(d => (
              <label key={d.id}>
                <input type="checkbox" checked={sel.has(d.id)} onChange={() => toggle(d.id)} />
                <span>{formatDateDots(d.date)} · {d.label}<small>פתוח {money(d.open)}</small></span>
                <b className={part.get(d.id) ? 'pos' : 'cmp-sub'}>{part.get(d.id) ? (part.get(d.id) + 0.005 >= d.open ? '✓ ' : 'חלקי ') + money(part.get(d.id)) : '—'}</b>
              </label>
            ))}
          </div>
        </> : <div className="cmp-sub" style={{ marginTop: 8 }}>אין תעודות פתוחות לספק הזה. התשלום יירשם כיתרת זכות.</div>)}
        {s && Number(amount) > 0 && <div style={{ marginTop: 10 }}>
          אחרי התשלום: <b className={s.balance - Number(amount) > 0.005 ? 'neg' : 'pos'}>{s.balance - Number(amount) < -0.005 ? `יתרת זכות ${money(Number(amount) - s.balance)}` : `נשאר חוב ${money(Math.max(0, s.balance - Number(amount)))}`}</b>
        </div>}
        {error && <div className="err-inline">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>ביטול</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'שומר…' : 'רישום התשלום'}</button>
        </div>
      </div>
    </div>
  )
}
