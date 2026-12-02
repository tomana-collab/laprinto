import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../contexts/AuthContext'
import { useLiveReload } from '../lib/useLive'
import { formatDateDots } from '../lib/format'
import { useSort, sortRows, SortTh } from '../lib/sort'
import { today, money, PAYERS, METHODS, ledgerPatch } from '../lib/receipts'
import { buildSuppliers, allocate, sum, NONE } from '../lib/suppliers'
import { MODULES } from '../modules/moduleConfigs'
import { EditModal, emptyForm, saveRecord } from '../modules/GenericModule'
import ExportButtons from '../components/ExportButtons'
import SupplierCard from '../components/SupplierCard'
import SupplierPayment from '../components/SupplierPayment'
import SupplierPaysTable from '../components/SupplierPaysTable'
import SupplierReturns from '../components/SupplierReturns'
import { SUPPLIER_RETURN } from '../lib/pricing'

// הנה״ח → ספקים: מי הספקים, כמה קנינו ושילמנו, וכמה אנחנו עומדים עם כל אחד עכשיו. לחיצה על ספק פותחת את הכרטסת שלו.
// התעודות עצמן נקלטות בקליטת תעודות; כאן רואים אותן לפי ספק ורושמים תשלומים (supplier_payments).
const SUPPLIER = MODULES.suppliers
const monthLabel = m => new Date(`${m}-01T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })

export default function Ledger() {
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('suppliers') // suppliers | pays | returns
  const [openId, setOpenId] = useState('')
  const [month, setMonth] = useState('')
  const [q, setQ] = useState('')
  const [only, setOnly] = useState('all') // all | debt | active
  const [payer, setPayer] = useState('')
  const [method, setMethod] = useState('')
  const [paying, setPaying] = useState(null) // { supplierId, docIds }
  const [editing, setEditing] = useState(null) // פרטי ספק
  const [formError, setFormError] = useState('')
  const [sort, onSort] = useSort({ key: 'balance', dir: 'desc' })

  async function load() {
    const [s, r, x, p, b] = await Promise.all([
      supabase.from('suppliers').select('*').order('name'),
      supabase.from('stock_receipts').select('*, stock_receipt_items(id, quantity, unit_cost, discount_percent)'),
      supabase.from('expenses').select('*, team_members(full_name)'), // לעובד שאינו אדמין חוזר ריק (RLS)
      supabase.from('supplier_payments').select('*, supplier_payment_allocations(id, receipt_id, expense_id, amount)'),
      supabase.from('stock_writeoffs').select('*, products(name)').eq('kind', SUPPLIER_RETURN),
    ])
    const err = [s, r, x, p, b].find(z => z.error)
    if (err) { setError(err.error.message); setData(d => d || { suppliers: [], receipts: [], expenses: [], payments: [], returns: [] }); return }
    setData({ suppliers: s.data, receipts: r.data, expenses: x.data, payments: p.data, returns: b.data })
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['stock_receipts', 'stock_receipt_items', 'supplier_payments', 'stock_writeoffs'])
  const list = useMemo(() => data ? buildSuppliers(data) : null, [data])
  if (!list) return <div className="loading">טוען ספקים...</div>

  const inMonth = x => !month || x.date.slice(0, 7) === month
  const months = [...new Set([today().slice(0, 7), ...list.flatMap(s => [...s.docs, ...s.pays, ...s.returns]).map(x => x.date.slice(0, 7))])].filter(Boolean).sort().reverse()
  const period = month ? monthLabel(month) : 'כל התקופה'

  async function run(promise) {
    setError('')
    const { error: e } = await promise
    if (e) setError(e.message)
    load()
  }
  const checkDocs = (ids, on) => run(supabase.from('stock_receipts').update(ledgerPatch(on, user?.email)).in('id', ids))
  const deletePay = p => {
    if (window.confirm(`לבטל את התשלום של ${money(p.amount)} ל${p.supplier.name}? ${p.docs.length ? 'המסמכים ששולמו בו יחזרו להיות פתוחים.' : ''}`)) run(supabase.rpc('delete_supplier_payment', { p_payment: p.id }))
  }
  // "על חודש": תשלום רשום דרך הפונקציה, ותעודה / הוצאה שסומנו "שולם" ישר: על המסמכים עצמם
  const setPayMonth = (p, m) => {
    const value = m === p.date.slice(0, 7) ? '' : m
    if (p.source === 'payment') return run(supabase.rpc('set_supplier_payment_month', { p_payment: p.id, p_month: value }))
    const ids = kind => p.docs.filter(d => d.kind === kind).map(d => d.id)
    return run(Promise.all([
      ids('goods').length && supabase.from('stock_receipts').update({ paid_for_month: value || null }).in('id', ids('goods')),
      ids('expense').length && supabase.from('expenses').update({ paid_for_month: value || null }).in('id', ids('expense')),
    ].filter(Boolean)).then(rs => rs.find(r => r.error) || {}))
  }
  const allocatePay = p => {
    const { alloc } = allocate(p.credit, p.supplier.openDocs)
    if (!alloc.length) { window.alert('היתרה לא מספיקה לכיסוי הוצאה כללית, שמשולמת רק במלואה.'); return }
    const names = alloc.map(a => p.supplier.openDocs.find(d => d.id === a.id)).map((d, i) => `${d.label}: ${money(alloc[i].amount)}`).join('\n')
    if (window.confirm(`לשייך את יתרת התשלום לפי הפירוט הזה?\n${names}`)) run(supabase.rpc('allocate_supplier_payment', { p_payment: p.id, p_alloc: alloc }))
  }
  async function saveSupplier(form) {
    if (!String(form.name || '').trim()) { setFormError('חסר שם הספק'); return }
    const msg = await saveRecord(SUPPLIER, editing, form, user?.email)
    if (msg) { setFormError(msg); return }
    setEditing(null); load()
  }
  async function deleteSupplier() {
    const s = list.find(x => x.id === editing.id)
    if (s && (s.docs.length || s.pays.length || s.returns.length)) { setFormError('לספק יש תעודות, הוצאות, תשלומים או החזרות, ולכן אי אפשר למחוק אותו'); return }
    if (!window.confirm(`למחוק את הספק ${editing.name}? אי אפשר לבטל.`)) return
    const { error: e } = await supabase.from('suppliers').delete().eq('id', editing.id)
    if (e) { setFormError(e.message); return }
    setEditing(null); setOpenId(''); load()
  }
  const modals = <>
    {paying && <SupplierPayment suppliers={list} supplierId={paying.supplierId} docIds={paying.docIds} onClose={() => setPaying(null)} onSaved={load} />}
    {editing && <EditModal key={editing.id || 'new'} config={SUPPLIER} initial={editing} error={formError} title={editing.id ? `פרטי הספק: ${editing.name}` : 'ספק חדש'}
      onCancel={() => setEditing(null)} onSave={saveSupplier} onDelete={editing.id ? deleteSupplier : null} />}
  </>

  const current = openId && list.find(s => s.id === openId)
  if (current) return <>
    {error && <div className="err-inline">{error}</div>}
    <SupplierCard key={current.id} s={current} month={month} months={months} monthLabel={monthLabel} setMonth={setMonth} onBack={() => setOpenId('')}
      onEdit={() => { setFormError(''); setEditing(data.suppliers.find(x => x.id === current.id)) }} onPay={docIds => setPaying({ supplierId: current.id, docIds })}
      onCheck={checkDocs} onDelete={deletePay} onAllocate={allocatePay} onMonth={setPayMonth} onChanged={load} />
    {modals}
  </>

  const needle = q.trim().toLowerCase()
  const rows = list.map(s => {
    const docs = s.docs.filter(inMonth)
    return { s, goods: sum(docs.filter(d => d.kind === 'goods'), d => d.gross), expenses: sum(docs.filter(d => d.kind === 'expense'), d => d.gross), paid: sum(s.pays.filter(inMonth), p => p.amount), returned: sum(s.returns.filter(inMonth), x => x.gross), count: docs.length }
  })
  const shown = sortRows(rows
    .filter(r => only === 'debt' ? r.s.balance > 0.005 : only === 'active' ? r.count > 0 || r.paid > 0 || r.returned > 0 : true)
    .filter(r => !needle || `${r.s.name} ${r.s.contact_person || ''} ${r.s.phone || ''} ${r.s.products_supplied || ''}`.toLowerCase().includes(needle)), {
    name: r => r.s.name, goods: r => r.goods, expenses: r => r.expenses, paid: r => r.paid, returned: r => r.returned, balance: r => r.s.balance, last: r => r.s.lastPay?.date || '',
  }, sort)
  const debt = sum(list.filter(s => s.balance > 0), s => s.balance), credit = sum(list.filter(s => s.balance < 0), s => -s.balance)
  const returns = list.flatMap(s => s.returns), waitingCredit = sum(returns.filter(x => !x.credited), x => x.gross)
  const pays = list.flatMap(s => s.pays).filter(inMonth)
    .filter(p => (!payer || p.payer === payer) && (!method || p.method === method) && (!needle || `${p.supplier.name} ${p.ref} ${p.notes} ${p.docs.map(d => d.name).join(' ')}`.toLowerCase().includes(needle)))
    .sort((a, b) => b.date.localeCompare(a.date))

  return (
    <div>
      <div className="module-head">
        <h2>🏢 ספקים</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {tab === 'suppliers'
            ? <ExportButtons key="s" name="sapakim" title={`ספקים · ${period}`} getData={() => ({
              headers: ['ספק', 'איש קשר', 'טלפון', 'תעודות סחורה', 'הוצאות כלליות', 'שולם', 'הוחזר', 'יתרה לתשלום היום', 'תשלום אחרון'],
              rows: shown.map(r => [r.s.name, r.s.contact_person || '', r.s.phone || '', r.goods, r.expenses, r.paid, r.returned, r.s.balance, formatDateDots(r.s.lastPay?.date)]) })} />
            : tab === 'pays' && <ExportButtons key="p" name="tashlumim" title={`תשלומים לספקים · ${period}`} getData={() => ({
              headers: ['תאריך', 'ספק', 'סכום', 'איך שולם', 'אסמכתא', 'מי שילם', 'על מה', 'הערה'],
              rows: pays.map(p => [formatDateDots(p.date), p.supplier.name, p.amount, p.method, p.ref, p.payer, p.docs.map(d => d.name).join(', '), p.notes]) })} />}
          <button className="btn-add" onClick={() => { setFormError(''); setEditing(emptyForm(SUPPLIER)) }}>+ ספק חדש</button>
          <button className="btn-add" onClick={() => setPaying({ supplierId: '', docIds: [] })}>💳 רישום תשלום</button>
        </div>
      </div>
      {error && <div className="err-inline">{error}</div>}

      <div className="summary-row wide">
        <div className="summary-card"><span>חייבים לספקים, נכון לעכשיו · {list.filter(s => s.balance > 0.005).length} ספקים</span><b className={debt > 0.005 ? 'neg' : 'pos'}>{money(debt)}</b></div>
        <div className="summary-card"><span>תעודות והוצאות · {period}</span><b>{money(sum(rows, r => r.goods + r.expenses))}</b></div>
        <div className="summary-card"><span>שילמנו · {period}</span><b className="pos">{money(sum(rows, r => r.paid))}</b></div>
        {returns.length > 0 && <div className="summary-card"><span>הוחזר לספקים · {period}{waitingCredit > 0.005 ? ` · ממתין לזיכוי ${money(waitingCredit)}` : ''}</span><b className="pos">{money(sum(rows, r => r.returned))}</b></div>}
        {credit > 0.005 && <div className="summary-card"><span>יתרת זכות שלנו אצל ספקים</span><b className="pos">{money(credit)}</b></div>}
      </div>

      <div className="status-filter">
        <button className={tab === 'suppliers' ? 'active' : ''} onClick={() => setTab('suppliers')}>ספקים ({list.filter(s => s.id !== NONE).length})</button>
        <button className={tab === 'pays' ? 'active' : ''} onClick={() => setTab('pays')}>כל התשלומים ({pays.length})</button>
        <button className={tab === 'returns' ? 'active' : ''} onClick={() => setTab('returns')}>החזרות ({returns.filter(inMonth).length})</button>
      </div>
      <div className="cmp-filters">
        <select value={month} onChange={e => setMonth(e.target.value)}><option value="">כל התקופה</option>{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
        {tab === 'suppliers' ? <select value={only} onChange={e => setOnly(e.target.value)}><option value="all">כל הספקים</option><option value="debt">רק מי שחייבים לו</option><option value="active">רק עם תנועה בתקופה</option></select>
          : tab === 'pays' && <>
            <select value={payer} onChange={e => setPayer(e.target.value)}><option value="">מי שילם: הכל</option>{PAYERS.map(x => <option key={x}>{x}</option>)}</select>
            <select value={method} onChange={e => setMethod(e.target.value)}><option value="">איך שולם: הכל</option>{METHODS.map(x => <option key={x}>{x}</option>)}</select>
          </>}
        <input type="search" className="search-input" value={q} onChange={e => setQ(e.target.value)} placeholder={tab === 'suppliers' ? 'חיפוש ספק, איש קשר או טלפון' : tab === 'returns' ? 'חיפוש לפי מוצר, ספק או תעודת זיכוי' : 'חיפוש לפי ספק, תעודה או אסמכתא'} />
      </div>

      {tab === 'returns' ? <SupplierReturns month={month} q={q} onSupplier={setOpenId} onChanged={load} /> : tab === 'pays' ? <SupplierPaysTable pays={pays} showSupplier onSupplier={setOpenId} onDelete={deletePay} onAllocate={allocatePay} onMonth={setPayMonth} /> : (
        <div className="table-wrap"><table className="data-table">
          <thead><tr>
            <SortTh k="name" sort={sort} onSort={onSort}>ספק</SortTh>
            <th>קשר</th>
            <SortTh k="goods" sort={sort} onSort={onSort}>תעודות סחורה</SortTh>
            <SortTh k="expenses" sort={sort} onSort={onSort}>הוצאות כלליות</SortTh>
            <SortTh k="paid" sort={sort} onSort={onSort}>שילמנו</SortTh>
            <SortTh k="returned" sort={sort} onSort={onSort}>הוחזר</SortTh>
            <SortTh k="balance" sort={sort} onSort={onSort}>חייבים עכשיו</SortTh>
            <SortTh k="last" sort={sort} onSort={onSort}>תשלום אחרון</SortTh>
            <th></th>
          </tr></thead>
          <tbody>
            {shown.length > 0 && <tr className="totals-row"><td colSpan={2}>סה״כ ({shown.length})</td><td>{money(sum(shown, r => r.goods))}</td><td>{money(sum(shown, r => r.expenses))}</td><td>{money(sum(shown, r => r.paid))}</td><td>{money(sum(shown, r => r.returned))}</td><td>{money(sum(shown, r => Math.max(0, r.s.balance)))}</td><td colSpan={2}></td></tr>}
            {shown.length === 0 && <tr><td className="empty-col" colSpan={9}>לא נמצאו ספקים</td></tr>}
            {shown.map(({ s, goods, expenses, paid, returned }) => (
              <tr key={s.id} title="לחיצה פותחת את הכרטסת" onClick={() => setOpenId(s.id)}>
                <td><b>{s.name}</b>{s.products_supplied && <div className="cmp-sub">{s.products_supplied}</div>}</td>
                <td>{s.contact_person || s.phone ? <>{s.contact_person}{s.phone && <div className="cmp-sub"><bdi dir="ltr">{s.phone}</bdi></div>}</> : '—'}</td>
                <td>{goods ? money(goods) : '—'}</td>
                <td>{expenses ? money(expenses) : '—'}</td>
                <td className={paid ? 'pos' : ''}>{paid ? money(paid) : '—'}</td>
                <td className={returned ? 'pos' : ''}>{returned ? money(returned) : '—'}</td>
                <td><b className={s.balance > 0.005 ? 'neg' : 'pos'}>{s.balance < -0.005 ? `זכות ${money(-s.balance)}` : money(Math.max(0, s.balance))}</b>{s.openDocs.length > 0 && <div className="cmp-sub">{s.openDocs.length} פתוחות</div>}</td>
                <td>{s.lastPay ? <>{formatDateDots(s.lastPay.date)}<div className="cmp-sub">{money(s.lastPay.amount)}</div></> : '—'}</td>
                <td onClick={e => e.stopPropagation()}>{s.id !== NONE && <button type="button" className="cmp-tool" onClick={() => setPaying({ supplierId: s.id, docIds: [] })}>💳 תשלום</button>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      {modals}
    </div>
  )
}
