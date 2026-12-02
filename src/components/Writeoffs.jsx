import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { useSort, sortRows, SortTh } from '../lib/sort'
import StockOut, { TAKEN, TAKERS } from './StockOut'

// פחת: מוצר שנשבר / נפל / נפגם / אבד. כל רישום יורד מהמלאי (בכל המסכים, דרך product_stock ו"במלאי"),
// ושווי ההפסד נשמר לפי עלות המוצר כולל מע"מ ברגע הרישום. מחיקת רישום מחזירה את היחידות למלאי.
const ils = n => `₪${(Math.round(n * 100) / 100).toLocaleString('he-IL')}`

// kind: 'פחת' (הפסד לפי עלות) או 'נלקח בעלות' (לקחנו מהמלאי ושילמנו מחיר עלות: יורד מהמלאי, נספר בהכנסות, וברווח רק ההפרש מהעלות)
export default function Writeoffs({ onCount, onChanged, kind = 'פחת' }) {
  const taken = kind === TAKEN
  const { openRecord } = useNav()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [editRec, setEditRec] = useState(null) // רישום שנפתח לעריכה בלחיצה על השורה
  const [sort, onSort] = useSort({ key: 'date', dir: 'desc' })

  async function load() {
    const w = await supabase.from('stock_writeoffs').select('*, products(name, sku)').eq('kind', kind).order('created_at', { ascending: false })
    if (w.error) { setError(w.error.message); setRows(r => r || []); return }
    setRows(w.data)
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['stock_writeoffs'])
  useEffect(() => { if (rows) onCount?.(rows.reduce((a, r) => a + Number(r.quantity), 0)) }, [rows])

  async function remove(r) {
    if (!window.confirm(`למחוק את הרישום של "${r.products?.name}"? ${r.quantity} יח׳ יחזרו למלאי.`)) return
    const { error: e } = await supabase.from('stock_writeoffs').delete().eq('id', r.id)
    if (e) { setError(e.message); return }
    load(); onChanged?.()
  }

  if (rows === null) return <div className="loading">טוען...</div>
  const paidOf = r => Number(r.quantity) * (r.unit_price != null ? Number(r.unit_price) : Number(r.unit_cost))
  const valueOf = r => taken ? paidOf(r) : Number(r.quantity) * Number(r.unit_cost)
  const total = rows.reduce((a, r) => a + valueOf(r), 0)
  const units = rows.reduce((a, r) => a + Number(r.quantity), 0)
  const sorted = sortRows(rows, {
    date: r => r.created_at, name: r => r.products?.name || '', qty: r => Number(r.quantity),
    reason: r => r.reason, value: valueOf, who: r => r.taken_by || '',
  }, sort)

  return (
    <>
      {error && <div className="err-inline">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="cmp-sub">
          {taken
            ? <>מוצרים שלקחנו מהמלאי ושילמנו עליהם מחיר עלות. כל רישום יורד מהמלאי, והתשלום (ללא מע״מ) נספר בהכנסות בדשבורד. ברווח הסופי נספר רק ההפרש בין התשלום לעלות. {units} יח׳ · שולם ללא מע״מ: <b className={total ? 'pos' : ''}>{ils(total)}</b></>
            : <>מוצר שנשבר, נפל, נפגם או אבד. כל רישום יורד מהמלאי ומהשווי בכל המערכת. {units} יח׳ בפחת · הפסד לפי עלות (כולל מע״מ): <b className={total ? 'neg' : ''}>{ils(total)}</b></>}
        </div>
        <button className="btn-add" onClick={() => setOpen(true)}>{taken ? '➕ הוסף מוצר שנלקח' : '➕ הוסף לפחת'}</button>
      </div>

      {taken && rows.length > 0 && (
        <div className="debt-suppliers">
          <span className="cmp-sub">לפי מי לקח:</span>
          {TAKERS.concat(rows.some(r => !r.taken_by) ? ['לא צוין'] : []).map(who => {
            const list = rows.filter(r => (r.taken_by || 'לא צוין') === who)
            if (!list.length) return null
            return <span key={who} className="taker-chip">{who} · {list.reduce((a, r) => a + Number(r.quantity), 0)} יח׳ <b>{ils(list.reduce((a, r) => a + paidOf(r), 0))}</b></span>
          })}
        </div>
      )}

      {open && <StockOut kind={kind} onClose={() => setOpen(false)} onSaved={() => { load(); onChanged?.() }} />}
      {editRec && <StockOut record={editRec}  onClose={() => setEditRec(null)} onSaved={() => { load(); onChanged?.() }} />}

      <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <SortTh k="date" sort={sort} onSort={onSort}>תאריך</SortTh>
            <SortTh k="name" sort={sort} onSort={onSort}>מוצר</SortTh>
            <SortTh k="qty" sort={sort} onSort={onSort}>כמות</SortTh>
            {taken && <SortTh k="who" sort={sort} onSort={onSort}>מי לקח</SortTh>}
            <SortTh k="reason" sort={sort} onSort={onSort}>{taken ? 'הערה' : 'סיבה'}</SortTh>
            <th title={taken ? 'עלות ליחידה ללא מע״מ, אחרי הנחת ספק, ברגע הרישום' : 'עלות ליחידה כולל מע״מ, אחרי הנחת ספק, ברגע הרישום'}>{taken ? 'עלות ליחידה (ללא מע״מ)' : 'עלות ליחידה'}</th>
            {taken && <th>שולם ליחידה (ללא מע״מ)</th>}
            <SortTh k="value" sort={sort} onSort={onSort}>{taken ? 'שולם (הכנסה)' : 'הפסד'}</SortTh>
            <th>נרשם ע״י</th>
            <th></th>
          </tr></thead>
          <tbody>
            {sorted.length > 0 && <tr className="totals-row">
              <td colSpan={2}>סה״כ ({sorted.length})</td><td>{units}</td>{taken && <td></td>}<td></td><td></td>{taken && <td></td>}
              <td className={taken ? 'pos' : 'neg'}>{total ? `${taken ? '+' : '−'}${ils(total)}` : '—'}</td><td colSpan={2}></td></tr>}
            {sorted.length === 0 && <tr><td className="empty-col" colSpan={taken ? 10 : 8}>{taken ? 'אין מוצרים שנלקחו' : 'אין פחת'}</td></tr>}
            {sorted.map(r => (
              <tr key={r.id} style={{ cursor: 'pointer' }} onClick={e => { if (!e.target.closest('a, button, input, select, form')) setEditRec(r) }}>
                <td>{formatDateDots(r.created_at)}</td>
                <td><a href="#" onClick={e => { e.preventDefault(); openRecord('products', r.product_id) }}>{r.products?.name || '—'}</a>{r.products?.sku && <div className="cmp-sub">{r.products.sku}</div>}</td>
                <td>{Number(r.quantity)}</td>
                {taken && <td><b>{r.taken_by || '—'}</b></td>}
                <td>{r.reason || '—'}</td>
                <td>{Number(r.unit_cost) ? ils(Number(r.unit_cost)) : <span title="לא הוזנה עלות למוצר">—</span>}</td>
                {taken && <td>{ils(r.unit_price != null ? Number(r.unit_price) : Number(r.unit_cost))}</td>}
                {taken
                  ? <td className="pos">+{ils(paidOf(r))}</td>
                  : <td className="neg">{Number(r.unit_cost) ? `−${ils(Number(r.quantity) * Number(r.unit_cost))}` : '—'}</td>}
                <td className="cmp-sub">{r.created_by || '—'}</td>
                <td><button type="button" className="cmp-tool" title="מחיקת הרישום: היחידות חוזרות למלאי" onClick={() => remove(r)}>🗑</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
