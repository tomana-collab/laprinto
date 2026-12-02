import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../contexts/AuthContext'
import { useNav } from '../contexts/NavContext'
import { useLiveReload } from '../lib/useLive'
import { formatDateDots } from '../lib/format'
import { useSort, sortRows, SortTh } from '../lib/sort'
import ExportButtons from '../components/ExportButtons'
import LedgerCheck from '../components/LedgerCheck'
import { today, money, PAY, PAYERS, METHODS, payClass, receiptNet, receiptGross, owed, paidOf, isPaidAny, paymentPatch, ledgerPatch } from '../lib/receipts'

// הנה״ח → ספקים: כל תעודות הספקים לפי חודש וספק — מה פתוח, מה שולם, איך ומתי, מה נקלט ומה נבדק מול הכרטסת.
// הנתונים הם אותן תעודות שבקליטת תעודות (stock_receipts). כל הסכומים כולל מע״מ, כמו בחשבונית, אלא אם כתוב אחרת.
const NONE = 'none' // תעודות בלי ספק
const supKey = r => r.supplier_id || NONE
const supName = r => r.suppliers?.name || 'ללא ספק'
const delivered = r => (r.status || 'סופק') === 'סופק'
const sum = (list, f) => list.reduce((a, r) => a + f(r), 0)
const r2 = n => Math.round(n * 100) / 100

