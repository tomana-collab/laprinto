import { Fragment, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { formatDate, formatDateTime, isCountedOrder, FINANCE_START } from '../lib/format'
import { calcOrder } from '../lib/pricing'
import { periodFinance } from '../lib/finance'
import { loadSimpleStock } from '../components/SimpleStock'
import { groupOrders } from '../lib/orders'
import { useLiveReload } from '../lib/useLive'

const OPEN_TASK_STATUSES = ['לביצוע', 'בתהליך']
const today = () => new Date().toISOString().slice(0, 10)

// תקופות לסיכום כספי. range מחזיר [from, to) בתאריכים YYYY-MM-DD ('' = בלי גבול)
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const PERIODS = [
  { key: 'month', label: 'החודש', range: () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ''] } },
  { key: 'last', label: 'חודש שעבר', range: () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1)), ymd(new Date(d.getFullYear(), d.getMonth(), 1))] } },
  { key: 'quarter', label: 'רבעון (3 חודשים)', range: () => { const d = new Date(); return [ymd(new Date(d.getFullYear(), d.getMonth() - 2, 1)), ''] } },
  { key: 'custom', label: 'מותאם אישית', range: null },
  { key: 'all', label: 'הכל', range: () => ['', ''] },
]
const ils = n => `${Math.round(n) < 0 ? '−' : ''}₪${Math.abs(Math.round(n)).toLocaleString('he-IL')}`

