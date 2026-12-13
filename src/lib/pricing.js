// נוסחת רווחיות. כל הרווחים במערכת ללא מע״מ:
//   מחיר מכירה ללא מע״מ − מחיר קנייה ללא מע״מ (אחרי הנחת ספק) − הוצאות נלוות − עמלת סליקה (ללא מע״מ)
//   (במוצר מעל 555 ₪: פחות עלות ההובלה הממוצעת, משלוח חינם ללקוח)
//   + מה שהלקוח שילם על משלוח ללא מע״מ − עלות המשלוח שלנו ללא מע״מ (לפי חברת השליחויות, או ממוצע אם לא נבחרה)
// הנוסחה למוצר חייבת להישאר זהה לעמודות המחושבות ב-DB (supabase/migrations/2026-11-29-profit-without-vat.sql) — כאן היא משמשת
// לתצוגה חיה בטופס העריכה לפני השמירה.

export const VAT_RATE = 0.18        // מע"מ
export const CLEARING_RATE = 0.0075 // עמלת סליקה: 0.75% מהמחיר שנסלק (המע״מ על העמלה מקוזז, ולכן לא נספר)

const r2 = n => Math.round(n * 100) / 100
// סכום כולל מע״מ → ללא מע״מ
export const noVat = n => r2((Number(n) || 0) / (1 + VAT_RATE))

// עלות משלוח ממוצעת להזמנה שנשלחת ולא נבחרה לה חברת שליחויות (₪ לפני מע״מ). app_settings, מפתח shipping_cost.
// נטענת פעם אחת אחרי ההתחברות (SettingsLoader)
let SHIPPING_COST = 45
export const setShippingCost = n => { if (n !== undefined && n !== null) SHIPPING_COST = Number(n) || 0 }
export const getShippingCost = () => SHIPPING_COST
// הזמנה מהאתר שנשלחת ללקוח (כל שיטת משלוח חוץ מאיסוף עצמי, כולל משלוח חינם) — עולה לי משלוח
export const orderShips = order => !!(order.wc_order_id || order.merged_into_wc_order_id) && !/איסוף/.test(order.shipping_method || '')

// חברות משלוח (orders.shipping_company) ועלות למשלוח לפני מע״מ מההגדרות (app_settings: ship_cost_<key>)
export const SHIPPING_COMPANIES = [
  { key: 'freddy', label: 'פרדי' },
  { key: 'hovalot', label: 'הובלות' },
  { key: 'us', label: 'אנחנו', free: true }, // אנחנו מוסרים בעצמנו: ללא עלות, לא יורד מהרווח
]
const COMPANY_COST = { freddy: 50, hovalot: 40, us: 0 } // ברירת מחדל לפני מע״מ
export const setCompanyCost = (key, n) => { if (n !== undefined && n !== null) COMPANY_COST[key] = Number(n) || 0 }
export const getCompanyCost = key => SHIPPING_COMPANIES.find(c => c.key === key)?.free ? 0 : (COMPANY_COST[key] ?? 0)
const companyKey = label => SHIPPING_COMPANIES.find(c => c.label === label)?.key
// עלות המשלוח שלנו להזמנה, לפני מע״מ:
//   נבחרה חברת שליחויות (פרדי / הובלות / אנחנו) → המחיר שלה בהגדרות
//   לא נבחרה, וההזמנה נשלחת → ממוצע (estimated: true), עד שבוחרים חברה
//   איסוף עצמי / הזמנה ידנית בלי חברה → 0
export function orderShipInfo(order) {
  const k = companyKey(order.shipping_company)
  if (k) return { cost: getCompanyCost(k), estimated: false }
  // כל המוצרים סומנו "לא לספק": לא נשלח כלום, ולכן אין ממוצע
  if (order.lines?.length && order.lines.every(l => l.not_supplied)) return { cost: 0, estimated: false }
  if (orderShips(order)) return { cost: SHIPPING_COST, estimated: true }
  return { cost: 0, estimated: false }
}
export const orderShipCost = order => orderShipInfo(order).cost

