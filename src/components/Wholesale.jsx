import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { useSort, sortRows, SortTh } from '../lib/sort'
import StockOut from './StockOut'
import { WHOLESALE, calcWholesale, wholesaleDay } from '../lib/pricing'

// נמכר לסיטונאות: מכירה ישירה מהמלאי לסוחר (stock_writeoffs, kind = 'נמכר לסיטונאות').
// כל רישום יורד מהמלאי בכל המסכים; המכירה נספרת בהכנסות, ברווח ובמע״מ שבדשבורד. מחיקת רישום מחזירה את היחידות למלאי.
const r2 = n => Math.round(n * 100) / 100
const ils = n => `${n < 0 ? '−' : ''}₪${Math.abs(r2(n)).toLocaleString('he-IL')}`

const today = () => new Date().toLocaleDateString('sv-SE')

export default function Wholesale({ onCount, onChanged }) {
  const { openRecord } = useNav()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState(null) // עריכה בשורה: { id, field: unit_price / sold_date / paid_date, value }
  const [unpaidOnly, setUnpaidOnly] = useState(false)
  const [only, setOnly] = useState('') // סינון הטבלה לפי קונה
  const [sort, onSort] = useSort({ key: 'date', dir: 'desc' })

  async function load() {
    const w = await supabase.from('stock_writeoffs').select('*, products(name, sku, cost_with_vat)').eq('kind', WHOLESALE).order('created_at', { ascending: false })
    if (w.error) { setError(w.error.message); setRows(r => r || []); return }
    setRows(w.data)
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['stock_writeoffs'])
  useEffect(() => { if (rows) onCount?.(rows.reduce((a, r) => a + Number(r.quantity), 0)) }, [rows])

  async function saveEdit(r) {
    setError('')
    const { field, value } = edit
    if (field === 'unit_price' && !(Number(value) > 0)) { setError('הזן מחיר מכירה ליחידה'); return }
    if (field === 'sold_date' && !value) { setError('הזן תאריך מכירה'); return }
    if (field !== 'unit_price' && value > today()) { setError('התאריך לא יכול להיות עתידי'); return }
    const { data, error: e } = await supabase.from('stock_writeoffs').update({ [field]: field === 'unit_price' ? Number(value) : value || null }).eq('id', r.id).eq('kind', WHOLESALE).select('id')
    if (e || !data?.length) { setError(e?.message || 'השינוי לא נשמר'); return }
    setEdit(null); load()
  }
  async function remove(r) {
    if (!window.confirm(`למחוק את המכירה של "${r.products?.name}" ל${r.sold_to}? ${r.quantity} יח׳ יחזרו למלאי.`)) return
    const { error: e } = await supabase.from('stock_writeoffs').delete().eq('id', r.id)
    if (e) { setError(e.message); return }
    load(); onChanged?.()
  }
  if (rows === null) return <div className="loading">טוען...</div>

  const list = rows.map(r => ({ ...r, day: wholesaleDay(r), c: calcWholesale(r) }))
  const sum = (arr, f) => arr.reduce((a, r) => a + f(r), 0)
  const buyers = [...new Set(list.map(r => r.sold_to))].sort((a, b) => a.localeCompare(b, 'he'))
  const unpaid = list.filter(r => !r.paid_date)
  const shown = (only && buyers.includes(only) ? list.filter(r => r.sold_to === only) : list).filter(r => !unpaidOnly || !unpaid.length || !r.paid_date)
  const noCost = shown.filter(r => r.c.profit === null).length
  const sorted = sortRows(shown, {
    date: r => r.day, paid: r => r.paid_date || '', name: r => r.products?.name || '', buyer: r => r.sold_to, qty: r => Number(r.quantity),
    price: r => Number(r.unit_price), sale: r => r.c.sale, profit: r => r.c.profit ?? -Infinity,
  }, sort)
  // ערך בשורה עם עיפרון: לחיצה פותחת שדה לעריכה במקום
  const cell = (r, field, text, title) => edit?.id === r.id && edit.field === field
    ? <form style={{ display: 'flex', gap: 4 }} onSubmit={e => { e.preventDefault(); saveEdit(r) }}>
        <input {...(field === 'unit_price' ? { type: 'number', min: 0, step: '0.01' } : { type: 'date', max: today() })} autoFocus aria-label={title} style={{ width: field === 'unit_price' ? 90 : 130 }} value={edit.value}
          onChange={e => setEdit({ ...edit, value: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') setEdit(null) }} />
        <button type="submit" className="cmp-tool">שמירה</button>
        <button type="button" className="cmp-tool" onClick={() => setEdit(null)}>ביטול</button>
      </form>
    : <>{text} <button type="button" className="cmp-tool" title={title} aria-label={title}
        onClick={() => setEdit({ id: r.id, field, value: field === 'unit_price' ? String(Number(r.unit_price)) : field === 'sold_date' ? r.day : r.paid_date || r.day })}>✏️</button></>
  return (
    <>
      {error && <div className="err-inline">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="cmp-sub">
          מוצרים שנמכרו לסוחרים ישירות מהמלאי. כל מכירה יורדת מהמלאי ונספרת בהכנסות, ברווח ובמע״מ שבדשבורד. היא נספרת בחודש של תאריך המכירה. הסכומים ללא מע״מ.
          <br />{sum(shown, r => Number(r.quantity))} יח׳ · מכירות: <b className="pos">{ils(sum(shown, r => r.c.sale))}</b>
          {' · '}רווח: <b className={sum(shown, r => r.c.profit || 0) >= 0 ? 'pos' : 'neg'}>{ils(sum(shown, r => r.c.profit || 0))} ללא מע״מ</b>
          {unpaid.length > 0 && <> · <button type="button" className={`cmp-tool ${unpaidOnly ? 'ready-on' : ''}`} title="לחיצה מציגה רק מכירות שעוד לא שולמו" onClick={() => setUnpaidOnly(!unpaidOnly)}>עוד לא שולם: {ils(sum(unpaid, r => r.c.sale))}</button></>}
          {noCost > 0 && <span className="neg"> · {noCost} מכירות של מוצר בלי עלות לא נספרות ברווח</span>}
        </div>
        <button className="btn-add" onClick={() => setOpen(true)}>➕ מכירה לסיטונאות</button>
      </div>

      {buyers.length > 0 && (
        <div className="debt-suppliers">
          <span className="cmp-sub">לפי קונה:</span>
          {buyers.map(b => {
            const l = list.filter(r => r.sold_to === b)
            return <button key={b} type="button" className={`cmp-tool ${only === b ? 'ready-on' : ''}`} title="לחיצה מסננת את הטבלה" onClick={() => setOnly(only === b ? '' : b)}>
              {b} · {sum(l, r => Number(r.quantity))} יח׳ · <b>{ils(sum(l, r => r.c.sale))}</b></button>
          })}
        </div>
      )}

      {open && <StockOut kind={WHOLESALE} buyers={buyers} onClose={() => setOpen(false)} onSaved={() => { load(); onChanged?.() }} />}

      <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <SortTh k="date" sort={sort} onSort={onSort}>נמכר</SortTh>
            <SortTh k="paid" sort={sort} onSort={onSort}>שולם</SortTh>
            <SortTh k="buyer" sort={sort} onSort={onSort}>למי נמכר</SortTh>
            <SortTh k="name" sort={sort} onSort={onSort}>מוצר</SortTh>
            <SortTh k="qty" sort={sort} onSort={onSort}>כמות</SortTh>
            <SortTh k="price" sort={sort} onSort={onSort}>מחיר ליחידה</SortTh>
            <th>עלות ליחידה</th>
            <SortTh k="sale" sort={sort} onSort={onSort}>סה״כ מכירה</SortTh>
            <SortTh k="profit" sort={sort} onSort={onSort}>רווח (ללא מע״מ)</SortTh>
            <th>הערה</th>
            <th></th>
          </tr></thead>
          <tbody>
            {sorted.length === 0 && <tr><td className="empty-col" colSpan={11}>אין מכירות לסיטונאות</td></tr>}
            {sorted.map(r => (
              <tr key={r.id} style={{ cursor: 'default' }} title={r.created_by ? `נרשם ע״י ${r.created_by}` : undefined}>
                <td style={{ whiteSpace: 'nowrap' }}>{cell(r, 'sold_date', formatDateDots(r.day), 'עריכת תאריך המכירה (קובע באיזה חודש היא נספרת)')}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{cell(r, 'paid_date', r.paid_date ? formatDateDots(r.paid_date) : <span className="neg">עוד לא</span>, 'עריכת תאריך התשלום (ריק = עוד לא שולם)')}</td>
                <td><b>{r.sold_to}</b></td>
                <td><a href="#" onClick={e => { e.preventDefault(); openRecord('products', r.product_id) }}>{r.products?.name || '—'}</a>{r.products?.sku && <div className="cmp-sub">{r.products.sku}</div>}</td>
                <td>{Number(r.quantity)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{cell(r, 'unit_price', ils(Number(r.unit_price)), 'עריכת המחיר ליחידה (ללא מע״מ)')}</td>
                <td>{r.c.unitCost ? ils(r.c.unitCost) : <span title="לא הוזנה עלות למוצר">—</span>}</td>
                <td className="pos">{ils(r.c.sale)}</td>
                <td>{r.c.profit === null ? <span title="לא הוזנה עלות למוצר">—</span> : <span className={r.c.profit >= 0 ? 'pos' : 'neg'}>{ils(r.c.profit)}</span>}</td>
                <td>{r.reason || '—'}</td>
                <td><button type="button" className="cmp-tool" title="מחיקת המכירה: היחידות חוזרות למלאי" onClick={() => remove(r)}>🗑</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
