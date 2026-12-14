// הדמיית החלפה: מה הוזמן (הזמנה) מול מה שנשלח במקום. לא שומר כלום.
// אותו חישוב רווח כמו בהזמנות (calcOrder): משלוח ועמלת סליקה כלולים, הכל ללא מע״מ
import { calcOrder, giveawayLineIds } from './pricing.js'

// rows = [{ key, product, qty, line }] · product.orig: המוצר המקורי מההזמנה (נשאר עם העלות מיום המכירה)
// extra = תוספת (או זיכוי, במינוס) מהלקוח, כולל מע״מ
export function simulate(order, rows, extra = 0) {
  const now = calcOrder(order)
  const gifts = giveawayLineIds(order.lines || [order])
  const lines = rows.filter(r => r.product && Number(r.qty) > 0).flatMap(({ key, product, qty, line }) => {
    if (product.orig && line) return gifts.has(line.id) ? [] : [{ ...line, id: key, quantity: Number(qty), total_amount: 0, discount_amount: 0, manual_line: !!line.manual_line && !line.product_id, replaces_line_id: null, not_supplied: false }]
    return [{ id: key, product_id: product.id, quantity: Number(qty), total_amount: 0, cost_at_sale: null, products: { name: product.name, cost_with_vat: product.costWithVat, extra_expenses: product.extra } }]
  })
  // הכסף של ההזמנה נשאר כמו שהוא (ועוד התוספת), בשורה אחת בלי עלות; שורות המוצרים נושאות רק עלות
  const money = { id: 'money', manual_line: true, product_id: null, quantity: 1, total_amount: Math.round((now.sale + (Number(extra) || 0)) * 100) / 100, discount_amount: now.discount }
  return calcOrder({ ...order, lines: [money, ...lines] })
}