// מוצר שמחירו מעל הסף מקבל משלוח חינם באתר: עלות ההובלה הממוצעת יורדת מהרווח שלו (כמו ב-DB, free_ship_cost)
export const FREE_SHIP_OVER = 555
export const freeShipCost = price => Number(price) > FREE_SHIP_OVER ? SHIPPING_COST : 0

// noShip: בלי ניכוי הובלה (חלק של רכיב בתוך מארז: ההובלה יורדת פעם אחת, מהמארז כולו)
export function calcProduct({ cost, supplier_discount_percent, extra_expenses, price, noShip }) {
  const c = Number(cost) || 0
  const d = Number(supplier_discount_percent) || 0
  const extra = Number(extra_expenses) || 0
  const p = Number(price) || 0

  const priceNoVat = r2(p / (1 + VAT_RATE))
  const costAfterDiscount = r2(c * (1 - d / 100))            // מחיר קנייה ללא מע״מ
  const costWithVat = r2(c * (1 - d / 100) * (1 + VAT_RATE)) // לתצוגה בלבד
  const clearingFee = r2(p * CLEARING_RATE)                  // ללא מע״מ
  const shipCost = noShip ? 0 : freeShipCost(p)
  const profit = r2(p / (1 + VAT_RATE) - c * (1 - d / 100) - p * CLEARING_RATE - extra - shipCost)
  const margin = priceNoVat > 0 ? Math.round((profit / priceNoVat) * 1000) / 10 : 0

  return { priceNoVat, costAfterDiscount, costWithVat, clearingFee, extra, shipCost, profit, margin }
}

// עלות שורת פריט אחת ללא מע״מ (מחיר קנייה ללא מע״מ + הוצאות נלוות, כפול כמות), או null אם חסרה עלות.
// העלות ליחידה = מחיר הקנייה שנשמר בשורה ביום המכירה (cost_at_sale, נשמר כולל מע"מ אחרי הנחת ספק — מורידים ממנו מע״מ).
// אם לא נשמר (למוצר לא הייתה עלות אז) — העלות הנוכחית של המוצר (cost_with_vat).
// שורה שסומנה "לא לספק" (למשל מוצר שהוחלף) לא יוצאת מהמלאי, ולכן אין לה עלות.
export function lineCost(line) {
  if (line.not_supplied) return 0
  // שורה שנוספה ידנית בטקסט חופשי ("אחר"), בלי מוצר מקושר: אין לה עלות
  if (line.manual_line && !line.product_id) return 0
  const p = line.products
  const unit = unitCostAtSale(line)
  if (!p || !(unit > 0)) return null
  return r2((unit / (1 + VAT_RATE) + (Number(p.extra_expenses) || 0)) * (Number(line.quantity) || 0))
}
// מחיר קנייה ליחידה (כולל מע"מ) נכון ליום המכירה, או העלות הנוכחית אם לא נשמר
export function unitCostAtSale(line) {
  return Number(line.cost_at_sale) > 0 ? Number(line.cost_at_sale) : Number(line.products?.cost_with_vat) || 0
}

// רווחיות להזמנה שלמה (order.lines = כל שורות הפריט; בלי lines — שורה בודדת).
//   מכירה לפני הנחה  = מכירה בפועל + הנחת קופון (כולל מע״מ, כמו באתר)
//   מכירה בפועל      = סכום השורות כפי ששולם (כבר אחרי קופון), בלי משלוח (כולל מע״מ)
//   סכום ששולם       = מכירה בפועל + דמי המשלוח שהלקוח שילם (= סה"כ ההזמנה באתר, כולל מע״מ)
//   רווח (ללא מע״מ)  = מכירה ללא מע״מ − עלות ללא מע״מ (והוצאות נלוות) + משלוח ששילם הלקוח ללא מע״מ
//                      − עלות המשלוח שלנו ללא מע״מ (חברה, או ממוצע) − עמלת סליקה ללא מע״מ
// cost/profit = null אם לפחות מוצר אחד לא מקושר או שלא הוזנה לו עלות (כדי לא להציג רווח מטעה).
// שורה שהוחלפה במוצר אחר (מסומנת "לא לספק" ויש שורה עם replaces_line_id אליה): המכירה וההנחה עברו לשורה המחליפה
export function replacedLineIds(lines) {
  const ids = new Set((lines || []).map(l => l.replaces_line_id).filter(Boolean))
  return new Set((lines || []).filter(l => l.not_supplied && ids.has(l.id)).map(l => l.id))
}
// קד"מ / ללא חיוב: הזמנת קד"מ, או מוצר שנוסף להזמנה בלי חיוב (לא מוצר מחליף). לא חלק מהמכירות, העלות והרווח —
// העלות שלו נספרת בנפרד ("פחת וקד״מ"), ומוחזרת כאן ב-giveCost
export const isGiveawayLine = l => !!l.is_promo || (!!l.manual_line && !l.replaces_line_id && !(Number(l.total_amount) > 0))

