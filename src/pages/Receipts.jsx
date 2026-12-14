import { useEffect, useState } from 'react'
import ExportButtons from '../components/ExportButtons'
import { supabase } from '../supabaseClient'
import { useAuth } from '../contexts/AuthContext'
import { formatDate, formatDateDots } from '../lib/format'
import { VAT_RATE, expenseNoVat, SUPPLIER_RETURN, returnNet, returnGross } from '../lib/pricing'
import { MODULES } from '../modules/moduleConfigs'
import { EditModal, emptyForm, saveRecord } from '../modules/GenericModule'
import { today, money, withVat, netCost, PAY, PAYERS, METHODS, payClass, receiptNet as total, receiptGross as gross, owed, paidOf, returnCover, fullPaid, paymentPatch, ledgerPatch } from '../lib/receipts'
import LedgerCheck from '../components/LedgerCheck'
import { useSort, sortRows, SortTh } from '../lib/sort'

const label = p => `${p.sku ? p.sku + ' · ' : ''}${p.name}`
const grossCost = i => (Number(i.unit_cost) || 0)
const r4 = n => Math.round(n * 10000) / 10000
// אחוז הנחה שהתקבל ממחיר מקורי ומחיר שהתקבל
const discountFrom = (orig, recv) => (Number(orig) > 0 && recv !== '' && Number.isFinite(Number(recv))) ? r4(Math.max(0, (1 - Number(recv) / Number(orig)) * 100)) : ''
const pct = (g, n) => g > 0 ? `${Math.round((1 - n / g) * 1000) / 10}%` : '—'
// הערת "היה זול יותר": רק בהפרש של יותר משקל ליחידה (הפרש קטן הוא בדרך כלל עיגול אגורות)
const MIN_GAP = 1
const EXPENSE = MODULES.expenses // שדות וטבלה של הוצאה כללית (moduleConfigs)
const monthLabel = m => new Date(`${m}-01T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0)
const NO_SUPPLIER = 'ללא ספק'
const emptyItem = () => ({ text: '', product_id: '', quantity: 1, unit_cost: '', discount_percent: '' })
// שורה בטיוטה: אם בינתיים המוצר נוסף לאתר, הטקסט שהוקלד (מק״ט או שם מלא) מזוהה לבד
function draftItem(it, products) {
  if (products.some(p => p.id === it.product_id)) return it
  const t = String(it.text || '').trim().toLowerCase()
  const p = t && products.find(x => String(x.sku || '').toLowerCase() === t || label(x).toLowerCase() === t)
  if (!p) return { ...it, product_id: '' }
  return { ...it, text: label(p), product_id: p.id, ...(!it.unit_cost ? { unit_cost: p.cost || '', discount_percent: p.supplier_discount_percent || '' } : {}) }
}
// יש תשלום שנרשם בדף הספקים: מצב התשלום משתנה רק משם
const hasPayment = r => (r.supplier_payment_allocations || []).length > 0
const PAY_NOTE = 'התשלום נרשם בדף הספקים. כדי לשנות, מבטלים אותו שם'

// תעודת סחורה והוצאה כללית באותה צורה, כדי שיוצגו ויסוכמו באותה טבלה
// cover = כמה מהתעודה קוזז מהחזרות לספק: לא נשאר לשלם אותו
const fromReceipt = (r, cover = 0) => ({
  kind: 'goods', id: r.id, row: r, date: String(r.doc_date || r.created_at || '').slice(0, 10), name: r.doc_number || '', supplier: r.suppliers?.name || NO_SUPPLIER,
  net: total(r), gross: gross(r), owed: Math.round(Math.max(0, owed(r) - cover) * 100) / 100, cover, paid: paidOf(r), status: r.payment_status === 'שולם חלקית' && cover > 0 && owed(r) - cover < 0.005 ? 'שולם' : r.payment_status || '', payer: r.paid_by || '',
})
const fromExpense = e => {
  const amount = Number(e.amount) || 0, paid = e.status === 'שולם'
  return {
    kind: 'expense', id: e.id, row: e, date: String(e.expense_date || e.created_at || '').slice(0, 10), name: e.title || '', supplier: e.suppliers?.name || NO_SUPPLIER,
    net: expenseNoVat(e), gross: amount, owed: paid ? 0 : amount, paid: paid ? amount : 0, status: e.status || '', payer: e.team_members?.full_name ? `${e.team_members.full_name} שילם` : '',
  }
}

// קליטת תעודות והוצאות: תעודת סחורה מוסיפה כמות למלאי של המוצרים שבה; הוצאה כללית (אדמין בלבד) היא סכום בלי מוצרים.
// נפתח על החודש הנוכחי.
// focusId: תעודה לפתוח מיד (מעבר מעמוד הספקים)
export default function Receipts({ focusId }) {
  const { user } = useAuth()
  const [receipts, setReceipts] = useState(null)
  const [products, setProducts] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [error, setError] = useState('')
  const [sort, onSort] = useSort()
  const [q, setQ] = useState('')
  const [view, setView] = useState('receipts') // receipts | lines
  const [payFilter, setPayFilter] = useState('all') // all | open | paid | none | unchecked
  const [editing, setEditing] = useState(null) // {} חדשה | תעודה קיימת (צפייה/מחיקה)
  const [expenses, setExpenses] = useState([])
  const [drafts, setDrafts] = useState([]) // תעודות שנשמרו כטיוטה ועוד לא נקלטו
  const [returns, setReturns] = useState([]) // סחורה שהוחזרה לספקים: יורדת מהסכומים ומהחוב
  const [members, setMembers] = useState([])
  const [editingExp, setEditingExp] = useState(null) // הוצאה כללית פתוחה לעריכה
  const [month, setMonth] = useState(() => today().slice(0, 7)) // ריק = כל החודשים
  const [type, setType] = useState('all') // all | goods | expense
  const [supplier, setSupplier] = useState('')
  const [payer, setPayerFilter] = useState('')
  const [invoiceOn, setInvoiceOn] = useState('')
  const [sel, setSel] = useState(() => new Set()) // הוצאות מסומנות (דיווח לרו״ח / מחיקה)
  const isAdmin = members.some(m => m.role === 'אדמין' && m.email?.toLowerCase() === user?.email?.toLowerCase())

  async function load() {
    setError('')
    const [r, p, s, x, t, b, d] = await Promise.all([
      supabase.from('stock_receipts')
        .select('*, suppliers(name), stock_receipt_items(id, product_id, quantity, unit_cost, discount_percent, products(name, sku)), supplier_payment_allocations(id)')
        .order('doc_date', { ascending: false }).order('created_at', { ascending: false }),
      supabase.from('products').select('id, name, sku, cost, supplier_discount_percent, wc_product_id, wc_parent_id').order('name'),
      supabase.from('suppliers').select('id, name').order('name'),
      supabase.from('expenses').select(`${EXPENSE.selectQuery}, supplier_payment_allocations(id)`).order('expense_date', { ascending: false }), // לעובד שאינו אדמין חוזר ריק (RLS)
      supabase.from('team_members').select('id, full_name, email, role'),
      supabase.from('stock_writeoffs').select('id, kind, supplier_id, quantity, unit_price, sold_date, suppliers(name)').eq('kind', SUPPLIER_RETURN),
      supabase.from('receipt_drafts').select('*').order('updated_at', { ascending: false }),
    ])
    const err = [r, p, s, x, t, b, d].find(x => x.error)
    if (err) { setError(err.error.message); setReceipts([]); return }
    setExpenses(x.data); setMembers(t.data); setReturns(b.data); setDrafts(d.data)
    setReceipts(r.data); const parents = new Set(p.data.map(x => x.wc_parent_id).filter(Boolean)); setProducts(p.data.filter(pr => !parents.has(pr.wc_product_id))); setSuppliers(s.data)
  }
  useEffect(() => { load() }, [])
  const [focused, setFocused] = useState(null)
  useEffect(() => {
    if (!focusId || !receipts || focused === focusId) return
    const r = receipts.find(x => x.id === focusId), x = expenses.find(e => e.id === focusId)
    if (r) { setEditing(r); setFocused(focusId) }
    else if (x) { setEditingExp(x); setFocused(focusId) }
  }, [focusId, receipts])

  const covers = returnCover(receipts || [], returns)

  async function handleSave({ supplier_id, doc_number, doc_date, notes, status, payment_status, paid_amount, paid_at, paid_by, payment_method, payment_ref, items, updateCost = true }) {
    // לא מדלגים בשקט על שורות בעייתיות — עוצרים ומראים איזו שורה לא תקינה
    // שורה ריקה לגמרי (למשל "+ שורה" שלא מולאה) לא חוסמת את השמירה
    const filled = items.map((i, n) => ({ ...i, n: n + 1 })).filter(i => i.text || i.product_id || Number(i.unit_cost) > 0)
    const bad = filled.find(i => !i.product_id)
    if (bad) { setError(`שורה ${bad.n}: המוצר "${bad.text}" לא נמצא. בחר מוצר מהרשימה שנפתחת (לפי מק"ט או שם), מחק את השורה ב-✕, או שמור כטיוטה.`); return }
    const noQty = filled.find(i => !(Number(i.quantity) > 0))
    if (noQty) { setError(`שורה ${noQty.n}: חסרה כמות.`); return }
    const clean = filled
    if (clean.length === 0) { setError('הוסף לפחות מוצר אחד עם כמות'); return }
    const fields = { supplier_id: supplier_id || null, doc_number, doc_date, notes, status,
      payment_status: payment_status || null, paid_by: paid_by || null,
      payment_method: payment_method || null, payment_ref: payment_ref?.trim() || null,
      paid_amount: payment_status === 'שולם חלקית' && paid_amount !== '' ? Number(paid_amount)
        : payment_status === 'שולם' && editing?.id ? fullPaid(gross({ stock_receipt_items: clean }), covers.get(editing.id)) : null,
      paid_at: payment_status && payment_status !== 'לא שולם' ? (paid_at || today()) : null }
    const rows = id => clean.map(i => ({ receipt_id: id, product_id: i.product_id, quantity: Number(i.quantity), unit_cost: Number(i.unit_cost) || 0, discount_percent: Number(i.discount_percent) || 0 }))

    if (editing?.id) {
      // עריכה: מוסיפים את השורות החדשות ורק אחר כך מוחקים את הישנות, כדי לא לאבד נתונים אם ההוספה נכשלת
      const oldIds = editing.stock_receipt_items.map(i => i.id)
      // הסכום, מספר התעודה או הספק השתנו אחרי שנבדקה מול הכרטסת: הסימון מתבטל, כי צריך לבדוק שוב
      const changed = Math.abs(gross({ stock_receipt_items: clean }) - gross(editing)) > 0.01
        || (doc_number || '') !== (editing.doc_number || '') || (supplier_id || null) !== (editing.supplier_id || null)
      if (changed && editing.ledger_checked_at) Object.assign(fields, ledgerPatch(false))
      if (hasPayment(editing)) for (const k of ['payment_status', 'paid_by', 'payment_method', 'payment_ref', 'paid_amount', 'paid_at']) delete fields[k]
      const { error: e0 } = await supabase.from('stock_receipts').update(fields).eq('id', editing.id)
      if (e0) { setError(e0.message); return }
      const { error: e2 } = await supabase.from('stock_receipt_items').insert(rows(editing.id))
      if (e2) { setError(e2.message); return }
      if (oldIds.length) {
        const { error: e3 } = await supabase.from('stock_receipt_items').delete().in('id', oldIds)
        if (e3) { setError(e3.message); return }
      }
    } else {
      const { data, error: e1 } = await supabase.from('stock_receipts')
        .insert({ ...fields, created_by: user?.email || '' }).select('id').single()
      if (e1) { setError(e1.message); return }
      const { error: e2 } = await supabase.from('stock_receipt_items').insert(rows(data.id))
      if (e2) {
        await supabase.from('stock_receipts').delete().eq('id', data.id)
        setError(e2.message); return
      }
      // הטיוטה הפכה לתעודה
      if (editing?.draftId) {
        const { error: e4 } = await supabase.from('receipt_drafts').delete().eq('id', editing.draftId)
        if (e4) { setError('התעודה נשמרה, אבל מחיקת הטיוטה נכשלה: ' + e4.message); setEditing(null); load(); return }
      }
    }
    // תעודה שסופקה מעדכנת את מחיר הקנייה של המוצר (עלות ליחידה לפני מע"מ + הנחת ספק) — רק אם זו התעודה האחרונה של המוצר,
    // כדי שעריכת תעודה ישנה לא תדרוס מחיר עדכני יותר. העלות במוצר משמשת לחישוב הרווח בהזמנות ובמוצרים
    // updateCost=false: המחיר נשמר רק בתעודה הזו, בלי לשנות את מחיר הקנייה במוצר
    if (status === 'סופק' && updateCost) {
      const newerExists = pid => receipts.some(r => r.id !== editing?.id && (r.status || 'סופק') === 'סופק'
        && String(r.doc_date || '') > String(doc_date || '') && r.stock_receipt_items.some(i => i.product_id === pid))
      const updates = clean.filter(i => Number(i.unit_cost) > 0 && !newerExists(i.product_id)).map(i => {
        const p = products.find(x => x.id === i.product_id)
        const cost = Number(i.unit_cost), disc = Number(i.discount_percent) || 0
        if (p && Number(p.cost) === cost && (Number(p.supplier_discount_percent) || 0) === disc) return null
        return supabase.from('products').update({ cost, supplier_discount_percent: disc }).eq('id', i.product_id)
      }).filter(Boolean)
      const res = await Promise.all(updates)
      const failed = res.find(x => x.error)
      if (failed) { setError('התעודה נשמרה, אבל עדכון מחיר הקנייה במוצרים נכשל: ' + failed.error.message); setEditing(null); load(); return }
    }
    setError(''); setEditing(null); showMonthOf(doc_date); load()
  }
  // טיוטה נשמרת כמו שהוקלדה, בלי בדיקות, ולא נוגעת במלאי ובסכומים
  async function saveDraft(data) {
    const row = { data, updated_at: new Date().toISOString() }
    const { error: e } = await supabase.from('receipt_drafts')
      .upsert(editing?.draftId ? { ...row, id: editing.draftId } : { ...row, created_by: user?.email || '' })
    if (e) { setError(e.message); return }
    setError(''); setEditing(null); load()
  }
  const openDraft = d => { setError(''); setEditing({ ...d.data, draftId: d.id }) }
  async function deleteDraft(id) {
    if (!window.confirm('למחוק את הטיוטה? אי אפשר לבטל.')) return
    const { error: e } = await supabase.from('receipt_drafts').delete().eq('id', id)
    if (e) { setError(e.message); return }
    setEditing(null); load()
  }
  // נשמר מסמך מחודש אחר מזה שמוצג: עוברים אליו, כדי שלא ייעלם מהמסך
  const showMonthOf = d => { if (month && d && String(d).slice(0, 7) !== month) setMonth(String(d).slice(0, 7)) }

  async function saveExpense(form) {
    if (!String(form.title || '').trim() || !(Number(form.amount) > 0)) { setError('חסר "מה זה" או סכום'); return }
    const msg = await saveRecord(EXPENSE, editingExp, form, user?.email)
    if (msg) { setError(msg); return }
    setError(''); setEditingExp(null); showMonthOf(form.expense_date || today()); load()
  }
  async function patchExpenses(ids, patch) {
    const { error: e } = await supabase.from('expenses').update(patch).in('id', ids)
    if (e) { setError(e.message); return }
    setSel(new Set()); load()
  }
  async function deleteExpenses(ids) {
    if (!window.confirm(ids.length === 1 ? `למחוק את ההוצאה? אי אפשר לבטל.${expenses.some(x => x.id === ids[0] && hasPayment(x)) ? '\nהתשלום שנרשם עליה יישאר כיתרת זכות אצל הספק.' : ''}` : `למחוק ${ids.length} הוצאות? אי אפשר לבטל.`)) return
    const { error: e } = await supabase.from('expenses').delete().in('id', ids)
    if (e) { setError(e.message); return }
    setSel(new Set()); setEditingExp(null); load()
  }

  // סימון מהיר של מצב תשלום מתוך הטבלה. "שולם חלקית" פותח את החלון כדי להזין כמה שולם
  async function setPayment(r, value) {
    if (value === 'שולם חלקית') { setEditing({ ...r, payment_status: value }); return }
    patchReceipt(r, paymentPatch(r, value, covers.get(r.id)))
  }
  async function patchReceipt(r, patch) {
    setReceipts(list => list.map(x => x.id === r.id ? { ...x, ...patch } : x))
    const { error: e } = await supabase.from('stock_receipts').update(patch).eq('id', r.id)
    if (e) { setError(e.message); load() }
  }

  // מי שילם: בחירה בתעודה שעוד לא סומנה כשולמה מסמנת אותה "שולם" (תשלום חלקי נשאר חלקי)
  async function setPayer(r, value) {
    const patch = { paid_by: value || null }
    if (value && (!r.payment_status || r.payment_status === 'לא שולם')) Object.assign(patch, paymentPatch(r, 'שולם', covers.get(r.id)))
    patchReceipt(r, patch)
  }

  async function handleDelete(id) {
    if (!window.confirm(`למחוק את התעודה? הכמויות שלה יורדו מהמלאי.${hasPayment(editing || {}) ? '\nהתשלום שנרשם עליה יישאר כיתרת זכות אצל הספק.' : ''}`)) return
    const { error: e } = await supabase.from('stock_receipts').delete().eq('id', id)
    if (e) { setError(e.message); return }
    setEditing(null); load()
  }

  if (receipts === null) return <div className="loading">טוען תעודות...</div>

  const units = r => r.stock_receipt_items.reduce((a, i) => a + Number(i.quantity), 0)
  const all = [...receipts.map(r => fromReceipt(r, covers.get(r.id))), ...expenses.map(fromExpense)]
  const hasExp = isAdmin || expenses.length > 0
  const months = [...new Set([today().slice(0, 7), ...all.map(i => i.date.slice(0, 7)), ...returns.map(w => w.sold_date.slice(0, 7))].filter(Boolean))].sort().reverse()
  const supplierNames = [...new Set(all.map(i => i.supplier))].sort((a, b) => a.localeCompare(b, 'he'))
  const monthName = month ? monthLabel(month) : 'כל החודשים'

  // הסיכומים למעלה: לפי סוג, ספק, מי שילם וחודש. מצב התשלום והחיפוש מסננים רק את הטבלה
  const anyMonth = all.filter(i => (type === 'all' || i.kind === type) && (!supplier || i.supplier === supplier) && (!payer || i.payer === payer)
    && (type !== 'expense' || !invoiceOn || i.row.invoice_on === invoiceOn))
  const scope = anyMonth.filter(i => !month || i.date.slice(0, 7) === month)
  const goods = scope.filter(i => i.kind === 'goods'), general = scope.filter(i => i.kind === 'expense')
  // החזרות לספקים באותו סינון. כשמסננים לפי מי שילם או רואים רק הוצאות כלליות הן לא רלוונטיות
  const back = type === 'expense' || payer ? [] : returns.filter(w => (!month || w.sold_date.slice(0, 7) === month) && (!supplier || w.suppliers?.name === supplier))
  const backGross = sum(back, returnGross)
  const grossAll = sum(scope, i => i.gross) - backGross, netAll = sum(scope, i => i.net) - sum(back, returnNet)
  const openAll = sum(anyMonth, i => i.owed)
  const openHere = scope.filter(i => i.owed > 0)
  const paidNoPayer = sum(scope.filter(i => !i.payer), i => i.paid)
  const bySupplier = Object.entries(anyMonth.filter(i => i.owed > 0).reduce((m, i) => ({ ...m, [i.supplier]: (m[i.supplier] || 0) + i.owed }), {})).sort((a, b) => b[1] - a[1])

  const PAY_TESTS = [
    ['all', 'הכל', () => true],
    ['open', 'לא שולם / חלקית', i => i.owed > 0],
    ['paid', 'שולם', i => i.status === 'שולם'],
    type !== 'expense' && ['none', 'לא סומן', i => !i.status],
    type !== 'expense' && ['waiting', 'בהמתנה לאספקה', i => i.kind === 'goods' && i.row.status === 'בהמתנה לאספקה'],
    type !== 'expense' && ['unchecked', 'לא נבדק מול כרטסת', i => i.kind === 'goods' && !i.row.ledger_checked_at],
    type !== 'goods' && hasExp && ['unreported', 'טרם דווח לרו״ח', i => i.kind === 'expense' && !i.row.reported_to_accountant],
  ].filter(Boolean)
  const payTest = (PAY_TESTS.find(t => t[0] === payFilter) || PAY_TESTS[0])[2]
  const needle = q.trim().toLowerCase()
  const itemHit = i => needle && `${i.products?.sku || ''} ${i.products?.name || ''}`.toLowerCase().includes(needle)
  const shown = scope.filter(payTest).filter(i => !needle
    || `${i.name} ${i.supplier} ${i.row.notes || ''} ${i.row.category || ''}`.toLowerCase().includes(needle)
    || (i.kind === 'goods' && i.row.stock_receipt_items.some(itemHit)))
  const g = f => i => i.kind === 'goods' ? f(i.row) : ''
  const sorted = sortRows([...shown].sort((a, b) => b.date.localeCompare(a.date)), {
    date: i => i.date, doc: i => i.name, supplier: i => i.supplier, status: g(r => r.status || 'סופק'), pay: i => i.owed || -i.paid, payer: i => i.payer,
    checked: g(r => r.ledger_checked_at || ''), reported: i => i.kind === 'expense' ? (i.row.reported_to_accountant ? 2 : 1) : 0, invoiceOn: i => i.row.invoice_on || '',
    units: i => i.kind === 'goods' ? units(i.row) : 0, total: i => i.net, totalVat: i => i.gross,
  }, sort)
  const sortedGoods = sorted.filter(i => i.kind === 'goods').map(i => i.row)
  const lineView = view === 'lines' && type !== 'expense'

  // עמודות של סחורה לא מוצגות כשרואים רק הוצאות, ולהפך
  const gCols = type !== 'expense', eCols = hasExp && type !== 'goods', picking = type === 'expense'
  const colCount = 7 + (gCols ? 3 : 0) + (eCols ? 1 : 0) + (picking ? 2 : 0)
  const picked = picking ? sorted.filter(i => sel.has(i.id)).map(i => i.id) : []
  const toggleSel = id => setSel(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  const latest = months.find(m => anyMonth.some(i => i.date.slice(0, 7) === m))
  const emptyMsg = scope.length ? 'אין תעודות לפי הסינון הזה' : <>אין תעודות{hasExp ? ' או הוצאות' : ''}{month ? ` ב${monthName}` : ''}
    {month && latest && latest !== month && <> · <button type="button" className="link-btn" onClick={() => setMonth(latest)}>מעבר ל{monthLabel(latest)}</button></>}</>
  const newExpense = () => { setError(''); setEditingExp({ ...emptyForm(EXPENSE), expense_date: today() }) }

  return (
    <div>
      <div className="module-head">
        <h2>📥 קליטת תעודות</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-add" onClick={() => { setError(''); setEditing({}) }}>+ תעודת סחורה</button>
          {isAdmin && <button className="btn-add" onClick={newExpense}>+ הוצאה כללית</button>}
        </div>
      </div>
      {error && <div className="err-inline">{error}</div>}

      {drafts.length > 0 && (
        <div className="debt-suppliers">
          <span className="cmp-sub">טיוטות שעוד לא נקלטו ({drafts.length}):</span>
          {drafts.map(({ id, data, updated_at, ...d }) => {
            const rows = (data.items || []).filter(i => i.text || i.product_id).length
            return <button key={id} type="button" className="btn-soft" title="לחיצה ממשיכה את הטיוטה" onClick={() => openDraft({ id, data })}>
              ✎ {data.doc_number || 'בלי מספר'} · {suppliers.find(s => s.id === data.supplier_id)?.name || NO_SUPPLIER} · {rows} שורות · נשמרה {formatDate(updated_at)}
            </button>
          })}
        </div>
      )}

      <div className="cmp-filters">
        <select value={month} onChange={e => setMonth(e.target.value)}>
          <option value="">כל החודשים</option>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        {hasExp && <select value={type} onChange={e => { setType(e.target.value); setPayFilter('all'); setSel(new Set()) }}>
          <option value="all">סחורה והוצאות</option>
          <option value="goods">רק תעודות סחורה</option>
          <option value="expense">רק הוצאות כלליות</option>
        </select>}
        <select value={supplier} onChange={e => setSupplier(e.target.value)}>
          <option value="">כל הספקים</option>
          {supplierNames.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <select value={payer} onChange={e => setPayerFilter(e.target.value)}>
          <option value="">מי שילם: הכל</option>
          {PAYERS.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        {picking && <select value={invoiceOn} onChange={e => setInvoiceOn(e.target.value)}>
          <option value="">חשבונית על שם: הכל</option>
          {EXPENSE.fields.find(f => f.key === 'invoice_on').options.filter(Boolean).map(n => <option key={n} value={n}>{n}</option>)}
        </select>}
        <input type="search" className="search-input" value={q} onChange={e => setQ(e.target.value)} placeholder="חיפוש לפי מק״ט, מוצר, מס׳ תעודה, הוצאה או ספק" />
      </div>

      <div className="summary-row wide">
        <div className="summary-card"><span>סה״כ {monthName}{back.length ? ' אחרי החזרות' : ''} · לפני מע״מ {money(Math.abs(netAll))} · מע״מ {money(Math.abs(grossAll - netAll))}</span><b className={grossAll < -0.005 ? 'pos' : undefined}>{grossAll < -0.005 ? `זיכוי ${money(-grossAll)}` : money(grossAll)}</b></div>
        {type === 'all' && hasExp && <div className="summary-card"><span>סחורה {money(sum(goods, i => i.gross))} ({goods.length}) · הוצאות כלליות ({general.length})</span><b>{money(sum(general, i => i.gross))}</b></div>}
        {back.length > 0 && <div className="summary-card"><span>הוחזר לספקים ({back.length}) · יורד מהסה״כ</span><b className="pos">−{money(backGross)}</b></div>}
        <div className="summary-card"><span>פתוח ב{month ? monthName : 'כל החודשים'} · {openHere.length} תעודות</span><b className={openHere.length ? 'neg' : 'pos'}>{money(sum(openHere, i => i.owed))}</b></div>
        {PAYERS.map(p => <div key={p} className="summary-card"><span>{p} (כולל מע״מ)</span><b className="pos">{money(sum(scope.filter(i => i.payer === p), i => i.paid))}</b></div>)}
        {paidNoPayer > 0 && <div className="summary-card"><span>שולם בלי לציין מי שילם</span><b>{money(paidNoPayer)}</b></div>}
      </div>
      {bySupplier.length > 0 && (
        <div className="debt-suppliers">
          <span className="cmp-sub">חוב פתוח, כל החודשים: <b>{money(openAll)}</b></span>
          {bySupplier.map(([name, v]) => <span key={name} className="debt-chip">{name} <b>{money(v)}</b></span>)}
        </div>
      )}

      <div className="status-filter">
        {PAY_TESTS.map(([k, l, test]) => (
          <button key={k} className={payFilter === k ? 'active' : ''} onClick={() => setPayFilter(k)}>{l} <span style={{ opacity: 0.6 }}>({scope.filter(test).length})</span></button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, margin: '0 0 12px' }}>
        {gCols && <>
          <button type="button" className={`btn-soft${!lineView ? ' sel' : ''}`} onClick={() => setView('receipts')}>לפי תעודה</button>
          <button type="button" className={`btn-soft${lineView ? ' sel' : ''}`} onClick={() => setView('lines')}>לפי מוצר (כל שורה)</button>
        </>}
        <span style={{ marginInlineStart: 'auto' }}><ExportButtons name="kliyat-teudot" title={`קליטת תעודות והוצאות · ${monthName}`} getData={() => {
          const r2 = n => Math.round(n * 100) / 100
          const rows = sorted.flatMap(({ kind, row: r, ...x }) => kind === 'expense'
            ? [[formatDateDots(x.date), 'הוצאה כללית', '', r.suppliers?.name || '', '', x.status, x.payer, r.payment_method || '', '', r.reported_to_accountant ? '✓' : '', r.invoice_on || '', '', `${x.name}${r.category ? ` (${r.category})` : ''}`, '', '', '', '', r2(x.net), r2(x.gross)]]
            : r.stock_receipt_items
              .filter(i => !needle || itemHit(i) || !r.stock_receipt_items.some(itemHit))
              .map(i => {
                const orig = grossCost(i), n = netCost(i), line = i.quantity * n
                return [formatDateDots(r.doc_date), 'סחורה', r.doc_number || '', r.suppliers?.name || '', r.status || 'סופק', r.payment_status || 'לא סומן', r.paid_by || '', r.payment_method || '', r.ledger_checked_at ? '✓' : '', '', '', i.products?.sku || '', i.products?.name || '',
                  Number(i.quantity), r2(orig), orig > 0 ? r4((1 - n / orig) * 100) : '', r2(n), r2(line), r2(withVat(line))]
              }))
          return { headers: ['תאריך', 'סוג', 'מס׳ תעודה', 'ספק', 'סטטוס', 'תשלום', 'מי שילם', 'איך שולם', 'נבדק מול כרטסת', 'דווח לרו״ח', 'חשבונית על שם', 'מק״ט', 'מוצר / הוצאה', 'כמות', 'מחיר מקורי', 'אחוז הנחה', 'מחיר שהתקבל', 'סה״כ לפני מע״מ', 'סה״כ כולל מע״מ'], rows }
        }} /></span>
      </div>

      {picked.length > 0 && (
        <div className="bulk-bar">
          <b>נבחרו {picked.length}</b>
          <button className="btn-add" onClick={() => patchExpenses(picked, { reported_to_accountant: true })}>דווח לרו״ח</button>
          <button className="btn-add" onClick={() => patchExpenses(picked, { reported_to_accountant: false })}>טרם דווח</button>
          <button className="btn-add" onClick={() => deleteExpenses(picked)}>מחיקה</button>
          <button className="btn-add" onClick={() => setSel(new Set())}>ביטול בחירה</button>
        </div>
      )}

      {lineView && (
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>תאריך</th><th>תעודה</th><th>ספק</th><th>מק״ט</th><th>מוצר</th><th>כמות</th><th>מחיר מקורי</th><th>מחיר שהתקבל</th><th>אחוז הנחה שהתקבל</th><th>סה״כ שורה</th></tr></thead>
            <tbody>
              {sortedGoods.flatMap(r => r.stock_receipt_items
                .filter(i => !needle || itemHit(i) || !r.stock_receipt_items.some(itemHit))
                .map(i => (
                  <tr key={i.id} onClick={() => setEditing(r)}>
                    <td>{formatDate(r.doc_date)}</td>
                    <td>{r.doc_number || '—'}</td>
                    <td>{r.suppliers?.name || '—'}</td>
                    <td>{i.products?.sku || '—'}</td>
                    <td>{i.products?.name || '—'}</td>
                    <td>{Number(i.quantity)}</td>
                    <td>{grossCost(i) > 0 ? money(grossCost(i)) : '—'}</td>
                    <td>{money(netCost(i))}</td>
                    <td className="pos"><b>{grossCost(i) > 0 ? pct(grossCost(i), netCost(i)) : '—'}</b></td>
                    <td>{money(i.quantity * netCost(i))}</td>
                  </tr>
                )))}
              {sortedGoods.length === 0 && <tr><td className="empty-col" colSpan={10}>{emptyMsg}</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {!lineView && <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              {picking && <th style={{ width: 32 }}><input type="checkbox" aria-label="בחירת כל ההוצאות" checked={sorted.length > 0 && picked.length === sorted.length} onChange={() => setSel(picked.length === sorted.length ? new Set() : new Set(sorted.map(i => i.id)))} /></th>}
              <SortTh k="date" sort={sort} onSort={onSort}>תאריך</SortTh>
              <SortTh k="doc" sort={sort} onSort={onSort}>{picking ? 'הוצאה' : eCols ? 'תעודה / הוצאה' : 'מס׳ תעודה'}</SortTh>
              <SortTh k="supplier" sort={sort} onSort={onSort}>ספק</SortTh>
              {gCols && <SortTh k="status" sort={sort} onSort={onSort}>סטטוס</SortTh>}
              <SortTh k="pay" sort={sort} onSort={onSort}>תשלום</SortTh>
              <SortTh k="payer" sort={sort} onSort={onSort}>מי שילם</SortTh>
              {gCols && <SortTh k="checked" sort={sort} onSort={onSort}>נבדק מול כרטסת</SortTh>}
              {picking && <SortTh k="invoiceOn" sort={sort} onSort={onSort}>חשבונית על שם</SortTh>}
              {eCols && <SortTh k="reported" sort={sort} onSort={onSort}>דווח לרו״ח</SortTh>}
              {gCols && <SortTh k="units" sort={sort} onSort={onSort}>יחידות</SortTh>}
              <SortTh k="total" sort={sort} onSort={onSort}>לפני מע״מ</SortTh>
              <SortTh k="totalVat" sort={sort} onSort={onSort}>כולל מע״מ</SortTh>
            </tr>
          </thead>
          <tbody>
            {sorted.length > 0 && (
              <tr className="totals-row">
                <td colSpan={picking ? 7 : 6}>סה״כ ({sorted.length})</td>
                {gCols && <td>{sortedGoods.filter(r => r.ledger_checked_at).length} מתוך {sortedGoods.length}</td>}
                {eCols && <td>{sorted.filter(i => i.kind === 'expense' && i.row.reported_to_accountant).length} מתוך {sorted.length - sortedGoods.length}</td>}
                {gCols && <td>{sum(sortedGoods, units)}</td>}
                <td>{money(sum(sorted, i => i.net))}</td>
                <td>{money(sum(sorted, i => i.gross))}</td>
              </tr>
            )}
            {sorted.length === 0 && <tr><td className="empty-col" colSpan={colCount}>{emptyMsg}</td></tr>}
            {sorted.map(x => {
              const r = x.row, isGoods = x.kind === 'goods'
              return [
                <tr key={x.id} onClick={() => { setError(''); isGoods ? setEditing(r) : setEditingExp(r) }}>
                  {picking && <td onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={`בחירת ${x.name}`} checked={sel.has(x.id)} onChange={() => toggleSel(x.id)} /></td>}
                  <td>{formatDate(x.date)}</td>
                  <td>{x.name || '—'}{!isGoods && r.receipt_path && <span title="יש קובץ חשבונית"> 📎</span>}{eCols && <div className="cmp-sub">{isGoods ? `סחורה · ${r.stock_receipt_items.length} פריטים` : `הוצאה${r.category ? ` · ${r.category}` : ''}`}</div>}</td>
                  <td>{x.supplier === NO_SUPPLIER ? '—' : x.supplier}</td>
                  {gCols && <td>{isGoods ? <span className={r.status === 'בהמתנה לאספקה' ? 'neg' : 'pos'}>{r.status || 'סופק'}</span> : '—'}</td>}
                  <td onClick={e => e.stopPropagation()}>
                    {isGoods ? <select className={`pay-select ${payClass(r.payment_status)}`} disabled={hasPayment(r)} title={hasPayment(r) ? PAY_NOTE : undefined} value={r.payment_status || ''} onChange={e => setPayment(r, e.target.value)}>
                      <option value="">לא סומן</option>
                      {PAY.map(p => <option key={p} value={p}>{p}</option>)}
                    </select> : <select className={`pay-select ${payClass(x.paid ? 'שולם' : 'לא שולם')}`} disabled={hasPayment(r)} title={hasPayment(r) ? PAY_NOTE : undefined} value={r.status || ''} onChange={e => patchExpenses([r.id], { status: e.target.value })}>
                      {EXPENSE.statusOptions.map(p => <option key={p} value={p}>{p}</option>)}
                    </select>}
                    {isGoods && x.cover > 0.005 && <div className="cmp-sub">קוזז מהחזרה {money(x.cover)}</div>}
                    {r.payment_status === 'שולם חלקית' && x.owed > 0.005 && <div className="cmp-sub">נותר {money(x.owed)}</div>}
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    {isGoods ? <select className="pay-select" disabled={hasPayment(r)} title={hasPayment(r) ? PAY_NOTE : undefined} value={r.paid_by || ''} onChange={e => setPayer(r, e.target.value)}>
                      <option value="">—</option>
                      {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
                    </select> : <select className="pay-select" value={r.paid_by || ''} onChange={e => patchExpenses([r.id], { paid_by: e.target.value || null })}>
                      <option value="">—</option>
                      {members.map(m => <option key={m.id} value={m.id}>{m.full_name} שילם</option>)}
                    </select>}
                  </td>
                  {gCols && <td>{isGoods ? <LedgerCheck receipt={r} onToggle={on => patchReceipt(r, ledgerPatch(on, user?.email))} /> : '—'}</td>}
                  {picking && <td>{r.invoice_on || '—'}</td>}
                  {eCols && <td>{isGoods ? '—' : <button type="button" role="checkbox" aria-checked={!!r.reported_to_accountant} aria-label="דווח לרו״ח" title={r.reported_to_accountant ? 'דווח לרו״ח. לחיצה מבטלת' : 'סימון שההוצאה דווחה לרו״ח'}
                    className={`ledger-check${r.reported_to_accountant ? ' on' : ''}`} onClick={e => { e.stopPropagation(); patchExpenses([r.id], { reported_to_accountant: !r.reported_to_accountant }) }}>{r.reported_to_accountant ? '✓' : ''}</button>}</td>}
                  {gCols && <td>{isGoods ? units(r) : '—'}</td>}
                  <td>{money(x.net)}</td>
                  <td><b>{money(x.gross)}</b></td>
                </tr>,
                needle && isGoods && r.stock_receipt_items.some(itemHit) && (
                  <tr key={x.id + '-hit'} onClick={() => setEditing(r)} style={{ background: 'var(--bg-soft, #f7f7fb)' }}>
                    <td colSpan={colCount}>
                      {r.stock_receipt_items.filter(itemHit).map(i => (
                        <div key={i.id}>↳ <b>{i.products?.sku || '—'}</b> {i.products?.name} — הוזמן/נקלט: <b>{Number(i.quantity)}</b>
                          {grossCost(i) > 0 && <> · מחיר מקורי {money(grossCost(i))} ← שהתקבל {money(netCost(i))} · <b className="pos">הנחה {pct(grossCost(i), netCost(i))}</b></>}</div>
                      ))}
                    </td>
                  </tr>
                ),
              ]
            })}
          </tbody>
        </table>
      </div>}

      {editingExp && (
        <EditModal key={editingExp.id || 'new-expense'} config={EXPENSE} initial={editingExp} error={error}
          title={editingExp.id ? `הוצאה כללית: ${editingExp.title}` : 'הוצאה כללית חדשה'}
          onCancel={() => { setError(''); setEditingExp(null) }} onSave={saveExpense}
          onDelete={editingExp.id ? () => deleteExpenses([editingExp.id]) : null} />
      )}
      {editing && (
        <ReceiptModal
          key={editing.id || editing.draftId || 'new'}
          onOpenReceipt={id => { const r = receipts.find(x => x.id === id); if (r) { setError(''); setEditing(r) } }}
          initial={editing} products={products} suppliers={suppliers} error={error} receipts={receipts}
          onCancel={() => setEditing(null)} onSave={handleSave}
          onDelete={editing.id ? () => handleDelete(editing.id) : editing.draftId ? () => deleteDraft(editing.draftId) : null}
          onSaveDraft={editing.id ? null : saveDraft}
        />
      )}
    </div>
  )
}

function ReceiptModal({ initial, products, suppliers, error, onCancel, onSave, onSaveDraft, onDelete, receipts = [], onOpenReceipt }) {
  const [updateCost, setUpdateCost] = useState(initial.updateCost ?? true)
  // המחיר הזול ביותר (לפני מע״מ, אחרי הנחה) שבו המוצר התקבל בתעודות אחרות — להערה אדומה אם בתעודה הזו יקר יותר
  const cheapest = new Map()
  for (const r of receipts) {
    if (r.id === initial.id) continue
    for (const i of r.stock_receipt_items || []) {
      const n = netCost(i)
      if (!(n > 0)) continue
      const c = cheapest.get(i.product_id)
      if (!c || n < c.price) cheapest.set(i.product_id, { price: n, doc: r.doc_number, date: r.doc_date, supplier: r.suppliers?.name, id: r.id })
    }
  }
  // אם אין תעודה זולה יותר — משווים גם למחיר הקנייה שמעודכן במוצר (לפני מע״מ, אחרי הנחת ספק)
  const cheaperElsewhere = it => {
    if (!it.product_id || !(netCost(it) > 0)) return null
    const c = cheapest.get(it.product_id)
    if (c && netCost(it) - c.price > MIN_GAP) return c
    const p = products.find(x => x.id === it.product_id)
    const sys = p && Number(p.cost) > 0 ? Number(p.cost) * (1 - (Number(p.supplier_discount_percent) || 0) / 100) : 0
    // בעריכת התעודה שממנה נקבע המחיר במוצר — לא משווים אותה לעצמה
    const own = initial.id && (initial.stock_receipt_items || []).some(i => i.product_id === it.product_id && Math.abs(netCost(i) - sys) < 0.005)
    if (!(sys > 0) || own || !(netCost(it) - sys > MIN_GAP)) return null
    // התעודה שממנה הגיע המחיר שבמוצר (אותו מחיר, האחרונה)
    const src = receipts.filter(r => r.id !== initial.id && (r.stock_receipt_items || []).some(i => i.product_id === it.product_id && Math.abs(netCost(i) - sys) < 0.005))
      .sort((a, b) => String(b.doc_date || '').localeCompare(String(a.doc_date || '')))[0]
    return { price: sys, system: true, id: src?.id, doc: src?.doc_number, date: src?.doc_date, supplier: src?.suppliers?.name }
  }
  const [supplierId, setSupplierId] = useState(initial.supplier_id || '')
  const [docNumber, setDocNumber] = useState(initial.doc_number || '')
  const [docDate, setDocDate] = useState(initial.doc_date || today())
  const [notes, setNotes] = useState(initial.notes || '')
  const [status, setStatus] = useState(initial.status || 'סופק')
  const [payStatus, setPayStatus] = useState(initial.id ? (initial.payment_status || '') : (initial.payment_status ?? 'לא שולם'))
  const [paidAmount, setPaidAmount] = useState(initial.paid_amount ?? '')
  const [paidAt, setPaidAt] = useState(initial.paid_at || '')
  const [paidBy, setPaidBy] = useState(initial.paid_by || '')
  const [method, setMethod] = useState(initial.payment_method || '')
  const [payRef, setPayRef] = useState(initial.payment_ref || '')
  const [items, setItems] = useState(() => initial.id && initial.stock_receipt_items.length
    ? initial.stock_receipt_items.map(i => {
        const p = products.find(x => x.id === i.product_id)
        return { text: p ? label(p) : (i.products?.name || ''), hidden: !p, product_id: i.product_id, quantity: i.quantity, unit_cost: i.unit_cost ?? '', discount_percent: i.discount_percent || '' }
      })
    : initial.items?.length ? initial.items.map(it => draftItem(it, products)) : [emptyItem()])

  const byLabel = new Map(products.map(p => [label(p), p]))
  const setItem = (idx, patch) => setItems(list => list.map((it, i) => i === idx ? { ...it, ...patch } : it))

  function pick(idx, text) {
    const p = byLabel.get(text)
    setItem(idx, { text, hidden: false, product_id: p?.id || '', ...(p && !items[idx].unit_cost ? { unit_cost: p.cost || '', discount_percent: p.supplier_discount_percent || '' } : {}) })
  }

  // מחיקת השורה היחידה משאירה שורה ריקה, כדי שאפשר יהיה להיפטר ממק״ט שלא קיים
  const removeItem = idx => setItems(l => l.length > 1 ? l.filter((_, i) => i !== idx) : [emptyItem()])
  const form = () => ({ supplier_id: supplierId, doc_number: docNumber, doc_date: docDate, notes, status, payment_status: payStatus, paid_amount: paidAmount, paid_at: paidAt, paid_by: payStatus && payStatus !== 'לא שולם' ? paidBy : '', payment_method: payStatus && payStatus !== 'לא שולם' ? method : '', payment_ref: payStatus && payStatus !== 'לא שולם' ? payRef : '', items, updateCost })

  const total = items.reduce((a, i) => a + (Number(i.quantity) || 0) * netCost(i), 0)
  const grossTotal = items.reduce((a, i) => a + (Number(i.quantity) || 0) * grossCost(i), 0)

  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="modal wide" style={{ maxWidth: 900 }}>
        <h2>{initial.id ? `עריכת תעודה ${initial.doc_number || ''}` : initial.draftId ? `טיוטה ${initial.doc_number || ''}` : 'תעודה חדשה'}</h2>
        <div className="fields-grid cols-4">
          <div className="field"><label>ספק</label>
            <select value={supplierId} onChange={e => setSupplierId(e.target.value)}>
              <option value="">—</option>
              {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="field"><label>מס׳ תעודה</label><input type="text" value={docNumber} onChange={e => setDocNumber(e.target.value)} /></div>
          <div className="field"><label>תאריך</label><input type="date" value={docDate} onChange={e => setDocDate(e.target.value)} /></div>
          <div className="field"><label>סטטוס אספקה</label>
            <select value={status} onChange={e => setStatus(e.target.value)}>
              <option value="סופק">סופק (נכנס למלאי)</option>
              <option value="בהמתנה לאספקה">בהמתנה לאספקה (הוזמן, עדיין לא הגיע)</option>
            </select>
          </div>
          <div className="field"><label>תשלום לספק</label>
            <select disabled={hasPayment(initial)} title={hasPayment(initial) ? PAY_NOTE : undefined} value={payStatus} onChange={e => setPayStatus(e.target.value)}>
              <option value="">לא סומן</option>
              {PAY.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          {!hasPayment(initial) && payStatus && payStatus !== 'לא שולם' && <div className="field"><label>מי שילם</label>
            <select value={paidBy} onChange={e => setPaidBy(e.target.value)}>
              <option value="">—</option>
              {PAYERS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>}
          {hasPayment(initial) && <div className="field"><label>פרטי התשלום</label><div className="cmp-sub">{PAY_NOTE}</div></div>}
          {!hasPayment(initial) && payStatus === 'שולם חלקית' && <div className="field"><label>כמה שולם (₪, כולל מע״מ)</label><input type="number" min="0" step="0.01" value={paidAmount} onChange={e => setPaidAmount(e.target.value)} /></div>}
          {!hasPayment(initial) && payStatus && payStatus !== 'לא שולם' && <div className="field"><label>תאריך תשלום</label><input type="date" value={paidAt || today()} onChange={e => setPaidAt(e.target.value)} /></div>}
          {!hasPayment(initial) && payStatus && payStatus !== 'לא שולם' && <div className="field"><label>איך שולם</label>
            <select value={method} onChange={e => setMethod(e.target.value)}>
              <option value="">—</option>
              {METHODS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>}
          {!hasPayment(initial) && payStatus && payStatus !== 'לא שולם' && <div className="field"><label>אסמכתא (לא חובה)</label><input type="text" value={payRef} placeholder="מס׳ העברה / צ׳ק" onChange={e => setPayRef(e.target.value)} /></div>}
          <div className="field"><label>הערות</label><input type="text" value={notes} onChange={e => setNotes(e.target.value)} /></div>
        </div>

        <datalist id="receipt-products">{products.map(p => <option key={p.id} value={label(p)} />)}</datalist>
        <table className="data-table">
          <thead><tr><th /><th style={{ width: '55%' }}>מוצר (מק״ט / שם)</th><th>כמות</th><th>מחיר מקורי (לפני מע״מ)</th><th>הנחה %</th><th>מחיר שהתקבל</th><th>סה״כ שורה</th><th>שורה כולל מע״מ</th><th>אחוז הנחה שהתקבל</th></tr></thead>
          <tbody>
            {items.map((it, idx) => (
              <tr key={idx} style={{ cursor: 'default' }}>
                <td style={{ paddingInline: 6 }}><button type="button" className="btn btn-danger" aria-label={`מחיקת שורה ${idx + 1}`} title="מחיקת השורה"
                  style={{ borderRadius: 8, padding: '4px 10px' }} onClick={() => removeItem(idx)}>✕</button></td>
                <td>
                  <input type="text" list="receipt-products" value={it.text} placeholder="הקלד מק״ט או שם"
                    onChange={e => pick(idx, e.target.value)} style={{ width: '100%' }} />
                  {it.text && !it.product_id && <small className="neg">לא נמצא מוצר — בחר מהרשימה</small>}
                  {cheaperElsewhere(it) && (() => { const c = cheaperElsewhere(it); return (
                    <div className={`cheaper-note${c.id ? ' clickable' : ''}`} role={c.id ? 'button' : undefined}
                      title={c.id ? 'לחיצה פותחת את התעודה הזו' : undefined}
                      onClick={() => { if (c.id && window.confirm(`לפתוח את תעודה ${c.doc || ''}? שינויים שלא נשמרו בתעודה הנוכחית יאבדו.`)) onOpenReceipt?.(c.id) }}>⚠ {c.system ? 'מחיר הקנייה שמעודכן במוצר זול יותר' : 'קיבלת כבר את המוצר הזה ביותר זול'}: {money(c.price)} אחרי הנחה, לפני מע״מ{c.doc ? ` בתעודה ${c.doc}` : ''}{c.date ? ` (${formatDate(c.date)})` : ''}{c.supplier ? ` · ${c.supplier}` : ''} · כאן אחרי הנחה {money(netCost(it))}, יקר ב-{money(netCost(it) - c.price)}{c.id ? ' · לחץ לפתיחת התעודה ←' : ''}</div>
                  ) })()}
                  {it.hidden && <small className="neg">מוצר ראשי שפוצל לוריאציות — לא נספר במלאי. בחר את הוריאציה (לפי מק״ט).</small>}
                </td>
                <td><input type="number" min="0" value={it.quantity} onChange={e => setItem(idx, { quantity: e.target.value })} style={{ width: 80 }} /></td>
                <td><input type="number" min="0" step="0.01" value={it.unit_cost} onChange={e => setItem(idx, { unit_cost: e.target.value, ...(it.recv !== undefined ? { discount_percent: discountFrom(e.target.value, it.recv) } : {}) })} style={{ width: 110 }} /></td>
                <td><input type="number" min="0" max="100" step="0.1" value={it.discount_percent} onChange={e => setItem(idx, { discount_percent: e.target.value, recv: undefined })} style={{ width: 80 }} /></td>
                <td><input type="number" min="0" step="0.01" style={{ width: 100 }} title="מחיר שהתקבל בפועל — אחוז ההנחה מחושב לבד"
                  value={it.recv !== undefined ? it.recv : (grossCost(it) > 0 ? Math.round(netCost(it) * 100) / 100 : '')}
                  onChange={e => setItem(idx, { recv: e.target.value, discount_percent: discountFrom(it.unit_cost, e.target.value) })} /></td>
                <td>{money((Number(it.quantity) || 0) * netCost(it))}</td>
                <td><b>{money(withVat((Number(it.quantity) || 0) * netCost(it)))}</b></td>
                <td className="pos"><b>{grossCost(it) > 0 ? pct(grossCost(it), netCost(it)) : '—'}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="btn-add" style={{ marginTop: 10 }}
          onClick={() => setItems(l => [...l, emptyItem()])}>+ שורה</button>

        <div className="summary-row" style={{ marginTop: 14 }}>
          <div className="summary-card"><span>אחוז הנחה ממוצע על התעודה (משוקלל)</span><b className="pos">{pct(grossTotal, total)}</b></div>
          <div className="summary-card"><span>סה״כ לפני מע״מ</span><b>{money(total)}</b></div>
          <div className="summary-card"><span>מע״מ {Math.round(VAT_RATE * 100)}%</span><b>{money(withVat(total) - total)}</b></div>
          <div className="summary-card"><span>סה״כ כולל מע״מ (להשוואה לחשבונית)</span><b>{money(withVat(total))}</b></div>
          {payStatus === 'שולם חלקית' && <div className="summary-card"><span>נותר לתשלום</span><b className="neg">{money(Math.max(0, withVat(total) - (Number(paidAmount) || 0)))}</b></div>}
        </div>
        {status === 'סופק' && (
          <label className="cmp-check" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={updateCost} onChange={e => setUpdateCost(e.target.checked)} />
            לעדכן את מחיר הקנייה במוצרים לפי התעודה הזו {updateCost ? '' : <span className="cmp-sub">(כבוי: המחיר נשמר רק בתעודה הזו, מחיר הקנייה במוצר לא משתנה)</span>}
          </label>
        )}
        {error && <div className="err-inline" style={{ marginTop: 12 }}>{error}</div>}
        <div className="modal-actions">
          {onDelete && <button className="btn btn-danger" onClick={onDelete}>{initial.id ? 'מחיקת תעודה' : 'מחיקת טיוטה'}</button>}
          <button className="btn btn-ghost" onClick={onCancel}>ביטול</button>
          {onSaveDraft && <button className="btn btn-ghost" onClick={() => onSaveDraft(form())}>שמירה כטיוטה</button>}
          <button className="btn btn-primary" onClick={() => onSave(form())}>{initial.id ? 'שמירת שינויים' : status === 'סופק' ? 'קליטה למלאי' : 'שמירת הזמנה'}</button>
        </div>
      </div>
    </div>
  )
}
