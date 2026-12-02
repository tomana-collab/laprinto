import { VAT_RATE } from './pricing'
// תעודות ספק: סכומים ותשלומים. משותף לקליטת תעודות ולעמוד הספקים בהנה״ח

// היום לפי השעון המקומי (YYYY-MM-DD)
export const today = () => new Date().toLocaleDateString('sv-SE')
export const money = n => '₪' + (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 })
export const withVat = n => n * (1 + VAT_RATE)
const r2 = n => Math.round(n * 100) / 100

export const PAY = ['לא שולם', 'שולם חלקית', 'שולם']
export const PAYERS = ['רועי שילם', 'אמיר שילם', 'לפרינטו שילמה'] // מי שילם לספק
export const METHODS = ['העברה בנקאית', 'אשראי', 'צ׳ק', 'מזומן', 'ביט'] // איך שולם
export const payClass = st => st === 'שולם' ? 'pay-paid' : st === 'שולם חלקית' ? 'pay-partial' : st === 'לא שולם' ? 'pay-unpaid' : 'pay-none'

// עלות ליחידה לפני מע״מ, אחרי הנחת ספק
export const netCost = i => (Number(i.unit_cost) || 0) * (1 - (Number(i.discount_percent) || 0) / 100)
// סה״כ תעודה לפני מע״מ / כולל מע״מ (כמו בחשבונית)
export const receiptNet = r => (r.stock_receipt_items || []).reduce((a, i) => a + (Number(i.quantity) || 0) * netCost(i), 0)
export const receiptGross = r => r2(withVat(receiptNet(r)))
// כמה שולם וכמה נשאר פתוח (כולל מע״מ). תעודה שלא סומן לה תשלום: לא ידוע, ולכן 0 בשניהם
// "שולם" בלי paid_amount = סומן ידנית, כל הסכום. עם paid_amount = שולם דרך דף הספקים (supplier_payments), הסכום בפועל
export const isPaidAny = r => r.payment_status === 'שולם' || r.payment_status === 'שולם חלקית'
export const paidOf = r => r.payment_status === 'שולם' ? (r.paid_amount == null ? receiptGross(r) : Number(r.paid_amount))
  : r.payment_status === 'שולם חלקית' ? Number(r.paid_amount) || 0 : 0
export const owed = r => r.payment_status ? r2(receiptGross(r) - paidOf(r)) : 0

// מה לשמור כשמשנים את מצב התשלום: תעודה שלא שולמה לא נשארת עם תאריך, אמצעי או משלם
export function paymentPatch(r, status) {
  if (status === 'שולם') return { payment_status: status, paid_amount: null, paid_at: r.paid_at || today() }
  if (status === 'שולם חלקית') return { payment_status: status, paid_at: r.paid_at || today() }
  return { payment_status: status || null, paid_amount: null, paid_at: null, paid_by: null, payment_method: null, payment_ref: null }
}
// סימון / ביטול "נבדק מול כרטסת"
export const ledgerPatch = (checked, email) => checked
  ? { ledger_checked_at: new Date().toISOString(), ledger_checked_by: email || '' }
  : { ledger_checked_at: null, ledger_checked_by: null }