// מזהי שורות הקד"מ / מתנה בהזמנה (lines = כל שורות ההזמנה).
// אם יש מוצר ששולם עליו, סומן "לא לספק" ולא הוחלף — מוצרים שנוספו בלי חיוב באים במקומו, ולכן הם לא מתנה: העלות שלהם יורדת מרווח ההזמנה
export function giveawayLineIds(lines) {
  const replaced = replacedLineIds(lines)
  const unsupplied = (lines || []).some(l => l.not_supplied && !l.is_promo && !replaced.has(l.id) && Number(l.total_amount) > 0)
  return new Set((lines || []).filter(l => l.is_promo || (!unsupplied && isGiveawayLine(l))).map(l => l.id))
}

// opts.giveIds = מזהי שורות הקד"מ של ההזמנה המלאה (כשמחשבים שורה בודדת מתוך הזמנה)
// replaced = מזהי שורות שהוחלפו (כשמחשבים שורה בודדת מתוך הזמנה). ברירת מחדל: מחושב מהשורות עצמן
// opts.raw = בלי להוציא קד"מ (לתצוגת הנתונים המקוריים של שורה)
export function calcOrder(order, replaced, opts = {}) {
  const all = order.lines || [order]
  // (בודק שזה Set: calcOrder נקרא גם דרך .map, שמעביר אינדקס כפרמטר שני)
  const skip = replaced instanceof Set ? replaced : replacedLineIds(all)
  const giveaways = opts.giveIds || giveawayLineIds(all)
  const give = opts.raw ? [] : all.filter(l => giveaways.has(l.id) && !l.not_supplied)
  const giveIds = new Set(give.map(l => l.id))
  const sold = all.filter(l => !skip.has(l.id) && !giveIds.has(l.id))
  const lines = all.filter(l => !giveIds.has(l.id))
  const giveCost = r2(give.reduce((a, l) => a + (lineCost(l) || 0), 0))
  const promoOnly = give.length > 0 && lines.every(l => l.not_supplied)
  const sale = r2(sold.reduce((a, l) => a + (Number(l.total_amount) || 0), 0))
  // שולם על מוצרים שלא סופקו ולא הוחלפו: נשאר במכירה וברווח, והעלות שלהם 0
  const unsuppliedPaid = r2(sold.filter(l => l.not_supplied).reduce((a, l) => a + (Number(l.total_amount) || 0), 0))
  const discount = r2(sold.reduce((a, l) => a + (Number(l.discount_amount) || 0), 0))
  const shipping = r2(Number(order.shipping_total) || 0)
  const paid = r2(sale + shipping)
  const saleNoVat = noVat(sale)
  const shippingNoVat = noVat(shipping)
  const fee = r2(paid * CLEARING_RATE) // ללא מע״מ
  const ship = orderShipInfo(order)
  const shipCost = ship.cost
  const shipEstimated = ship.estimated && shipCost > 0
  const costs = lines.map(lineCost)
  const missing = lines.filter((_, i) => costs[i] === null).map(l => l.products?.name || l.product_name || '?')
  const cost = missing.length ? null : r2(costs.reduce((a, c) => a + c, 0))
  return {
    sale, discount, before: r2(sale + discount), shipping, paid, saleNoVat, shippingNoVat, paidNoVat: r2(saleNoVat + shippingNoVat),
    fee, shipCost, shipEstimated, cost, missing, giveCost, promoOnly, unsuppliedPaid,
    // cost / giveCost ללא מע״מ. רווח המוצרים בלבד (בלי משלוח ועמלה): saleNoVat − cost
    profit: cost === null ? null : r2(saleNoVat + shippingNoVat - cost - fee - shipCost),
  }
}