export default function Dashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [period, setPeriod] = useState('month') // ברירת מחדל: החודש
  const [customFrom, setCustomFrom] = useState(() => ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)))
  const [customTo, setCustomTo] = useState(() => ymd(new Date()))

  const [stock, setStock] = useState(null) // המלאי הקיים עכשיו. null = עוד נטען, false = הטעינה נכשלה

  async function loadStock() {
    try { setStock((await loadSimpleStock()).filter(r => r.stock > 0)) } catch { setStock(s => s || false) }
  }
  async function load() {
    const [tasks, expenses, receipts, orders, writeoffs, ads, adsVat] = await Promise.all([
      supabase.from('tasks').select('*, team_members(full_name)'),
      supabase.from('expenses').select('*, team_members(full_name)'),
      supabase.from('stock_receipts').select('doc_date, created_at, stock_receipt_items(quantity, unit_cost, discount_percent)'),
      supabase.from('orders').select('id, wc_order_id, merged_into_wc_order_id, cost_at_sale, total_amount, discount_amount, quantity, order_date, order_number, sku, product_name, wc_status, not_supplied, manual_line, product_id, replaces_line_id, is_promo, shipping_total, shipping_method, shipping_company, products(name, product_url, cost_with_vat, extra_expenses)').order('order_date', { ascending: false }),
      supabase.from('stock_writeoffs').select('quantity, unit_cost, unit_price, kind, created_at, sold_date, products(cost_with_vat)'),
      supabase.from('ad_spend_daily').select('date, platform, spend').order('date', { ascending: false }),
      supabase.from('app_settings').select('key, value').like('key', 'ads_vat_%'),
    ])
    const firstError = [tasks, expenses, receipts, orders, writeoffs, ads, adsVat].find(r => r.error)
    if (firstError) { setError(firstError.error.message); return }
    setError('')
    const vatOf = platform => 1 + (Number(adsVat.data.find(x => x.key === `ads_vat_${platform}`)?.value) || 0) / 100
    const adSpend = ads.data.map(a => ({ ...a, spend: Number(a.spend) * vatOf(a.platform) }))
    setData({ tasks: tasks.data, expenses: expenses.data, receipts: receipts.data, orders: orders.data, writeoffs: writeoffs.data, adSpend })
  }
  useEffect(() => { load() }, [])
  useEffect(() => { loadStock() }, [])
  useLiveReload(loadStock, ['stock_receipts', 'stock_receipt_items', 'orders', 'products', 'stock_writeoffs'])
  // הטבלה מתעדכנת מיד כשנרשמת הזמנה, תעודה, הוצאה או תנועת מלאי
  useLiveReload(load, ['orders', 'stock_writeoffs', 'stock_receipts', 'stock_receipt_items', 'expenses'])

  // תקלה רגעית ברענון אוטומטי לא מוחקת את המסך: הנתונים האחרונים נשארים, עם הודעה מעליהם
  if (!data) return error ? <div className="err-inline">{error}</div> : <div className="loading">טוען...</div>

  const openTasks = data.tasks.filter(t => OPEN_TASK_STATUSES.includes(t.status))
  const closedTasks = data.tasks.filter(t => t.status === 'הושלם')
  const totalTasks = data.tasks.length
  const openPct = totalTasks > 0 ? Math.round((openTasks.length / totalTasks) * 100) : 0

  // ביטולים/החזרים/ממתינות לתשלום לא נספרים כהכנסה
  const sales = data.orders.filter(isCountedOrder)
  // הזמנה עם כמה פריטים מוצגת כשורה אחת
  const recentSales = groupOrders(sales).slice(0, 10)
  const paidByTotals = {}
  for (const e of data.expenses) {
    const name = e.team_members?.full_name || 'לא צוין'
    paidByTotals[name] = (paidByTotals[name] || 0) + (e.amount || 0)
  }
  const paidByEntries = Object.entries(paidByTotals).sort((a, b) => b[1] - a[1])

  // סיכום לתקופה שנבחרה. לא סופרים לפני FINANCE_START
  const P = PERIODS.find(x => x.key === period)
  const [rawFrom, to] = P.range ? P.range() : [customFrom, customTo ? ymd(new Date(new Date(customTo).getTime() + 86400000)) : '']
  const from = [rawFrom, FINANCE_START].sort().pop()
  const f = periodFinance(data, from, to)
  const periodLabel = P.label
  // adSpend ממוין מהחדש לישן: התאריך הראשון הוא היום האחרון שיש עליו נתונים
  const adsUntil = data.adSpend[0]?.date
  const financingNote = [`גוגל ${ils(f.adsGoogle)} · מטא ${ils(f.adsMeta)}`, f.financingManual ? `נרשם ידנית ${ils(f.financingManual)}` : '', adsUntil ? `נתוני פרסום עד ${formatDate(adsUntil)}` : 'עוד לא התקבלו נתוני פרסום'].filter(Boolean).join(' · ')
  // כמה מכירות בתקופה: הזמנות (בלי קד״מ), ובנפרד יחידות בסיטונאות ובנלקח בעלות כשיש
  const salesNote = [`${f.orders} הזמנות (כולל משלוח ששולם)`, f.wholesaleUnits ? `${f.wholesaleUnits} יח׳ בסיטונאות` : '', f.takenUnits ? `${f.takenUnits} יח׳ נלקחו בעלות` : ''].filter(Boolean).join(' · ')
  // טבלת הרווח: הכול כולל מע״מ, והשורה האחרונה היא הרווח חלקי 1.18
  const profitRows = [
    { id: 'sales', label: `מכירות כולל מע״מ · ממוצע ${ils(f.orders ? f.ordersIncomeVat / f.orders : 0)} לעסקה`, note: salesNote, value: f.periodIncomeVat },
    { label: 'סה״כ הוצאות כולל מע״מ', note: `קניות מספקים ${ils(f.purchasesVat)} (תעודות בתקופה, אחרי החזרות) · הוצאות אחרות ${ils(f.otherVat)}`, value: f.purchasesVat + f.otherVat, cost: true },
    { label: 'סה״כ רווח גולמי', note: 'מכירות מינוס הוצאות', value: f.grossVat, total: true },
    // אותו מספר כמו "רווח ממכירות" בעמוד ההזמנות (OrdersSummary), ללא מע״מ. לידיעה בלבד: לא נכנס לרווח הסופי
    { id: 'salesProfit', label: `רווח מכירות בפועל (ללא מע״מ) · ממוצע ${ils(f.avgOrderProfit)} להזמנה`, note: `כמו בעמוד ההזמנות: מה שמכרת פחות מחיר הקנייה של מה שנמכר, אחרי משלוח וסליקה${f.unknownCount ? ` · ${f.unknownCount} הזמנות עם מוצר בלי עלות לא נספרו` : ''}`, value: f.grossProfit + f.wholesaleProfit + f.takenProfit, signed: true, stockAfter: true },
    { label: 'סה״כ הוצאות מימון', note: financingNote, value: f.financingVat, cost: true },
    { label: 'סה״כ הוצאות סליקה', note: '0.75% ועוד מע״מ, מחושב מההזמנות', value: f.clearingVat, cost: true },
    { label: 'סה״כ רווח כולל מע״מ', value: f.profitVat, total: true },
    { label: 'סה״כ רווח לא כולל מע״מ', note: 'הרווח כולל מע״מ חלקי 1.18', value: f.profitNoVat, total: true },
  ]

  // שווי המלאי שעוד לא נמכר, לפי עלות קנייה כולל מע״מ. מצב נוכחי: לא תלוי בתקופה ולא נכנס לחישוב הרווח
  const stockValue = (stock || []).reduce((a, r) => a + r.costValue, 0)
  const stockUnits = (stock || []).reduce((a, r) => a + r.stock, 0)
  const stockNoCost = (stock || []).filter(r => !r.cost).length

  const openTasksSorted = [...openTasks].sort((a, b) => (a.due_date || '9999') < (b.due_date || '9999') ? -1 : 1)

  return (
    <div>
      <div className="module-head"><h2>📊 דאשבורד</h2></div>
      {error && <div className="err-inline">{error}</div>}

      <div className="dash-section">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>סיכום כספי · {periodLabel}{from ? ` (מ-${formatDate(from)}${to ? ` עד ${formatDate(ymd(new Date(new Date(to).getTime() - 86400000)))}` : ''})` : ''}</h3>
          <div className="status-filter" style={{ margin: 0 }}>
            {PERIODS.map(x => (
              <button key={x.key} className={period === x.key ? 'active' : ''} onClick={() => setPeriod(x.key)}>{x.label}</button>
            ))}
          </div>
        </div>
        {period === 'custom' && (
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
            <label>מתאריך <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} /></label>
            <label>עד תאריך <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} /></label>
          </div>
        )}
        <div className="table-wrap">
          <table className="data-table profit-table">
            <tbody>
              {profitRows.map(r => (
                <Fragment key={r.id || r.label}>
                  <tr className={r.total ? 'profit-total' : ''}>
                    <th scope="row">{r.label}{r.note && <small>{r.note}</small>}</th>
                    <td className={r.total || r.signed ? (r.value >= 0 ? 'pos' : 'neg') : ''}>{ils(r.cost && Math.round(r.value) ? -r.value : r.value)}</td>
                  </tr>
                  {r.stockAfter && (
                    <tr className="profit-stock">
                      <th scope="row">שווי מלאי קיים שלא נמכר<small>לפי עלות קנייה כולל מע״מ, נכון לעכשיו{stock ? ` · ${stockUnits} יח׳` : ''}{stockNoCost ? ` · ${stockNoCost} מוצרים בלי עלות לא נספרו` : ''}. לא נכנס לחישוב הרווח</small></th>
                      <td>{stock ? ils(stockValue) : stock === false ? 'לא נטען' : '…'}</td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="dash-section">
        <h3>מכירות אחרונות</h3>
        {recentSales.length === 0 ? <div className="empty-col">אין מכירות עדיין — סנכרן הזמנות בדף ההזמנות</div> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>תאריך</th><th>הזמנה</th><th>מוצר</th><th>מק"ט</th><th>כמות</th><th>מכירה</th><th>רווח (ללא מע״מ)</th></tr>
              </thead>
              <tbody>
                {recentSales.map((o, i) => {
                  const c = calcOrder(o)
                  return (
                    <tr key={i} style={{ cursor: 'default' }}>
                      <td>{formatDateTime(o.order_date) || '—'}</td>
                      <td>{o.order_number ? `#${o.order_number}` : '—'}</td>
                      <td>{o.lines.map(l => {
                        const name = l.products?.name || l.product_name || '—'
                        return <div key={l.id}>{l.products?.product_url ? <a href={l.products.product_url} target="_blank" rel="noreferrer">{name}</a> : name}</div>
                      })}</td>
                      <td>{o.sku || '—'}</td>
                      <td>{o.quantity}</td>
                      <td>₪{c.sale}</td>
                      <td>{c.promoOnly ? <span className="sup-stock" title={`עלות ₪${c.giveCost} נספרת בפחת וקד״מ`}>🎁 קד״מ</span> : c.profit === null ? '—' : <span className={c.profit >= 0 ? 'pos' : 'neg'} title={c.shipEstimated ? 'משלוח לפי ממוצע: לא נבחרה חברת שליחויות' : undefined}>₪{c.profit}{c.shipEstimated ? '*' : ''}</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="dash-section">
        <h3>משימות: פתוחות מול סגורות</h3>
        {totalTasks === 0 ? <div className="empty-col">אין משימות עדיין</div> : (
          <div className="pie-row">
            <div
              className="pie-chart"
              style={{ background: `conic-gradient(var(--violet) 0% ${openPct}%, var(--chart-teal) ${openPct}% 100%)` }}
            />
            <div className="pie-legend">
              <div className="pie-legend-item">
                <span className="pie-swatch" style={{ background: 'var(--violet)' }} />
                פתוחות — <b>{openTasks.length}</b> ({openPct}%)
              </div>
              <div className="pie-legend-item">
                <span className="pie-swatch" style={{ background: 'var(--chart-teal)' }} />
                הושלמו — <b>{closedTasks.length}</b> ({100 - openPct}%)
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="dash-section">
        <h3>משימות פתוחות ובתהליך</h3>
        {openTasksSorted.length === 0 ? <div className="empty-col">אין משימות פתוחות</div> : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr><th>כותרת</th><th>אחראי</th><th>סטטוס</th><th>תאריך יעד</th></tr>
              </thead>
              <tbody>
                {openTasksSorted.map(t => {
                  const overdue = t.due_date && t.due_date < today()
                  return (
                    <tr key={t.id}>
                      <td>{t.title}</td>
                      <td>{t.team_members?.full_name || '—'}</td>
                      <td>{t.status}</td>
                      <td className={overdue ? 'dash-overdue' : ''}>{formatDate(t.due_date) || '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {paidByEntries.length > 0 && (
        <div className="dash-section">
          <h3>הוצאות לפי מי ששילם</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>מי שילם</th><th>סה"כ ששילם</th></tr></thead>
              <tbody>
                {paidByEntries.map(([name, total]) => (
                  <tr key={name}><td>{name}</td><td>₪{total.toFixed(0)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
