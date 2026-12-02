import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { groupOrders } from '../lib/orders'
import { giveawayLineIds, lineCost } from '../lib/pricing'
import StockOut, { PROMO } from './StockOut'

// קד״מ: כל מה שניתן בלי חיוב, במקום אחד — מה שנרשם ישר מהמלאי (stock_writeoffs), הזמנות קד״מ, ומוצרים שנוספו להזמנת לקוח בלי חיוב.
// הכול יורד מהמלאי, והעלות (ללא מע״מ) נספרת ב"פחת וקד״מ" שבדשבורד
const ils = n => `₪${(Math.round(n * 100) / 100).toLocaleString('he-IL')}`

export async function loadPromos() {
  const [w, o] = await Promise.all([
    supabase.from('stock_writeoffs').select('*, products(name, sku)').eq('kind', PROMO),
    supabase.from('orders').select('*, products(name, sku, cost_with_vat, extra_expenses)'),
  ])
  if (w.error) throw w.error
  if (o.error) throw o.error
  const live = o.data.filter(r => !r.wc_status || ['processing', 'completed'].includes(r.wc_status))
  const fromOrders = groupOrders(live).flatMap(g => {
    const ids = giveawayLineIds(g.lines)
    return g.lines.filter(l => ids.has(l.id) && !l.not_supplied).map(l => ({
      id: l.id, order: l.id, date: g.order_date || l.created_at, name: l.products?.name || l.product_name, sku: l.sku || l.products?.sku, product_id: l.product_id, qty: Number(l.quantity) || 0,
      who: g.customer_name, note: l.is_promo ? l.notes : '', cost: lineCost(l) || 0, source: l.is_promo ? 'הזמנת קד״מ' : `נוסף להזמנה ${g.order_number ? `#${g.order_number}` : 'ידנית'}`,
    }))
  })
  const direct = w.data.map(r => ({
    raw: r, id: r.id, order: null, date: r.created_at, name: r.products?.name, sku: r.products?.sku, product_id: r.product_id, qty: Number(r.quantity), who: r.sold_to, note: r.reason,
    cost: Number(r.quantity) * Number(r.unit_cost), source: 'ישר מהמלאי',
  }))
  return [...direct, ...fromOrders].sort((a, b) => String(b.date).localeCompare(String(a.date)))
}

export default function Promos({ onCount, onChanged }) {
  const { openRecord } = useNav()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [editRec, setEditRec] = useState(null) // קד״מ שנרשם ישר מהמלאי ונפתח לעריכה בלחיצה על השורה
  async function load() {
    try { setRows(await loadPromos()); setError('') } catch (e) { setError(e.message); setRows(r => r || []) }
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['orders', 'stock_writeoffs'])
  const units = (rows || []).reduce((a, r) => a + r.qty, 0)
  useEffect(() => { if (rows) onCount?.(units) }, [rows])
  async function remove(r) {
    if (!window.confirm(`למחוק את הקד״מ של "${r.name}"? ${r.qty} יח׳ יחזרו למלאי.`)) return
    const { error: e } = await supabase.from('stock_writeoffs').delete().eq('id', r.id)
    if (e) { setError(e.message); return }
    load(); onChanged?.()
  }
  if (rows === null) return <div className="loading">טוען...</div>
  const total = rows.reduce((a, r) => a + r.cost, 0)
  return (
    <>
      {error && <div className="err-inline">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="cmp-sub">כל מה שניתן בלי חיוב: מתנות שנרשמו ישר מהמלאי, הזמנות קד״מ ומוצרים שנוספו להזמנות של לקוחות. {units} יח׳ · עלות ללא מע״מ: <b className={total ? 'neg' : ''}>{ils(total)}</b></div>
        <button className="btn-add" onClick={() => setOpen(true)}>➕ הוספת קד״מ</button>
      </div>
      <div className="table-wrap"><table className="data-table">
        <thead><tr><th>תאריך</th><th>מוצר</th><th>כמות</th><th>למי</th><th>הערה</th><th>עלות (ללא מע״מ)</th><th>מקור</th><th></th></tr></thead>
        <tbody>
          {rows.length > 0 && <tr className="totals-row"><td colSpan={2}>סה״כ ({rows.length})</td><td>{units}</td><td></td><td></td><td className={total ? 'neg' : ''}>{total ? `−${ils(total)}` : '—'}</td><td colSpan={2}></td></tr>}
          {rows.length === 0 && <tr><td className="empty-col" colSpan={8}>אין קד״מ</td></tr>}
          {rows.map(r => (
            <tr key={r.id} style={{ cursor: r.raw ? 'pointer' : 'default' }} title={r.raw ? 'לחיצה פותחת לעריכה' : undefined} onClick={e => { if (r.raw && !e.target.closest('a, button, input, select, form')) setEditRec(r.raw) }}>
              <td>{formatDateDots(r.date)}</td>
              <td>{r.product_id ? <a href="#" onClick={e => { e.preventDefault(); openRecord('products', r.product_id) }}>{r.name || '—'}</a> : r.name || '—'}{r.sku && <div className="cmp-sub">{r.sku}</div>}</td>
              <td>{r.qty}</td>
              <td><b>{r.who || '—'}</b></td>
              <td>{r.note || '—'}</td>
              <td className={r.cost ? 'neg' : ''}>{r.cost ? `−${ils(r.cost)}` : <span title="לא הוזנה עלות למוצר">—</span>}</td>
              <td>{r.order ? <a href="#" title="פתיחת ההזמנה" onClick={e => { e.preventDefault(); openRecord('orders', r.order) }}>{r.source}</a> : r.source}</td>
              <td>{!r.order && <button type="button" className="cmp-tool" title="מחיקה: היחידות חוזרות למלאי" onClick={() => remove(r)}>🗑</button>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {open && <StockOut kind={PROMO} onClose={() => setOpen(false)} onSaved={() => { load(); onChanged?.() }} />}
      {editRec && <StockOut record={editRec} onClose={() => setEditRec(null)} onSaved={() => { load(); onChanged?.() }} />}
    </>
  )
}
