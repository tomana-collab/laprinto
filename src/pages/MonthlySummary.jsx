import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { FINANCE_START, formatDate } from '../lib/format'
import { periodFinance, monthList } from '../lib/finance'
import ExportButtons from '../components/ExportButtons'
import { buildSuppliers } from '../lib/suppliers'
import { SUPPLIER_RETURN, VAT_RATE } from '../lib/pricing'

// הנה״ח → סיכומים חודשיים: כל הנתונים הכספיים בטבלה אחת, חודש בכל עמודה ועמודת סה״כ מתחילת המעקב.
// הכול ללא מע״מ אלא אם כתוב אחרת, ובאותם כללים של הדשבורד (src/lib/finance.js)
const monthLabel = k => new Date(`${k}-01T12:00:00`).toLocaleDateString('he-IL', { month: 'long', year: 'numeric' })
const ils = n => `${n < 0 ? '−' : ''}₪${Math.abs(Math.round(n)).toLocaleString('he-IL')}`
const FMT = { ils, n: n => Math.round(n).toLocaleString('he-IL'), pct: n => `${(n * 100).toFixed(1)}%` }

// tone: pos (ירוק), neg (אדום), sign (לפי הסימן). strong = שורת סיכום מודגשת
const SECTIONS = [
  { title: 'מכירות', rows: [
    { label: 'הזמנות מהאתר (מספר)', get: c => c.orders, fmt: 'n' },
    { label: 'מכר מהזמנות, כולל משלוח ששולם', get: c => c.ordersIncome, tone: 'pos' },
    { label: 'מכר מסיטונאות', get: c => c.wholesaleSales, tone: 'pos' },
    { label: 'מכר ממוצרים שנלקחו בעלות (מה ששולם)', get: c => c.takenPaid, tone: 'pos' },
    { label: 'סה״כ מכר ללא מע״מ', get: c => c.periodIncome, tone: 'pos', strong: true },
    { label: 'סה״כ מכר כולל מע״מ', get: c => c.periodIncomeVat, tone: 'pos' },
  ] },
  { title: 'ניצול קופונים', rows: [
    { label: 'הזמנות שנוצל בהן קופון', get: c => c.couponOrders, fmt: 'n' },
    { label: 'כסף שמומש בקופונים, כולל מע״מ (כפי שירד ללקוחות)', get: c => c.couponDiscount, tone: 'neg', strong: true },
    { label: 'אותו סכום ללא מע״מ', get: c => c.couponDiscountNoVat, tone: 'neg' },
    { label: 'מתוך המכירות לפני הנחה', get: c => c.couponShare, fmt: 'pct' },
    { coupons: true },
  ] },
  { title: 'רווח על ההזמנות', rows: [
    { label: 'מכירות המוצרים (אחרי קופונים, בהזמנות שיש להן עלות)', get: c => c.saleKnown },
    { label: 'מחיר הקנייה של המוצרים', get: c => c.cogs, tone: 'neg' },
    { label: 'לקוחות שילמו על משלוח', get: c => c.shipPaidKnown },
    { label: 'עלות המשלוחים שלנו', get: c => c.shipKnown, tone: 'neg' },
    { label: 'עמלות סליקה', get: c => c.fees, tone: 'neg' },
    { label: 'רווח על ההזמנות', get: c => c.grossProfit, tone: 'sign', strong: true },
  ] },
  { title: 'נמכר לסיטונאות', rows: [
    { label: 'יחידות', get: c => c.wholesaleUnits, fmt: 'n' },
    { label: 'מחיר קנייה', get: c => c.wholesaleCost, tone: 'neg' },
    { label: 'רווח מסיטונאות', get: c => c.wholesaleProfit, tone: 'sign', strong: true },
  ] },
  { title: 'נלקח בעלות', rows: [
    { label: 'יחידות', get: c => c.takenUnits, fmt: 'n' },
    { label: 'שולם (נספר בהכנסות)', get: c => c.takenPaid },
    { label: 'מחיר קנייה', get: c => c.takenCost, tone: 'neg' },
    { label: 'רווח מנלקח בעלות (שולם פחות מחיר קנייה)', get: c => c.takenProfit, tone: 'sign', strong: true },
  ] },
  { title: 'פחת', rows: [
    { label: 'יחידות', get: c => c.writeoffUnits, fmt: 'n' },
    { label: 'כמה הפחת עלה לי', get: c => c.writeoffCost, tone: 'neg', strong: true },
  ] },
  { title: 'קד״מ (מתנות וחלוקה בלי חיוב)', rows: [
    { label: 'יחידות', get: c => c.giveUnits, fmt: 'n' },
    { label: 'כמה הקד״מ עלה לי', get: c => c.giveCost, tone: 'neg', strong: true },
  ] },
  { title: 'הוצאות והכנסות', rows: [
    { label: 'שולם לספקים ובהוצאות, כולל מע״מ (תשלומים לפי "על חודש" בדף הספקים)', get: c => c.paidGross, tone: 'neg', strong: true },
    { label: 'אותו סכום ללא מע״מ', get: c => c.paidNet, tone: 'neg' },
    { label: 'הכנסתי', get: c => c.periodIncome, tone: 'pos', strong: true },
    { label: 'הכנסות פחות מה ששולם (ללא מע״מ)', get: c => c.balance, tone: 'sign', strong: true },
  ] },
  { title: 'מע״מ', rows: [
    { label: 'מע״מ על המכירות', get: c => c.vatOnSales },
    { label: 'מע״מ על ההוצאות', get: c => c.vatOnExpenses },
    { label: 'מע״מ לתשלום (שלילי = החזר)', get: c => c.vatToPay, tone: 'sign', strong: true },
  ] },
  { title: 'שורה תחתונה', rows: [
    { label: 'רווח סופי (רווח על ההזמנות והסיטונאות, פחות פחת וקד״מ והוצאות כלליות, ועוד הרווח מנלקח בעלות)', get: c => c.finalProfit, tone: 'sign', strong: true },
  ] },
]