// נמכר לסיטונאות (stock_writeoffs): מחיר ועלות ליחידה ללא מע״מ. אין עמלת סליקה ומשלוח.
// בלי עלות ברגע המכירה → העלות הנוכחית של המוצר; אין גם כזו → cost / profit = null (לא נספר ברווח)
export const WHOLESALE = 'נמכר לסיטונאות'
// היום שבו המכירה נספרת: תאריך "נמכר ושולם" שהוזן (או יום הרישום, אם אין)
export const wholesaleDay = w => w.sold_date || new Date(w.created_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' })
export function calcWholesale(w) {
  const n = Number(w.quantity) || 0
  const unitCost = Number(w.unit_cost) > 0 ? Number(w.unit_cost) : noVat(w.products?.cost_with_vat)
  const sale = r2(n * (Number(w.unit_price) || 0))
  const cost = unitCost > 0 ? r2(n * unitCost) : null
  return { unitCost, sale, cost, profit: cost === null ? null : r2(sale - cost) }
}

// הוחזר לספק (stock_writeoffs): unit_price = הזיכוי ליחידה ללא מע״מ, sold_date = יום ההחזרה. מוריד מההוצאות ומהיתרה לספק
export const SUPPLIER_RETURN = 'הוחזר לספק'
export const returnNet = w => r2((Number(w.quantity) || 0) * (Number(w.unit_price) || 0))
export const returnGross = w => r2(returnNet(w) * (1 + VAT_RATE))
export const returnsInRange = (rows, from = '', to = '') => (rows || []).filter(w => w.kind === SUPPLIER_RETURN && (!from || w.sold_date >= from) && (!to || w.sold_date < to))

// הוצאה כללית (טבלת expenses): amount כולל מע״מ. includes_vat=false → אין מע״מ לקיזוז, כל הסכום הוא ההוצאה
export const expenseVat = e => e.includes_vat === false ? 0 : r2((Number(e.amount) || 0) - (Number(e.amount) || 0) / (1 + VAT_RATE))
export const expenseNoVat = e => r2((Number(e.amount) || 0) - expenseVat(e))
// הוצאות כלליות מתאריך (כולל) עד תאריך (לא כולל), לפי expense_date (או created_at)
export const expensesInRange = (expenses, from = '', to = '') => (expenses || []).filter(e => {
  const d = String(e.expense_date || e.created_at || '').slice(0, 10)
  return (!from || d >= from) && (!to || d < to)
})

// אותו סכום ללא מע״מ
export const receiptsTotalNoVat = (receipts, from = '') => noVat(receiptsTotalWithVat(receipts, from))

// הוצאות לפי קליטת תעודות ספק: כמות × עלות ליחידה אחרי הנחת ספק, כולל מע"מ (כמו בסה"כ שבמסך התעודות).
// receipts = stock_receipts עם stock_receipt_items(quantity, unit_cost, discount_percent); from = 'YYYY-MM-DD' (כולל)
export function receiptsTotalWithVat(receipts, from = '') {
  let sum = 0
  for (const r of receipts || []) {
    if (from && String(r.doc_date || r.created_at || '').slice(0, 10) < from) continue
    for (const i of r.stock_receipt_items || []) {
      sum += (Number(i.quantity) || 0) * (Number(i.unit_cost) || 0) * (1 - (Number(i.discount_percent) || 0) / 100)
    }
  }
  return r2(sum * (1 + VAT_RATE))
}
