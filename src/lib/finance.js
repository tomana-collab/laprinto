import { isCountedOrder, FINANCE_START } from './format'
import { calcOrder, receiptsTotalNoVat, receiptsTotalWithVat, expenseNoVat, expenseVat, expensesInRange, giveawayLineIds, WHOLESALE, calcWholesale, wholesaleDay, returnsInRange, returnNet, unitCostAtSale, noVat, VAT_RATE } from './pricing'
import { groupOrders } from './orders'

// סיכום כספי לתקופה [from, to), משותף לדשבורד ולסיכומים החודשיים: הכול ללא מע״מ אלא אם כתוב אחרת.
// data = { orders, receipts, expenses, writeoffs } כפי שהדשבורד טוען אותם. to ריק = בלי גבול עליון.
export const FINANCING = 'מימון' // קטגוריית הוצאה (expenses.category) שמוצגת בשורה נפרדת בדשבורד
const day = v => String(v || '').slice(0, 10)
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0)
const r2 = n => Math.round(n * 100) / 100

// adSpend (רק בדשבורד) = [{ date, platform, spend }] מ-ad_spend_daily, אחרי תוספת מע״מ אם הוגדרה
export function periodFinance({ orders, receipts, expenses, writeoffs, adSpend = [] }, rawFrom, to = '') {
  const from = [rawFrom, FINANCE_START].sort().pop()
  const sales = orders.filter(isCountedOrder)
  const periodSales = sales.filter(o => { const d = day(o.order_date); return d >= from && (!to || d < to) })
  const giveIds = new Set(groupOrders(periodSales).flatMap(g => [...giveawayLineIds(g.lines)]))
  const giveLines = periodSales.filter(l => giveIds.has(l.id) && !l.not_supplied)
  const lineCostOf = l => unitCostAtSale(l) > 0 ? (unitCostAtSale(l) / (1 + VAT_RATE) + (Number(l.products?.extra_expenses) || 0)) * (Number(l.quantity) || 0) : null
  const inRange = d => d >= from && (!to || d < to)

  const periodAll = writeoffs.filter(w => inRange(day(w.created_at)))
  const promo = periodAll.filter(w => w.kind === 'קד״מ')
  const giveCost = sum(giveLines, l => lineCostOf(l) || 0) + sum(promo, w => Number(w.quantity) * Number(w.unit_cost))
  const giveUnits = sum(giveLines, l => Number(l.quantity) || 0) + sum(promo, w => Number(w.quantity))
  const waste = periodAll.filter(w => (w.kind || 'פחת') === 'פחת')
  const writeoffCost = sum(waste, w => Number(w.quantity) * Number(w.unit_cost)) / (1 + VAT_RATE)
  const writeoffUnits = sum(waste, w => Number(w.quantity))
  const takenRows = periodAll.filter(w => w.kind === 'נלקח בעלות')
  const taken = takenRows.map(w => calcWholesale({ ...w, unit_price: w.unit_price ?? w.unit_cost }))
  const takenPaid = sum(takenRows, w => Number(w.quantity) * (w.unit_price != null ? Number(w.unit_price) : Number(w.unit_cost)))
  const takenProfit = sum(taken, w => w.profit || 0), takenCost = sum(taken, w => w.cost || 0), takenUnits = sum(takenRows, w => Number(w.quantity))
  const whRows = writeoffs.filter(w => w.kind === WHOLESALE && inRange(wholesaleDay(w)))
  const wh = whRows.map(calcWholesale)
  const wholesaleSales = sum(wh, w => w.sale), wholesaleCost = sum(wh, w => w.cost || 0), wholesaleProfit = sum(wh, w => w.profit || 0), wholesaleUnits = sum(whRows, w => Number(w.quantity))

  const groups = groupOrders(periodSales.filter(l => !giveIds.has(l.id)))
  const calcs = groups.map(calcOrder)
  const known = calcs.filter(c => c.cost !== null)
  const ordersIncome = sum(calcs, c => c.paidNoVat), ordersIncomeVat = sum(calcs, c => c.paid)
  const saleKnown = sum(known, c => c.saleNoVat), shipPaidKnown = sum(known, c => c.shippingNoVat)
  const cogs = sum(known, c => c.cost), shipKnown = sum(known, c => c.shipCost), fees = sum(known, c => c.fee)
  const grossProfit = saleKnown - cogs + shipPaidKnown - shipKnown - fees

  // קופונים: הנחה כולל מע״מ (כפי שבאתר), לפי הזמנה. הזמנה עם כמה קופונים נרשמת תחת כל השמות יחד
  const couponOrders = groups.map((g, i) => ({ code: String(g.coupons || '').trim(), discount: calcs[i].discount, before: calcs[i].before })).filter(x => x.discount > 0.005)
  const byCoupon = new Map()
  for (const x of couponOrders) { const k = x.code || 'בלי שם'; const c = byCoupon.get(k) || { code: k, orders: 0, discount: 0 }; c.orders++; c.discount += x.discount; byCoupon.set(k, c) }
  const couponDiscount = sum(couponOrders, x => x.discount), couponBefore = sum(calcs, c => c.before)

  const periodIncome = ordersIncome + takenPaid + wholesaleSales
  const receiptsIn = receipts.filter(r => !to || day(r.doc_date || r.created_at) < to)
  const receiptsNoVat = sum(receiptsIn, r => receiptsTotalNoVat([r], from))
  const receiptsVat = sum(receiptsIn, r => receiptsTotalWithVat([r], from))
  const returned = sum(returnsInRange(writeoffs, from, to), returnNet)
  const general = expensesInRange(expenses, from, to)
  const generalNoVat = sum(general, expenseNoVat), generalVat = sum(general, expenseVat)
  const paid = receiptsNoVat - returned + generalNoVat // כמה שילמנו: תעודות פחות החזרות, ועוד הוצאות כלליות
  const vatOnSales = (ordersIncomeVat - ordersIncome) + wholesaleSales * VAT_RATE
  const vatOnExpenses = (receiptsVat - returned * (1 + VAT_RATE) - receiptsNoVat + returned) + generalVat
  // טבלת הרווח בדשבורד, כולל מע״מ: מכירות − קניות מספקים = גולמי (לידיעה); חלקי 1.18 = ללא מע״מ.
  // הסליקה על כל ההזמנות (גם כשחסרה עלות מוצר). העמלה נשמרת ללא מע״מ, ולכן מוסיפים לה מע״מ
  const periodIncomeVat = ordersIncomeVat + (takenPaid + wholesaleSales) * (1 + VAT_RATE)
  const purchasesVat = receiptsVat - returned * (1 + VAT_RATE)
  // מימון = הוצאות פרסום: גוגל ומטא (אוטומטי), ועוד הוצאות שנרשמו ידנית בקטגוריה "מימון"
  const financingManual = sum(general.filter(e => e.category === FINANCING), e => Number(e.amount) || 0)
  const adsIn = adSpend.filter(a => inRange(day(a.date)))
  const adsGoogle = sum(adsIn.filter(a => a.platform === 'google'), a => Number(a.spend) || 0)
  const adsMeta = sum(adsIn.filter(a => a.platform === 'meta'), a => Number(a.spend) || 0)
  const financingVat = financingManual + adsGoogle + adsMeta
  const otherVat = sum(general, e => Number(e.amount) || 0) - financingManual
  const clearingVat = sum(calcs, c => c.fee) * (1 + VAT_RATE)
  const grossVat = periodIncomeVat - purchasesVat
  // רווח מכירות, כולל מע״מ: מה שנמכר מול מה שאותם מוצרים עלו בקנייה. בלי משלוח ועמלות. מוצר בלי עלות לא נספר בשום צד
  const soldCostVat = (cogs + wholesaleCost + takenCost) * (1 + VAT_RATE)
  const soldVat = (saleKnown + wholesaleCost + wholesaleProfit + takenCost + takenProfit) * (1 + VAT_RATE)
  // הרווח הסופי בדשבורד: לפי רווח המכירות (לא לפי הקניות מספקים), פחות הוצאות אחרות, מימון וסליקה
  const salesProfitVat = soldVat - soldCostVat
  const profitVat = salesProfitVat - otherVat - financingVat - clearingVat
  return {
    soldVat, soldCostVat, salesProfitVat,
    purchasesVat, financingVat, financingManual, adsGoogle, adsMeta, otherVat, clearingVat, grossVat, profitVat, profitNoVat: profitVat / (1 + VAT_RATE),
    orders: groups.length, units: sum(groups, g => Number(g.quantity) || 0), unknownCount: calcs.length - known.length, estimatedShip: calcs.filter(c => c.shipEstimated).length, discount: sum(calcs, c => c.discount), ordersIncome, ordersIncomeVat, saleKnown, shipPaidKnown, cogs, shipKnown, fees, grossProfit,
    wholesaleUnits, wholesaleSales, wholesaleCost, wholesaleProfit, takenUnits, takenPaid, takenCost, takenProfit,
    writeoffUnits, writeoffCost, giveUnits, giveCost, returned, periodIncome, periodIncomeVat,
    receiptsNoVat, generalNoVat, paid, balance: periodIncome - paid, vatOnSales, vatOnExpenses, vatToPay: vatOnSales - vatOnExpenses,
    finalProfit: grossProfit - writeoffCost - giveCost - generalNoVat + takenProfit + wholesaleProfit,
    couponOrders: couponOrders.length, couponDiscount, couponDiscountNoVat: noVat(couponDiscount), couponShare: couponBefore > 0 ? couponDiscount / couponBefore : 0,
    coupons: [...byCoupon.values()],
  }
}

// חודשים מתחילת המעקב עד החודש הנוכחי, מהחדש לישן: [{ key: 'YYYY-MM', from, to }]
export function monthList(now = new Date()) {
  const out = []
  const pad = n => String(n).padStart(2, '0')
  let y = now.getFullYear(), m = now.getMonth() + 1
  while (`${y}-${pad(m)}` >= FINANCE_START.slice(0, 7)) {
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1
    out.push({ key: `${y}-${pad(m)}`, from: `${y}-${pad(m)}-01`, to: `${ny}-${pad(nm)}-01` })
    m--; if (m === 0) { m = 12; y-- }
  }
  return out
}
export { r2 }