export default function MonthlySummary() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  async function load() {
    const [o, r, x, w, sp, pm] = await Promise.all([
      supabase.from('orders').select('id, wc_order_id, merged_into_wc_order_id, cost_at_sale, total_amount, discount_amount, coupons, quantity, order_date, order_number, sku, product_name, wc_status, not_supplied, manual_line, product_id, replaces_line_id, is_promo, shipping_total, shipping_method, shipping_company, products(name, cost_with_vat, extra_expenses)').order('order_date', { ascending: false }),
      supabase.from('stock_receipts').select('*, stock_receipt_items(id, quantity, unit_cost, discount_percent)'),
      supabase.from('expenses').select('*, team_members(full_name)'),
      supabase.from('stock_writeoffs').select('*, products(name, cost_with_vat)'),
      supabase.from('suppliers').select('*'),
      supabase.from('supplier_payments').select('*, supplier_payment_allocations(id, receipt_id, expense_id, amount)'),
    ])
    const err = [o, r, x, w, sp, pm].find(z => z.error)
    if (err) { setError(err.error.message); setData(d => d || { orders: [], receipts: [], expenses: [], writeoffs: [], suppliers: [], payments: [] }); return }
    setError(''); setData({ orders: o.data, receipts: r.data, expenses: x.data, writeoffs: w.data, suppliers: sp.data, payments: pm.data })
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['orders', 'stock_writeoffs', 'stock_receipts', 'stock_receipt_items', 'expenses', 'supplier_payments'])

  const months = useMemo(() => monthList(), [])
  // מה ששולם: אותם תשלומים של דף הספקים (לפי תאריך התשלום), כולל מה שסומן "שולם" ישר בתעודה או בהוצאה
  const pays = useMemo(() => data ? buildSuppliers({ suppliers: data.suppliers, receipts: data.receipts, expenses: data.expenses, payments: data.payments, returns: data.writeoffs.filter(w => w.kind === SUPPLIER_RETURN) }).flatMap(s => s.pays) : [], [data])
  const cols = useMemo(() => {
    if (!data) return []
    const make = (from, to) => {
      const f = periodFinance(data, from, to)
      const lo = [from, FINANCE_START].sort().pop()
      // לפי "על חודש" של התשלום (ברירת מחדל: חודש תאריך התשלום)
      const list = pays.filter(p => p.forMonth >= lo.slice(0, 7) && (!to || p.forMonth < to.slice(0, 7)))
      const paidGross = list.reduce((a, p) => a + p.amount, 0)
      // ללא מע״מ: לפי היחס בין נטו לברוטו של המסמכים ששולמו; תשלום בלי מסמך (יתרת זכות) נחשב עם מע״מ
      const paidNet = list.reduce((a, p) => { const g = p.docs.reduce((x, d) => x + d.gross, 0); return a + p.amount * (g > 0 ? p.docs.reduce((x, d) => x + d.net, 0) / g : 1 / (1 + VAT_RATE)) }, 0)
      return { ...f, paidGross, paidNet, balance: f.periodIncome - paidNet }
    }
    return [{ key: 'total', label: 'סה״כ', c: make(FINANCE_START) }, ...months.map(m => ({ key: m.key, label: monthLabel(m.key), c: make(m.from, m.to) }))]
  }, [data, months, pays])
  if (!data) return <div className="loading">טוען סיכומים...</div>

  const codes = [...new Set(cols.flatMap(col => col.c.coupons.map(x => x.code)))].sort()
  const cell = (row, c) => {
    const v = row.get(c)
    if (!v || Math.abs(v) < 0.005) return { text: '—', cls: 'cmp-sub' }
    const tone = row.tone === 'sign' ? (v >= 0 ? 'pos' : 'neg') : row.tone || ''
    return { text: FMT[row.fmt || 'ils'](v), cls: tone }
  }
  const couponCell = (code, c) => { const x = c.coupons.find(y => y.code === code); return x ? { text: `${ils(x.discount)} · ${x.orders} הזמנות`, cls: 'neg' } : { text: '—', cls: 'cmp-sub' } }
  const exportRows = () => SECTIONS.flatMap(s => [[s.title, ...cols.map(() => '')], ...s.rows.flatMap(r => r.coupons
    ? codes.map(code => [`קופון ${code}`, ...cols.map(col => couponCell(code, col.c).text)])
    : [[r.label, ...cols.map(col => { const v = r.get(col.c); return r.fmt === 'pct' ? FMT.pct(v) : Math.round(v * 100) / 100 })]])])

  return (
    <div>
      <div className="module-head">
        <h2>🗓️ סיכומים חודשיים</h2>
        <ExportButtons name="sikumim-hodshiim" title="סיכומים חודשיים (ללא מע״מ)" getData={() => ({ headers: ['סעיף', ...cols.map(c => c.label)], rows: exportRows() })} />
      </div>
      {error && <div className="err-inline">{error}</div>}
      <div className="cmp-sub" style={{ marginBottom: 10 }}>
        כל הסכומים ללא מע״מ, אלא אם כתוב אחרת. הסיכום נספר מ-{formatDate(FINANCE_START)}. החודש הנוכחי הוא חודש חלקי. סיטונאות, נלקח בעלות והחזרות נספרים בחודש של התאריך שנרשם עליהם.
      </div>
      <div className="table-wrap monthly-wrap">
        <table className="data-table monthly-table">
          <thead><tr><th>סעיף</th>{cols.map(col => <th key={col.key} className={col.key === 'total' ? 'monthly-total' : ''}>{col.label}</th>)}</tr></thead>
          <tbody>
            {SECTIONS.map(s => (
              <MonthlySection key={s.title} s={s} cols={cols} codes={codes} cell={cell} couponCell={couponCell} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function MonthlySection({ s, cols, codes, cell, couponCell }) {
  return <>
    <tr className="monthly-section"><td colSpan={cols.length + 1}>{s.title}</td></tr>
    {s.rows.map((r, i) => r.coupons
      ? (codes.length ? codes.map(code => (
          <tr key={`c${code}`} style={{ cursor: 'default' }}><td className="monthly-sub">קופון <b>{code}</b></td>
            {cols.map(col => { const x = couponCell(code, col.c); return <td key={col.key} className={`${x.cls} ${col.key === 'total' ? 'monthly-total' : ''}`}>{x.text}</td> })}</tr>
        )) : <tr key="nc" style={{ cursor: 'default' }}><td className="monthly-sub cmp-sub" colSpan={cols.length + 1}>אין קופונים בתקופה</td></tr>)
      : <tr key={i} className={r.strong ? 'monthly-strong' : ''} style={{ cursor: 'default' }}>
          <td>{r.label}</td>
          {cols.map(col => { const x = cell(r, col.c); return <td key={col.key} className={`${x.cls} ${col.key === 'total' ? 'monthly-total' : ''}`}>{x.text}</td> })}
        </tr>)}
  </>
}
