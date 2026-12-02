import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { formatDate, formatDateTime, isCountedOrder, FINANCE_START } from '../lib/format'
import { calcOrder, receiptsTotalNoVat, receiptsTotalWithVat, expenseNoVat, expenseVat, expensesInRange, giveawayLineIds, WHOLESALE, calcWholesale, wholesaleDay, returnsInRange, returnNet, unitCostAtSale, VAT_RATE, getShippingCost } from '../lib/pricing'
import { groupOrders } from '../lib/orders'
import { loadSimpleStock } from '../components/SimpleStock'
import { useNav } from '../contexts/NavContext'
import { useLiveReload } from '../lib/useLive'

const OPEN_TASK_STATUSES = ['לביצוע', 'בתהליך']
const CLOSED_OPP_STATUSES = ['סגור-הצלחה', 'סגור-נכשל']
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
const ils = n => `₪${Math.round(n).toLocaleString('he-IL')}`

export default function Dashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const nav = useNav()
  const [period, setPeriod] = useState('month') // ברירת מחדל: החודש
  const [customFrom, setCustomFrom] = useState(() => ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)))
  const [customTo, setCustomTo] = useState(() => ymd(new Date()))
  const [stock, setStock] = useState(null) // שווי הסחורה שבמלאי (חלון "במלאי")
  const [writeoffs, setWriteoffs] = useState([]) // פחת
  const loadWriteoffs = () => supabase.from('stock_writeoffs').select('quantity, unit_cost, unit_price, kind, created_at, sold_date, products(cost_with_vat)').then(({ data }) => setWriteoffs(data || []))
  useEffect(() => {
    loadSimpleStock().then(setStock).catch(() => setStock([]))
    loadWriteoffs()
  }, [])
  // פחת / נלקח בעלות שנרשמו בזמן שהדשבורד פתוח — מתעדכנים מיד, בלי רענון
  useLiveReload(loadWriteoffs, ['stock_writeoffs'])

  useEffect(() => {
    async function load() {
      const [tasks, expenses, receipts, orders, opportunities, products, suppliers, teamMembers, ideas, trends] = await Promise.all([
        supabase.from('tasks').select('*, team_members(full_name)'),
        supabase.from('expenses').select('*, team_members(full_name)'),
        supabase.from('stock_receipts').select('doc_date, created_at, stock_receipt_items(quantity, unit_cost, discount_percent)'),
        supabase.from('orders').select('id, wc_order_id, merged_into_wc_order_id, cost_at_sale, total_amount, discount_amount, quantity, order_date, order_number, sku, product_name, wc_status, not_supplied, manual_line, product_id, replaces_line_id, is_promo, shipping_total, shipping_method, shipping_company, products(name, product_url, cost_with_vat, extra_expenses)').order('order_date', { ascending: false }),
        supabase.from('opportunities').select('status, value'),
        supabase.from('products').select('status'),
        supabase.from('suppliers').select('id', { count: 'exact', head: true }),
        supabase.from('team_members').select('id', { count: 'exact', head: true }),
        supabase.from('ideas').select('id', { count: 'exact', head: true }),
        supabase.from('trends').select('id', { count: 'exact', head: true }),
      ])

      const firstError = [tasks, expenses, receipts, orders, opportunities, products, suppliers, teamMembers, ideas, trends]
        .find(r => r.error)
      if (firstError) { setError(firstError.error.message); return }

      setData({
        tasks: tasks.data,
        expenses: expenses.data,
        receipts: receipts.data,
        orders: orders.data,
        opportunities: opportunities.data,
        products: products.data,
        suppliersCount: suppliers.count || 0,
        teamMembersCount: teamMembers.count || 0,
        ideasCount: ideas.count || 0,
        trendsCount: trends.count || 0,
      })
    }
    load()
  }, [])

  if (error) return <div className="err-inline">{error}</div>
  if (!data) return <div className="loading">טוען...</div>

  const openTasks = data.tasks.filter(t => OPEN_TASK_STATUSES.includes(t.status))
  const closedTasks = data.tasks.filter(t => t.status === 'הושלם')
  const totalTasks = data.tasks.length
  const openPct = totalTasks > 0 ? Math.round((openTasks.length / totalTasks) * 100) : 0

  const openOpps = data.opportunities.filter(o => !CLOSED_OPP_STATUSES.includes(o.status))
  const openOppsValue = openOpps.reduce((a, o) => a + (o.value || 0), 0)

  // ביטולים/החזרים/ממתינות לתשלום לא נספרים כהכנסה
  const sales = data.orders.filter(isCountedOrder)
  // הזמנה עם כמה פריטים מוצגת כשורה אחת
  const recentSales = groupOrders(sales).slice(0, 10)
  const totalExpenses = data.expenses.reduce((a, e) => a + (e.amount || 0), 0)
  const paidExpenses = data.expenses.filter(e => e.status === 'שולם').reduce((a, e) => a + (e.amount || 0), 0)
  const pendingExpenses = totalExpenses - paidExpenses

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
  const inPeriod = o => { const d = String(o.order_date || '').slice(0, 10); return d >= from && (!to || d < to) }
  const periodSales = sales.filter(inPeriod)
  // קד"מ / ללא חיוב (הזמנת קד"מ, או מוצר שנוסף להזמנה בלי חיוב) לא נכנסים לרווח על ההזמנות — העלות שלהם בקובייה נפרדת
  // (נבדק מול ההזמנה המלאה: מוצר שנוסף במקום מוצר שלא סופק הוא לא מתנה, והעלות שלו יורדת מרווח ההזמנה)
  const giveIds = new Set(groupOrders(periodSales).flatMap(g => [...giveawayLineIds(g.lines)]))
  const isGiveaway = l => giveIds.has(l.id)
  const giveLines = periodSales.filter(l => isGiveaway(l) && !l.not_supplied)
  // עלות ללא מע״מ (מחיר הקנייה נשמר כולל מע״מ)
  const lineCostOf = l => unitCostAtSale(l) > 0 ? (unitCostAtSale(l) / (1 + VAT_RATE) + (Number(l.products?.extra_expenses) || 0)) * (Number(l.quantity) || 0) : null
  // קד״מ שנרשם ישר מהמלאי, בלי הזמנה (stock_writeoffs; העלות נשמרת ללא מע״מ)
  const periodPromo = writeoffs.filter(w => { const d = String(w.created_at || '').slice(0, 10); return w.kind === 'קד״מ' && d >= from && (!to || d < to) })
  const giveCost = giveLines.reduce((a, l) => a + (lineCostOf(l) || 0), 0) + periodPromo.reduce((a, w) => a + Number(w.quantity) * Number(w.unit_cost), 0)
  const giveMissing = giveLines.filter(l => l.product_id && lineCostOf(l) === null).length + periodPromo.filter(w => !(Number(w.unit_cost) > 0)).length
  const giveUnits = giveLines.reduce((a, l) => a + (Number(l.quantity) || 0), 0) + periodPromo.reduce((a, w) => a + Number(w.quantity), 0)
  // פחת בתקופה: כמות × עלות ליחידה ברגע הרישום
  const periodAll = writeoffs.filter(w => { const d = String(w.created_at || '').slice(0, 10); return d >= from && (!to || d < to) })
  const periodWriteoffs = periodAll.filter(w => (w.kind || 'פחת') === 'פחת')
  // נלקח בעלות: מוצרים שלקחנו מהמלאי ושילמנו עליהם עלות — התשלום נספר כהכנסה
  const periodTaken = periodAll.filter(w => w.kind === 'נלקח בעלות')
  const takenPaid = periodTaken.reduce((a, w) => a + Number(w.quantity) * (w.unit_price != null ? Number(w.unit_price) : Number(w.unit_cost)), 0)
  // ברווח: התשלום פחות מחיר הקנייה (ללא מע״מ). מוצר בלי עלות לא נספר ברווח
  const taken = periodTaken.map(w => calcWholesale({ ...w, unit_price: w.unit_price ?? w.unit_cost }))
  const takenProfit = taken.reduce((a, w) => a + (w.profit || 0), 0)
  const takenCost = taken.reduce((a, w) => a + (w.cost || 0), 0)
  const takenNoCost = taken.filter(w => w.profit === null).length
  const takenUnits = periodTaken.reduce((a, w) => a + Number(w.quantity), 0)
  // נמכר לסיטונאות: נספר בחודש של תאריך המכירה, גם אם נרשם בחודש אחר. כל מכירה נחשבת ששולמה. המחיר והעלות ללא מע״מ. מכירה של מוצר בלי עלות נספרת בהכנסות ולא ברווח
  const periodWholesale = writeoffs.filter(w => w.kind === WHOLESALE && wholesaleDay(w) >= from && (!to || wholesaleDay(w) < to))
  const wholesale = periodWholesale.map(calcWholesale)
  const wholesaleUnits = periodWholesale.reduce((a, w) => a + Number(w.quantity), 0)
  const wholesaleSales = wholesale.reduce((a, w) => a + w.sale, 0)
  const wholesaleCost = wholesale.reduce((a, w) => a + (w.cost || 0), 0)
  const wholesaleProfit = wholesale.reduce((a, w) => a + (w.profit || 0), 0)
  const wholesaleNoCost = wholesale.filter(w => w.profit === null).length
  // עלות הפחת נשמרת כולל מע״מ — ברווח נספרת ללא מע״מ
  const writeoffCost = periodWriteoffs.reduce((a, w) => a + Number(w.quantity) * Number(w.unit_cost), 0) / (1 + VAT_RATE)
  const writeoffUnits = periodWriteoffs.reduce((a, w) => a + Number(w.quantity), 0)
  // לפי הזמנה (שורות של אותה הזמנה מאוחדות; מוצר שהוחלף לא נספר פעמיים)
  const periodGroups = groupOrders(periodSales.filter(l => !isGiveaway(l)))
  const periodOrders = periodGroups.map(calcOrder)
  // הזמנות עם מוצר בלי עלות: לפירוט בהערה (מספר הזמנה ומוצר, לחיצים)
  const missingList = periodGroups.filter((g, i) => periodOrders[i].cost === null)
    .map(g => ({ id: g.id, num: g.order_number, paid: calcOrder(g).paid, products: (g.lines || [g]).filter(l => !l.not_supplied && (l.product_id ? !(Number(l.products?.cost_with_vat) > 0) : !l.manual_line)) }))
  // מוצר שהוחלף לא נספר פעמיים: calcOrder סופר רק את המוצר המחליף (המכירה עברה אליו, ולמוצר שהוחלף אין עלות)
  // הרווח מחושב רק על הזמנות שיש עלות לכל המוצרים שלהן (הזמנה עם מוצר בלי עלות לא נכללת ברווח)
  const known = periodOrders.filter(c => c.cost !== null)
  const missingCost = periodOrders.length - known.length
  // כל הסכומים כאן ללא מע״מ
  const missingSales = periodOrders.filter(c => c.cost === null).reduce((a, c) => a + c.paidNoVat, 0)
  const saleKnown = known.reduce((a, c) => a + c.saleNoVat, 0)                 // מכירות המוצרים בהזמנות שבחישוב הרווח
  const shipPaidKnown = known.reduce((a, c) => a + c.shippingNoVat, 0)         // מה שהלקוחות שילמו על משלוח, באותן הזמנות
  const cogs = known.reduce((a, c) => a + c.cost, 0)                          // מחיר הקנייה ביום המכירה (אחרי הנחת ספק)
  const shipCosts = periodOrders.reduce((a, c) => a + c.shipCost, 0)          // עלות משלוח: כל ההזמנות שנשלחות (חברה, או ממוצע אם לא נבחרה)
  const shipKnown = known.reduce((a, c) => a + c.shipCost, 0)                 // אותה עלות, רק להזמנות שבחישוב הרווח
  const shipEstimated = periodOrders.filter(c => c.shipEstimated).length      // הזמנות שהמשלוח שלהן לפי ממוצע
  const fees = known.reduce((a, c) => a + c.fee, 0)                           // עמלת סליקה
  // רווח על ההזמנות = מכירות − מחיר קנייה + משלוח ששילם הלקוח − עלות המשלוח שלנו − עמלות סליקה
  const grossProfit = saleKnown - cogs + shipPaidKnown - shipKnown - fees
  // רווח סופי (finalProfit, למטה): פחות עלות הפחת והקד"מ בתקופה, ועוד הרווח מסיטונאות וממוצרים שנלקחו (תשלום פחות עלות)
  const ordersIncome = periodOrders.reduce((a, c) => a + c.paidNoVat, 0)      // כל מה ששולם בהזמנות (כולל משלוח), ללא מע״מ
  const ordersIncomeVat = periodOrders.reduce((a, c) => a + c.paid, 0)        // אותו סכום כולל מע״מ, לידיעה
  // הכנסות = הזמנות + מה ששולם על מוצרים שנלקחו מהמלאי במחיר עלות (ללא מע״מ). ברווח הסופי נספר רק ההפרש מהעלות (takenProfit)
  // ועוד מכירות לסיטונאות (ללא מע״מ)
  const periodIncome = ordersIncome + takenPaid + wholesaleSales
  // הוצאות = קליטת תעודות ספק (ללא מע״מ) בתקופה
  // פחות סחורה שהוחזרה לספקים בתקופה (לפי יום ההחזרה)
  const periodReturns = returnsInRange(writeoffs, from, to).reduce((a, w) => a + returnNet(w), 0)
  const receiptsNoVat = (data.receipts || []).filter(r => { const d = String(r.doc_date || r.created_at || '').slice(0, 10); return !to || d < to })
    .reduce((a, r) => a + receiptsTotalNoVat([r], from), 0)
  const periodExpenses = receiptsNoVat - periodReturns
  // הוצאות כלליות בתקופה (מסך ההוצאות), ללא מע״מ
  const periodGeneral = expensesInRange(data.expenses, from, to)
  const generalNoVat = periodGeneral.reduce((a, e) => a + expenseNoVat(e), 0)
  const generalVat = periodGeneral.reduce((a, e) => a + expenseVat(e), 0)
  const periodBalance = periodIncome - periodExpenses - generalNoVat
  // מע״מ לתשלום בתקופה: מע״מ עסקאות (על כל מה ששולם בהזמנות, כולל משלוח) פחות מע״מ תשומות (על קליטת התעודות)
  const periodExpensesVat = (data.receipts || []).filter(r => { const d = String(r.doc_date || r.created_at || '').slice(0, 10); return !to || d < to })
    .reduce((a, r) => a + receiptsTotalWithVat([r], from), 0) - periodReturns * (1 + VAT_RATE)
  const vatOnOrders = ordersIncomeVat - ordersIncome
  const vatOnWholesale = wholesaleSales * VAT_RATE
  const vatOnSales = vatOnOrders + vatOnWholesale
  const vatOnReceipts = periodExpensesVat - periodExpenses
  const vatOnExpenses = vatOnReceipts + generalVat
  const vatToPay = vatOnSales - vatOnExpenses
  const finalProfit = grossProfit - writeoffCost - giveCost - generalNoVat + takenProfit + wholesaleProfit
  const periodLabel = P.key === 'custom' ? 'מותאם אישית' : P.label
  // סחורה שבמלאי ולא נמכרה (נקלט − נמכר − פחת, לפי מק"ט) — לא תלוי בתקופה
  const inStock = (stock || []).filter(r => r.stock > 0)
  const stockCost = inStock.reduce((a, r) => a + r.costValue, 0)
  const stockSale = inStock.reduce((a, r) => a + r.saleValue, 0)
  const stockNoCost = inStock.filter(r => !r.cost).length

  const activeProducts = data.products.filter(p => p.status === 'פעיל').length

  const openTasksSorted = [...openTasks].sort((a, b) => (a.due_date || '9999') < (b.due_date || '9999') ? -1 : 1)

  return (
    <div>
      <div className="module-head"><h2>📊 דאשבורד</h2></div>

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
        {/* מבט על: כמה שילמנו, כמה נכנס, ומה עוד יש במלאי. הכול ללא מע״מ, לפי התקופה שנבחרה (המלאי תמיד כפי שהוא עכשיו) */}
        <div className="summary-row wide">
          <div className="summary-card"><span>שילמתי · הוצאות ללא מע״מ: תעודות וסחורה{periodReturns ? ' (אחרי החזרות לספקים)' : ''} + הוצאות כלליות</span><b className="neg">{ils(periodExpenses + generalNoVat)}</b></div>
          <div className="summary-card"><span>הכנסתי · כסף שנכנס למערכת ללא מע״מ: הזמנות + סיטונאות + נלקח בעלות</span><b className="pos">{ils(periodIncome)}</b></div>
          <div className="summary-card"><span>הוצאות פחות הכנסות · {periodExpenses + generalNoVat - periodIncome > 0 ? 'עוד לא חזר' : 'הכנסות מעל ההוצאות'}</span><b className={periodExpenses + generalNoVat - periodIncome > 0 ? 'neg' : 'pos'}>{ils(Math.abs(periodExpenses + generalNoVat - periodIncome))}</b></div>
          <div className="summary-card"><span>ויש עוד סחורה במלאי · {stock ? `${inStock.reduce((a, r) => a + Math.max(0, r.stock), 0)} יח׳` : '…'} לפי עלות קנייה ללא מע״מ{stockNoCost ? ` · ${stockNoCost} מוצרים בלי עלות` : ''}</span><b>{stock ? ils(stockCost / (1 + VAT_RATE)) : '…'}</b></div>
        </div>
        <div className="summary-row wide">
          <div className="summary-card"><span>סה״כ מכר ללא מע״מ: כל מה שהלקוחות שילמו ({periodOrders.length} הזמנות, כולל משלוח · כולל מע״מ {ils(ordersIncomeVat)}){takenPaid ? ` + מוצרים שנלקחו בעלות (${takenUnits} יח׳) ${ils(takenPaid)}` : ''}{wholesaleUnits ? ` + סיטונאות (${wholesaleUnits} יח׳) ${ils(wholesaleSales)}` : ''}</span><b className="pos">{ils(periodIncome)}</b></div>
          <div className="summary-card"><span>מכירות המוצרים ללא מע״מ (אחרי קופונים, בהזמנות שבחישוב הרווח)</span><b className="pos">{ils(saleKnown)}</b></div>
          <div className="summary-card"><span>מחיר הקנייה של המוצרים ללא מע״מ (ביום המכירה, אחרי הנחת ספק)</span><b className="neg">−{ils(cogs)}</b></div>
          <div className="summary-card"><span>הלקוחות שילמו על משלוח, ללא מע״מ</span><b className="pos">+{ils(shipPaidKnown)}</b></div>
          <div className="summary-card"><span>עלות המשלוחים שלנו ללא מע״מ (פרדי / הובלות / אנחנו{shipEstimated ? ` · ${shipEstimated} הזמנות לפי ממוצע ${ils(getShippingCost())} — לא נבחרה חברה` : ''}){shipCosts !== shipKnown ? ` · עוד ${ils(shipCosts - shipKnown)} בהזמנות שלא נכנסות לרווח (חסרה עלות מוצר)` : ''}</span><b className="neg">−{ils(shipKnown)}</b></div>
          <div className="summary-card"><span>עמלות סליקה ללא מע״מ (0.75%)</span><b className="neg">−{ils(fees)}</b></div>
          <div className="summary-card"><span>רווח על ההזמנות (מכירות − קנייה + משלוח ששולם − עלות משלוח − עמלות)</span><b className={grossProfit >= 0 ? 'pos' : 'neg'}>{ils(grossProfit)} <small>ללא מע״מ</small></b></div>
          {takenUnits > 0 && <div className="summary-card"><span>רווח ממוצרים שנלקחו בעלות · {takenUnits} יח׳ · שולם {ils(takenPaid)} פחות מחיר קנייה {ils(takenCost)}{takenNoCost ? ` · ${takenNoCost} בלי עלות לא נספרים ברווח` : ''}</span><b className={takenProfit >= 0 ? 'pos' : 'neg'}>{ils(takenProfit)} <small>ללא מע״מ</small></b></div>}
          <div className="summary-card"><span>רווח מסיטונאות · {wholesaleUnits} יח׳ · מכירות {ils(wholesaleSales)} פחות מחיר קנייה {ils(wholesaleCost)}{wholesaleNoCost ? ` · ${wholesaleNoCost} מכירות של מוצר בלי עלות לא נספרות ברווח` : ''}</span><b className={wholesaleProfit >= 0 ? 'pos' : 'neg'}>{ils(wholesaleProfit)} <small>ללא מע״מ</small></b></div>
          <div className="summary-card"><span>עלות מוצרים בפחת וקד״מ (ללא מע״מ) · פחת {writeoffUnits} יח׳ {ils(writeoffCost)} · קד״מ / ללא חיוב {giveUnits} יח׳ {ils(giveCost)}{giveMissing ? ` · ${giveMissing} בלי עלות` : ''}</span><b className="neg">−{ils(writeoffCost + giveCost)}</b></div>
          <div className="summary-card"><span>הוצאות כלליות ללא מע״מ ({periodGeneral.length} הוצאות: שיווק, תפעול, ציוד וכו׳)</span><b className="neg">−{ils(generalNoVat)}</b></div>
          <div className="summary-card"><span>רווח סופי (רווח על ההזמנות ועל הסיטונאות, פחות פחת וקד״מ והוצאות כלליות, ועוד ההפרש על מוצרים שנלקחו בעלות: שולם {ils(takenPaid)} פחות מחיר קנייה {ils(takenCost)}{takenNoCost ? ` · ${takenNoCost} בלי עלות לא נספרים ברווח` : ''})</span><b className={finalProfit >= 0 ? 'pos' : 'neg'}>{ils(finalProfit)} <small>ללא מע״מ</small></b></div>
        </div>
        {missingCost > 0 && (
          <div className="cmp-sub" style={{ margin: '-4px 0 10px' }}>
            ⚠️ {missingCost} הזמנות ({ils(missingSales)} ללא מע״מ) כוללות מוצר בלי עלות, ולכן לא נכללות ברווח (כן נכללות בסה״כ מכר). לחץ על המוצר כדי להזין לו עלות, או על ההזמנה:
            {missingList.map(m => (
              <div key={m.id} style={{ marginTop: 4 }}>
                <a href="#" onClick={e => { e.preventDefault(); nav.openRecord('orders', m.id) }}>הזמנה {m.num ? `#${m.num}` : 'ידנית'}</a> ({ils(m.paid)}):{' '}
                {m.products.map((l, i) => (
                  <span key={l.id}>{i > 0 && ', '}{l.product_id
                    ? <a href="#" onClick={e => { e.preventDefault(); nav.openRecord('products', l.product_id) }}>{l.products?.name || l.product_name}</a>
                    : <span>{l.product_name} <span className="neg">(לא מקושר למוצר ב-CRM: פתח את ההזמנה)</span></span>}</span>
                ))}
              </div>
            ))}
          </div>
        )}
        {/* הכנסות · הוצאות · רווח בתקופה: הכנסות = מכירות באתר + מה ששולם על מוצרים שנלקחו בעלות; הוצאות = קליטת תעודות */}
        <h3 className="dash-subhead">הכנסות · הוצאות · רווח</h3>
        <div className="summary-row">
          <div className="summary-card"><span>הכנסות ללא מע״מ: מכירות באתר {ils(ordersIncome)}{takenPaid ? ` + נלקח בעלות ${ils(takenPaid)}` : ' + נלקח בעלות ₪0'} + סיטונאות {ils(wholesaleSales)}</span><b className="pos">{ils(periodIncome)}</b></div>
          <div className="summary-card"><span>הוצאות ללא מע״מ: קליטת תעודות {ils(receiptsNoVat)}{periodReturns ? ` − החזרות לספקים ${ils(periodReturns)}` : ''} + הוצאות כלליות {ils(generalNoVat)}</span>{periodExpenses + generalNoVat < 0 ? <b className="pos">זיכוי {ils(-(periodExpenses + generalNoVat))}</b> : <b className="neg">−{ils(periodExpenses + generalNoVat)}</b>}</div>
          <div className="summary-card"><span>רווח ללא מע״מ: הכנסות פחות הוצאות</span><b className={periodBalance >= 0 ? 'pos' : 'neg'}>{ils(periodBalance)} <small>ללא מע״מ</small></b></div>
          <div className="summary-card"><span>מע״מ לתשלום: מע״מ על המכירות {ils(vatOnSales)} (הזמנות {ils(vatOnOrders)} · סיטונאות {ils(vatOnWholesale)}) פחות מע״מ על ההוצאות {ils(vatOnExpenses)} (תעודות{periodReturns ? ' אחרי החזרות' : ''} {ils(vatOnReceipts)} · הוצאות כלליות {ils(generalVat)})</span><b className={vatToPay > 0 ? 'neg' : 'pos'}>{vatToPay >= 0 ? ils(vatToPay) : `החזר ${ils(-vatToPay)}`}</b></div>
        </div>
        <div className="summary-row wide" style={{ marginBottom: 0 }}>
          <div className="summary-card"><span>סחורה במלאי שלא נמכרה — לפי עלות קנייה (כולל מע״מ){stockNoCost ? ` · ${stockNoCost} מוצרים בלי עלות` : ''}</span><b>{stock ? ils(stockCost) : '…'}</b></div>
          <div className="summary-card"><span>אותה סחורה לפי מחיר באתר</span><b>{stock ? ils(stockSale) : '…'}</b></div>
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

      <div className="kpi-grid">
        <div className="summary-card"><span>משימות פתוחות</span><b>{openTasks.length}</b></div>
        <div className="summary-card"><span>הזדמנויות פתוחות</span><b>{openOpps.length} · ₪{openOppsValue.toFixed(0)}</b></div>
        <div className="summary-card"><span>סה"כ הוצאות</span><b>₪{totalExpenses.toFixed(0)}</b></div>
        <div className="summary-card"><span>הוצאות ממתינות</span><b className="neg">₪{pendingExpenses.toFixed(0)}</b></div>
        <div className="summary-card"><span>מוצרים פעילים</span><b>{activeProducts}</b></div>
        <div className="summary-card"><span>ספקים</span><b>{data.suppliersCount}</b></div>
        <div className="summary-card"><span>אנשי צוות</span><b>{data.teamMembersCount}</b></div>
        <div className="summary-card"><span>רעיונות / טרנדים</span><b>{data.ideasCount} / {data.trendsCount}</b></div>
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

      <div className="dash-section">
        <h3>הוצאות</h3>
        <div className="summary-row" style={paidByEntries.length === 0 ? { marginBottom: 0 } : undefined}>
          <div className="summary-card"><span>סה"כ הוצאות</span><b>₪{totalExpenses.toFixed(0)}</b></div>
          <div className="summary-card"><span>שולם</span><b className="pos">₪{paidExpenses.toFixed(0)}</b></div>
          <div className="summary-card"><span>ממתין לתשלום</span><b className="neg">₪{pendingExpenses.toFixed(0)}</b></div>
        </div>
        {paidByEntries.length > 0 && (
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
        )}
      </div>
    </div>
  )
}
