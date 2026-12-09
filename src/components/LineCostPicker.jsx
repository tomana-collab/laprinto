import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { formatDateDots } from '../lib/format'
import { VAT_RATE } from '../lib/pricing'

// בחירת תעודת קליטה לשורת הזמנה: כשלמוצר יש כמה מחירי קנייה שונים בתעודות שונות, אפשר לשייך לשורה את המחיר של תעודה מסוימת.
// המחיר (אחרי הנחת ספק, כולל מע״מ) נשמר כעלות השורה (cost_at_sale), ומשפיע על הרווח של ההזמנה בלבד
const r2 = n => Math.round(n * 100) / 100
const money = n => `₪${r2(n)}`

export default function LineCostPicker({ line, onChanged }) {
  const [opts, setOpts] = useState(null) // תעודות עם מחיר שונה
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function load() {
    const { data } = await supabase.from('stock_receipt_items')
      .select('unit_cost, discount_percent, receipt_id, stock_receipts(id, doc_number, doc_date, created_at, suppliers(name))')
      .eq('product_id', line.product_id)
    const all = (data || []).filter(i => i.stock_receipts && Number(i.unit_cost) > 0).map(i => ({
      id: i.stock_receipts.id, doc: i.stock_receipts.doc_number || 'בלי מספר', date: String(i.stock_receipts.doc_date || i.stock_receipts.created_at || '').slice(0, 10),
      supplier: i.stock_receipts.suppliers?.name || '', price: r2(Number(i.unit_cost) * (1 - (Number(i.discount_percent) || 0) / 100) * (1 + VAT_RATE)),
    })).sort((a, b) => b.date.localeCompare(a.date))
    setOpts(all)
  }
  useEffect(() => { if (line.product_id) load() }, [line.product_id])

  if (!line.product_id || !opts) return null
  const distinct = new Set(opts.map(o => o.price))
  const chosen = line.cost_receipt_id ? opts.find(o => o.id === line.cost_receipt_id) : null
  // אין מה לבחור כשיש מחיר אחד בלבד (וגם לא נבחרה תעודה)
  if (distinct.size < 2 && !chosen) return null

  async function pick(id) {
    setBusy(true)
    const o = opts.find(x => x.id === id)
    let patch
    if (o) patch = { cost_at_sale: o.price, cost_receipt_id: o.id }
    else {
      const { data } = await supabase.from('products').select('cost_with_vat').eq('id', line.product_id).maybeSingle()
      patch = { cost_at_sale: Number(data?.cost_with_vat) > 0 ? Number(data.cost_with_vat) : null, cost_receipt_id: null }
    }
    const { error } = await supabase.from('orders').update(patch).eq('id', line.id)
    setBusy(false)
    if (error) { window.alert('העדכון נכשל: ' + error.message); return }
    setOpen(false); onChanged?.()
  }

  return (
    <div className="cost-pick" onClick={e => e.stopPropagation()}>
      {chosen && <div className="cmp-sub" title="העלות של השורה נלקחה מהתעודה הזו">מתעודה {chosen.doc}</div>}
      <button type="button" className="link-btn" title="יש למוצר כמה מחירי קנייה בתעודות שונות. בחר איזה מהם שייך להזמנה הזו" onClick={() => setOpen(o => !o)}>🧾 {chosen ? 'שינוי תעודה' : 'שיוך לתעודה'}</button>
      {open && (
        <select autoFocus disabled={busy} value={line.cost_receipt_id || ''} onChange={e => pick(e.target.value)} onBlur={() => setOpen(false)}>
          <option value="">ברירת מחדל: עלות המוצר הנוכחית</option>
          {opts.map(o => <option key={o.id} value={o.id}>{`תעודה ${o.doc} · ${formatDateDots(o.date)}${o.supplier ? ` · ${o.supplier}` : ''} · ${money(o.price)} כולל מע״מ`}</option>)}
        </select>
      )}
    </div>
  )
}