export default function Ledger() {
  const { user } = useAuth()
  const { openRecord } = useNav()
  const [all, setAll] = useState(null)
  const [error, setError] = useState('')
  const [month, setMonth] = useState('')      // YYYY-MM, ריק = כל החודשים
  const [basis, setBasis] = useState('doc')   // החודש לפי: doc = תאריך התעודה, paid = תאריך התשלום
  const [supplier, setSupplier] = useState('')
  const [pay, setPay] = useState('all')       // all | open | paid | none
  const [arrived, setArrived] = useState('')  // '' | yes | no
  const [checked, setChecked] = useState('')  // '' | yes | no
  const [q, setQ] = useState('')
  const [sort, onSort] = useSort({ key: 'date', dir: 'desc' })
  const [sel, setSel] = useState(() => new Set())
  const [bulk, setBulk] = useState({ date: today(), method: '', payer: '', ref: '' })
  const [busy, setBusy] = useState(false)

  async function load() {
    const { data, error: e } = await supabase.from('stock_receipts')
      .select('*, suppliers(name), stock_receipt_items(id, quantity, unit_cost, discount_percent)')
      .order('doc_date', { ascending: false }).order('created_at', { ascending: false })
    if (e) { setError(e.message); setAll(a => a || []); return }
    setAll(data)
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['stock_receipts', 'stock_receipt_items'])

  async function patch(ids, p) {
    setError('')
    setAll(list => list.map(x => ids.includes(x.id) ? { ...x, ...p } : x))
    const { data, error: e } = await supabase.from('stock_receipts').update(p).in('id', ids).select('id')
    if (e || data.length !== ids.length) { setError(e?.message || 'חלק מהתעודות לא נשמרו'); load(); return false }
    return true
  }

  if (all === null) return <div className="loading">טוען ספקים...</div>

  const inMonth = (r, b = basis) => !month || String((b === 'paid' ? r.paid_at : r.doc_date) || '').slice(0, 7) === month
  // בלי חודש, "לפי תאריך תשלום" מציג רק תעודות ששולם עליהן
  const inPeriod = r => inMonth(r) && (basis === 'doc' || isPaidAny(r))
  const period = all.filter(inPeriod)
  const mine = supplier ? period.filter(r => supKey(r) === supplier) : period
  const needle = q.trim().toLowerCase()
  const payHit = (r, k = pay) => k === 'all' ? true : k === 'open' ? owed(r) > 0 : k === 'paid' ? r.payment_status === 'שולם' : !r.payment_status
  const shown = mine.filter(r => payHit(r)
    && (!arrived || delivered(r) === (arrived === 'yes'))
    && (!checked || !!r.ledger_checked_at === (checked === 'yes'))
    && (!needle || `${r.doc_number || ''} ${supName(r)} ${r.payment_ref || ''} ${r.notes || ''}`.toLowerCase().includes(needle)))
  const rows = sortRows(shown, {
    date: r => r.doc_date || '', supplier: supName, doc: r => r.doc_number || '', status: r => r.status || 'סופק',
    total: receiptGross, pay: r => r.payment_status || '', paid: paidOf, open: owed, paidAt: r => r.paid_at || '',
    method: r => r.payment_method || '', payer: r => r.paid_by || '', checked: r => r.ledger_checked_at || '',
  }, sort)

  // כל הספקים שיש להם תעודות, עם סיכום לתקופה וחוב כולל (לא תלוי בחודש)
  const suppliers = [...new Map(all.map(r => [supKey(r), supName(r)]))].map(([id, name]) => {
    const p = period.filter(r => supKey(r) === id), a = all.filter(r => supKey(r) === id)
    return { id, name, count: p.length, total: sum(p, receiptGross), paid: sum(p, paidOf), open: sum(p, owed), openAll: sum(a, owed), checked: p.filter(r => r.ledger_checked_at).length }
  }).sort((a, b) => b.openAll - a.openAll || a.name.localeCompare(b.name, 'he'))

  const scope = supplier ? all.filter(r => supKey(r) === supplier) : all
  const openAll = sum(scope, owed)
  const net = sum(mine, receiptNet), gross = sum(mine, receiptGross)
  const unmarked = mine.filter(r => !r.payment_status)
  const paidInMonth = scope.filter(r => isPaidAny(r) && inMonth(r, 'paid'))
  const waiting = mine.filter(r => !delivered(r))
  const monthLabel = m => new Date(`${m}-01T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })
  const monthName = month ? monthLabel(month) : 'כל החודשים'
  // החודש הנוכחי וכל חודש שיש בו תעודה או תשלום, מהחדש לישן
  const months = [...new Set([today(), ...all.flatMap(r => [r.doc_date, r.paid_at])].filter(Boolean).map(d => String(d).slice(0, 7)))].sort().reverse()

  // סימון מרובה: רק תעודות שמוצגות עכשיו
  const picked = rows.filter(r => sel.has(r.id))
  const toPay = picked.filter(r => r.payment_status !== 'שולם')
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  async function payPicked() {
    if (!bulk.date || bulk.date > today()) { setError('תאריך התשלום לא תקין'); return }
    if (!window.confirm(`לסמן ${toPay.length} תעודות כשולמו, בסך ${money(sum(toPay, owed) + sum(toPay.filter(r => !r.payment_status), receiptGross))}?`)) return
    setBusy(true)
    const ok = await patch(toPay.map(r => r.id), { payment_status: 'שולם', paid_amount: null, paid_at: bulk.date, payment_method: bulk.method || null, paid_by: bulk.payer || null, payment_ref: bulk.ref.trim() || null })
    setBusy(false)
    if (ok) { setSel(new Set()); setBulk(b => ({ ...b, ref: '' })) }
  }
  async function checkPicked() {
    setBusy(true)
    const ids = picked.filter(r => !r.ledger_checked_at).map(r => r.id)
    if (!ids.length || await patch(ids, ledgerPatch(true, user?.email))) setSel(new Set())
    setBusy(false)
  }

  const savePaidAmount = (r, v) => {
    if (v === '' || Number(v) === Number(r.paid_amount)) return
    if (!(Number(v) >= 0)) { setError('סכום לא תקין'); return }
    if (Number(v) > receiptGross(r)) { setError(`בתעודה ${r.doc_number || ''} הסכום ששולם גדול מסה״כ התעודה (${money(receiptGross(r))})`); return }
    patch([r.id], { paid_amount: Number(v) })
  }

  return (
    <div>
      <div className="module-head">
        <h2>🏢 ספקים</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <ExportButtons name="sapakim" title={`ספקים · ${monthName}${supplier ? ` · ${suppliers.find(s => s.id === supplier)?.name || ''}` : ''}`} getData={() => ({
            headers: ['תאריך', 'ספק', 'מס׳ תעודה', 'אספקה', 'לפני מע״מ', 'מע״מ', 'כולל מע״מ', 'תשלום', 'שולם', 'פתוח', 'מתי שולם', 'איך שולם', 'אסמכתא', 'מי שילם', 'נבדק מול כרטסת'],
            rows: rows.map(r => [formatDateDots(r.doc_date), supName(r), r.doc_number || '', delivered(r) ? 'נקלט' : 'בהמתנה לאספקה', r2(receiptNet(r)), r2(receiptGross(r) - receiptNet(r)), receiptGross(r),
              r.payment_status || 'לא סומן', paidOf(r), owed(r), formatDateDots(r.paid_at), r.payment_method || '', r.payment_ref || '', r.paid_by || '', r.ledger_checked_at ? '✓' : '']),
          })} />
        </div>
      </div>
      {error && <div className="err-inline">{error}</div>}

      <div className="cmp-filters">
        <select value={month} onChange={e => setMonth(e.target.value)}>
          <option value="">כל החודשים</option>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <select value={supplier} onChange={e => setSupplier(e.target.value)}>
          <option value="">כל הספקים</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={basis} onChange={e => setBasis(e.target.value)} title="לפי איזה תאריך החודש נקבע">
          <option value="doc">לפי תאריך התעודה</option>
          <option value="paid">לפי תאריך התשלום</option>
        </select>
        <select value={arrived} onChange={e => setArrived(e.target.value)}>
          <option value="">נקלט ובהמתנה</option>
          <option value="yes">רק מה שנקלט</option>
          <option value="no">רק בהמתנה לאספקה</option>
        </select>
        <select value={checked} onChange={e => setChecked(e.target.value)}>
          <option value="">כרטסת: הכל</option>
          <option value="yes">נבדק מול כרטסת</option>
          <option value="no">לא נבדק מול כרטסת</option>
        </select>
        <input type="search" className="search-input" value={q} onChange={e => setQ(e.target.value)} placeholder="חיפוש לפי מס׳ תעודה, ספק או אסמכתא" />
        {supplier && supplier !== NONE && <button type="button" className="cmp-tool" onClick={() => openRecord('suppliers', supplier)}>📇 פרטי הספק</button>}
      </div>

      <div className="summary-row wide">
        <div className="summary-card"><span>סה״כ תעודות · {monthName} · {mine.length} תעודות · לפני מע״מ {money(net)} · מע״מ {money(gross - net)}</span><b>{money(gross)}</b></div>
        <div className="summary-card"><span>שולם מתוך התעודות האלה</span><b className="pos">{money(sum(mine, paidOf))}</b></div>
        <div className="summary-card"><span>פתוח מתוך התעודות האלה · {mine.filter(r => owed(r) > 0).length} תעודות</span><b className={sum(mine, owed) > 0 ? 'neg' : 'pos'}>{money(sum(mine, owed))}</b></div>
        {month && <div className="summary-card"><span>שולם בפועל ב{monthName} (לפי תאריך התשלום, גם על תעודות מחודשים אחרים)</span><b>{money(sum(paidInMonth, paidOf))}</b></div>}
        {month && <div className="summary-card"><span>סה״כ חוב פתוח עד היום, כל החודשים</span><b className={openAll > 0 ? 'neg' : 'pos'}>{money(openAll)}</b></div>}
        <div className="summary-card"><span>נבדקו מול כרטסת{waiting.length ? ` · ${waiting.length} תעודות בהמתנה לאספקה` : ''}</span><b>{mine.filter(r => r.ledger_checked_at).length} / {mine.length}</b></div>
        {unmarked.length > 0 && <div className="summary-card"><span>לא סומן להן תשלום · {unmarked.length} תעודות (לא נספרות כשולם או כפתוח)</span><b>{money(sum(unmarked, receiptGross))}</b></div>}
      </div>

      {!supplier && suppliers.length > 1 && (
        <div className="table-wrap" style={{ marginBottom: 14 }}>
          <table className="data-table">
            <thead><tr><th>ספק</th><th>תעודות</th><th>סה״כ</th><th>שולם</th><th>פתוח</th>{month && <th>חוב כולל עד היום</th>}<th>נבדקו מול כרטסת</th></tr></thead>
            <tbody>
              {suppliers.filter(s => s.count || s.openAll > 0).map(s => (
                <tr key={s.id} onClick={() => setSupplier(s.id)} title="לחיצה מציגה רק את הספק הזה">
                  <td><b>{s.name}</b></td><td>{s.count}</td><td>{money(s.total)}</td><td className="pos">{money(s.paid)}</td>
                  <td className={s.open > 0 ? 'neg' : ''}>{money(s.open)}</td>{month && <td className={s.openAll > 0 ? 'neg' : ''}>{money(s.openAll)}</td>}<td>{s.checked} / {s.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="status-filter">
        {[['all', 'הכל'], ['open', 'פתוח'], ['paid', 'שולם'], ['none', 'לא סומן']].map(([k, l]) => (
          <button key={k} className={pay === k ? 'active' : ''} onClick={() => setPay(k)}>{l} <span style={{ opacity: 0.6 }}>({mine.filter(r => payHit(r, k)).length})</span></button>
        ))}
      </div>

      {picked.length > 0 && (
        <div className="ledger-bulk">
          <b>{picked.length} תעודות · {money(sum(picked, receiptGross))}</b>
          {toPay.length > 0 && <>
            <label>תאריך תשלום <input type="date" max={today()} value={bulk.date} onChange={e => setBulk({ ...bulk, date: e.target.value })} /></label>
            <select value={bulk.method} onChange={e => setBulk({ ...bulk, method: e.target.value })}><option value="">איך שולם</option>{METHODS.map(m => <option key={m}>{m}</option>)}</select>
            <select value={bulk.payer} onChange={e => setBulk({ ...bulk, payer: e.target.value })}><option value="">מי שילם</option>{PAYERS.map(m => <option key={m}>{m}</option>)}</select>
            <input value={bulk.ref} placeholder="אסמכתא (לא חובה)" onChange={e => setBulk({ ...bulk, ref: e.target.value })} />
            <button type="button" className="btn-add" disabled={busy} onClick={payPicked}>סמן {toPay.length} כשולמו</button>
          </>}
          <button type="button" className="cmp-tool" disabled={busy} onClick={checkPicked}>✓ נבדקו מול כרטסת</button>
          <button type="button" className="link-btn" onClick={() => setSel(new Set())}>ביטול בחירה</button>
        </div>
      )}

      <div className="table-wrap ledger-table">
        <table className="data-table">
          <thead><tr>
            <th><input type="checkbox" aria-label="בחירת כל התעודות" checked={rows.length > 0 && picked.length === rows.length} onChange={e => setSel(e.target.checked ? new Set(rows.map(r => r.id)) : new Set())} /></th>
            <SortTh k="date" sort={sort} onSort={onSort}>תאריך</SortTh>
            {!supplier && <SortTh k="supplier" sort={sort} onSort={onSort}>ספק</SortTh>}
            <SortTh k="doc" sort={sort} onSort={onSort}>תעודה</SortTh>
            <SortTh k="status" sort={sort} onSort={onSort}>אספקה</SortTh>
            <SortTh k="total" sort={sort} onSort={onSort}>סכום כולל מע״מ</SortTh>
            <SortTh k="pay" sort={sort} onSort={onSort}>תשלום</SortTh>
            <SortTh k="open" sort={sort} onSort={onSort}>פתוח</SortTh>
            <SortTh k="paidAt" sort={sort} onSort={onSort}>מתי שולם</SortTh>
            <SortTh k="method" sort={sort} onSort={onSort}>איך שולם</SortTh>
            <SortTh k="payer" sort={sort} onSort={onSort}>מי שילם</SortTh>
            <SortTh k="checked" sort={sort} onSort={onSort}>כרטסת</SortTh>
          </tr></thead>
          <tbody>
            {rows.length > 0 && (
              <tr className="totals-row">
                <td colSpan={supplier ? 4 : 5}>סה״כ ({rows.length} תעודות)</td>
                <td>{money(sum(rows, receiptGross))}</td>
                <td>שולם {money(sum(rows, paidOf))}</td>
                <td>{money(sum(rows, owed))}</td>
                <td colSpan={3}></td>
                <td>{rows.filter(r => r.ledger_checked_at).length}/{rows.length}</td>
              </tr>
            )}
            {rows.length === 0 && <tr><td className="empty-col" colSpan={12}>אין תעודות לפי הסינון הזה</td></tr>}
            {rows.map(r => {
              const paid = isPaidAny(r)
              return (
                <tr key={r.id} className={sel.has(r.id) ? 'sel' : ''} style={{ cursor: 'default' }}>
                  <td><input type="checkbox" aria-label={`בחירת תעודה ${r.doc_number || ''}`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} /></td>
                  <td>{formatDateDots(r.doc_date)}</td>
                  {!supplier && <td>{supName(r)}</td>}
                  <td><a href="#" title="פתיחת התעודה" onClick={e => { e.preventDefault(); openRecord('receipts', r.id) }}>{r.doc_number || 'בלי מספר'}</a></td>
                  <td><span className={delivered(r) ? 'pos' : 'neg'}>{delivered(r) ? 'נקלט' : 'בהמתנה'}</span></td>
                  <td><b>{money(receiptGross(r))}</b><div className="cmp-sub">לפני מע״מ {money(receiptNet(r))}</div></td>
                  <td>
                    <select className={`pay-select ${payClass(r.payment_status)}`} value={r.payment_status || ''} onChange={e => patch([r.id], paymentPatch(r, e.target.value))}>
                      <option value="">לא סומן</option>
                      {PAY.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                    {r.payment_status === 'שולם חלקית' && <div style={{ marginTop: 4 }}><input key={r.paid_amount ?? ''} type="number" min="0" step="0.01" style={{ width: 110 }} placeholder="כמה שולם ₪" defaultValue={r.paid_amount ?? ''} onBlur={e => savePaidAmount(r, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.target.blur() }} /></div>}
                  </td>
                  <td className={owed(r) > 0 ? 'neg' : ''}>{r.payment_status ? money(owed(r)) : '—'}</td>
                  <td>{paid ? <input key={r.paid_at || ''} type="date" max={today()} defaultValue={r.paid_at || ''} onBlur={e => { const v = e.target.value; if (v && v !== r.paid_at && v <= today() && v >= '2020') patch([r.id], { paid_at: v }) }} /> : '—'}</td>
                  <td>{paid ? <>
                    <select value={r.payment_method || ''} onChange={e => patch([r.id], { payment_method: e.target.value || null })}><option value="">—</option>{METHODS.map(m => <option key={m} value={m}>{m}</option>)}</select>
                    {r.payment_ref && <div className="cmp-sub">{r.payment_ref}</div>}
                  </> : '—'}</td>
                  <td>{paid ? <select value={r.paid_by || ''} onChange={e => patch([r.id], { paid_by: e.target.value || null })}><option value="">—</option>{PAYERS.map(m => <option key={m} value={m}>{m}</option>)}</select> : '—'}</td>
                  <td><LedgerCheck receipt={r} onToggle={on => patch([r.id], ledgerPatch(on, user?.email))} /></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
