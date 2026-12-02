import { receiptGross, receiptNet, paidOf, returnCover } from './receipts'
import { expenseNoVat, returnNet, returnGross } from './pricing'

// דף הספקים: מה קנינו מכל ספק (תעודות סחורה והוצאות כלליות), מה שילמנו, וכמה אנחנו עומדים איתו עכשיו. הכול כולל מע״מ.
// יתרה = כל התעודות וההוצאות − כל התשלומים − זיכוי על החזרות. חיובי = אנחנו חייבים לספק, שלילי = יתרת זכות שלנו.
export const r2 = n => Math.round(n * 100) / 100
export const sum = (list, f) => list.reduce((a, x) => a + f(x), 0)
export const NONE = 'none' // מסמכים בלי ספק
const day = d => String(d || '').slice(0, 10)

export function buildSuppliers({ suppliers, receipts, expenses, payments, returns = [] }) {
  const map = new Map(suppliers.map(s => [s.id, { ...s, docs: [], pays: [], returns: [] }]))
  const of = id => {
    const k = id && map.has(id) ? id : NONE
    if (!map.has(k)) map.set(k, { id: NONE, name: 'ללא ספק', docs: [], pays: [], returns: [] })
    return map.get(k)
  }
  // כמה מכל מסמך שולם דרך תשלומים רשומים
  const covered = new Map()
  for (const p of payments) for (const a of p.supplier_payment_allocations) {
    const k = a.receipt_id || a.expense_id
    covered.set(k, (covered.get(k) || 0) + Number(a.amount))
  }
  const cover = returnCover(receipts, returns) // תעודה → כמה קוזז ממנה מהחזרות
  const docs = new Map()
  const addDoc = (supplierId, d) => { const s = of(supplierId); const returned = cover.get(d.id) || 0; const doc = { ...d, supplier: s, returned, open: r2(d.gross - d.paid - returned) }; s.docs.push(doc); docs.set(d.id, doc); return doc }
  // מסמך שסומן "שולם" ישר בתעודה, בלי תשלום רשום: מוצג כתשלום, מאוחד לפי תאריך, מי שילם ואיך
  const marked = new Map()
  const addMarked = (doc, date, payer, method, ref) => {
    const forMonth = doc.row.paid_for_month || date.slice(0, 7)
    const amount = r2(doc.paid - (covered.get(doc.id) || 0))
    if (!(amount > 0.005)) return
    const k = [doc.supplier.id, date, payer, method, ref, forMonth].join('|')
    let m = marked.get(k)
    if (!m) { m = { id: k, source: 'marked', supplier: doc.supplier, date, forMonth, payer, method, ref, notes: '', amount: 0, docs: [], credit: 0 }; marked.set(k, m); doc.supplier.pays.push(m) }
    m.amount = r2(m.amount + amount); m.docs.push(doc)
  }
  for (const r of receipts) {
    const doc = addDoc(r.supplier_id, { kind: 'goods', id: r.id, row: r, date: day(r.doc_date || r.created_at), name: r.doc_number || 'בלי מספר', label: `תעודה ${r.doc_number || 'בלי מספר'}`, gross: receiptGross(r), net: receiptNet(r), paid: paidOf(r), waiting: r.status === 'בהמתנה לאספקה' })
    addMarked(doc, day(r.paid_at || r.doc_date || r.created_at), r.paid_by || '', r.payment_method || '', r.payment_ref || '')
  }
  for (const e of expenses) {
    const amount = Number(e.amount) || 0
    const doc = addDoc(e.supplier_id, { kind: 'expense', id: e.id, row: e, date: day(e.expense_date || e.created_at), name: e.title, label: `הוצאה: ${e.title}`, gross: amount, net: expenseNoVat(e), paid: e.status === 'שולם' ? amount : 0, waiting: false })
    addMarked(doc, doc.date, e.team_members?.full_name ? `${e.team_members.full_name} שילם` : '', e.payment_method || '', '')
  }
  for (const p of payments) {
    const s = of(p.supplier_id)
    // הוצאה שלא גלויה למשתמש הזה (לא אדמין): גם החלק שלה בתשלום לא נספר, כדי שהיתרה תישאר נכונה
    const hidden = sum(p.supplier_payment_allocations.filter(a => !docs.has(a.receipt_id || a.expense_id)), a => Number(a.amount))
    const seen = p.supplier_payment_allocations.filter(a => docs.has(a.receipt_id || a.expense_id))
    const amount = r2(Number(p.amount) - hidden)
    if (!(amount > 0.005)) continue
    s.pays.push({ id: p.id, source: 'payment', supplier: s, date: day(p.paid_at), forMonth: p.for_month || day(p.paid_at).slice(0, 7), payer: p.paid_by || '', method: p.method || '', ref: p.ref || '', notes: p.notes || '', amount,
      docs: seen.map(a => docs.get(a.receipt_id || a.expense_id)), credit: r2(amount - sum(seen, a => Number(a.amount))) })
  }
  for (const w of returns) {
    const s = of(w.supplier_id)
    s.returns.push({ id: w.id, date: day(w.sold_date), qty: Number(w.quantity), name: w.products?.name || 'מוצר', net: returnNet(w), gross: returnGross(w), credited: w.credited_at, creditDoc: w.credit_doc || '' })
  }
  return [...map.values()].map(s => {
    s.docs.sort((a, b) => a.date.localeCompare(b.date)); s.pays.sort((a, b) => a.date.localeCompare(b.date))
    s.total = r2(sum(s.docs, d => d.gross)); s.paid = r2(sum(s.pays, p => p.amount)); s.returned = r2(sum(s.returns, x => x.gross)); s.balance = r2(s.total - s.paid - s.returned)
    s.openDocs = s.docs.filter(d => d.open > 0.005)
    s.lastPay = s.pays[s.pays.length - 1] || null
    return s
  })
}

// כרטסת: כל התנועות לפי תאריך עם יתרה רצה. month (YYYY-MM) = רק החודש הזה, עם יתרת פתיחה מכל מה שלפניו
export function statement(s, month = '') {
  const moves = [
    ...s.docs.map(d => ({ key: 'd' + d.id, date: d.date, text: d.label, doc: d, debit: d.gross, credit: 0 })),
    ...s.returns.map(x => ({ key: 'r' + x.id, date: x.date, text: 'החזרה', ret: x, debit: 0, credit: x.gross })),
    ...s.pays.map(p => ({ key: 'p' + p.id, date: p.date, text: 'תשלום', pay: p, debit: 0, credit: p.amount })),
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.doc ? 0 : 1) - (b.doc ? 0 : 1))
  let bal = 0, opening = 0
  const rows = []
  for (const m of moves) {
    bal = r2(bal + m.debit - m.credit)
    const k = m.date.slice(0, 7)
    if (month && k < month) opening = bal
    else if (!month || k === month) rows.push({ ...m, balance: bal })
  }
  return { opening, rows, closing: rows.length ? rows[rows.length - 1].balance : opening }
}

// חלוקת סכום בין מסמכים פתוחים, מהישן לחדש. הוצאה כללית משולמת רק במלואה
export function allocate(amount, docs) {
  let left = r2(Number(amount) || 0)
  const out = []
  for (const d of docs) {
    const a = d.kind === 'expense' ? (left + 0.005 >= d.open ? d.open : 0) : Math.min(left, d.open)
    if (a > 0.005) { out.push({ kind: d.kind, id: d.id, amount: r2(a) }); left = r2(left - a) }
  }
  return { alloc: out, left: Math.max(0, left) }
}
