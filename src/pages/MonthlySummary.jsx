import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { FINANCE_START, formatDate } from '../lib/format'
import { periodFinance, monthList } from '../lib/finance'
import ExportButtons from '../components/ExportButtons'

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
    { label: 'קליטת תעודות', get: c => c.receiptsNoVat },
    { label: 'פחות החזרות לספקים', get: c => c.returned, tone: 'pos' },
    { label: 'הוצאות כלליות', get: c => c.generalNoVat },
    { label: 'שילמתי (הוצאות)', get: c => c.paid, tone: 'neg', strong: true },
    { label: 'הכנסתי', get: c => c.periodIncome, tone: 'pos', strong: true },
    { label: 'הכנסות פחות הוצאות', get: c => c.balance, tone: 'sign', strong: true },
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
    const [o, r, x, w] = await Promise.all([
      supabase.from('orders').select('id, wc_order_id, merged_into_wc_order_id, cost_at_sale, total_amount, discount_amount, coupons, quantity, order_date, order_number, sku, product_name, wc_status, not_supplied, manual_line, product_id, replaces_line_id, is_promo, shipping_total, shipping_method, shipping_company, products(name, cost_with_vat, extra_expenses)').order('order_date', { ascending: false }),
      supabase.from('stock_receipts').select('doc_date, created_at, stock_receipt_items(quantity, unit_cost, discount_percent)'),
      supabase.from('expenses').select('amount, includes_vat, expense_date, created_at'),
      supabase.from('stock_writeoffs').select('quantity, unit_cost, unit_price, kind, created_at, sold_date, products(cost_with_vat)'),
    ])
    const err = [o, r, x, w].find(z => z.error)
    if (err) { setError(err.error.message); setData(d => d || { orders: [], receipts: [], expenses: [], writeoffs: [] }); return }
    setError(''); setData({ orders: o.data, receipts: r.data, expenses: x.data, writeoffs: w.data })
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['orders', 'stock_writeoffs', 'stock_receipts', 'stock_receipt_items', 'expenses'])

  const months = useMemo(() => monthList(), [])
  const cols = useMemo(() => data ? [{ key: 'total', label: 'סה״כ', c: periodFinance(data, FINANCE_START) }, ...months.map(m => ({ key: m.key, label: monthLabel(m.key), c: periodFinance(data, m.from, m.to) }))] : [], [data, months])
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
