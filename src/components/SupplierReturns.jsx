import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { useSort, sortRows, SortTh } from '../lib/sort'
import { today, money } from '../lib/receipts'
import { SUPPLIER_RETURN, returnNet, returnGross } from '../lib/pricing'
import StockOut from './StockOut'

// החזרות לספק (stock_writeoffs, kind = 'הוחזר לספק'): סחורה שהחזרנו ומגיע עליה זיכוי.
// ההחזרה יורדת מהמלאי, מהיתרה לספק ומההוצאות כבר ביום ההחזרה. "התקבל זיכוי" הוא מעקב בלבד, כדי לדעת על מה עוד מחכים לתעודת זיכוי.
// supplierId = רק ספק אחד. month (YYYY-MM) ו-q = סינון מהעמוד שמציג
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0)

export default function SupplierReturns({ supplierId = '', month = '', q = '', onSupplier, onCount, onChanged }) {
  const { openRecord } = useNav()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [editRec, setEditRec] = useState(null) // החזרה שנפתחה לעריכה בלחיצה על השורה
  const [waitingOnly, setWaitingOnly] = useState(false)
  const [edit, setEdit] = useState(null) // { id, field: 'sold_date' | 'unit_price', value } או { id, field: 'credit', value: תאריך, doc }
  const [sort, onSort] = useSort({ key: 'date', dir: 'desc' })

  async function load() {
    const w = await supabase.from('stock_writeoffs').select('*, products(name, sku), suppliers(name)').eq('kind', SUPPLIER_RETURN).order('created_at', { ascending: false })
    if (w.error) { setError(w.error.message); setRows(r => r || []); return }
    setRows(w.data)
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['stock_writeoffs'])
  useEffect(() => { if (rows) onCount?.(sum(rows, r => Number(r.quantity))) }, [rows])
  const refresh = () => { load(); onChanged?.() }

  async function patch(r, values) {
    setError('')
    const { data, error: e } = await supabase.from('stock_writeoffs').update(values).eq('id', r.id).eq('kind', SUPPLIER_RETURN).select('id')
    if (e || !data?.length) { setError(e?.message || 'השינוי לא נשמר'); return }
    setEdit(null); refresh()
  }
  function saveEdit(r) {
    const { field, value } = edit
    if (field === 'unit_price') {
      if (!(Number(value) > 0)) { setError('הזן את הזיכוי ליחידה'); return }
      patch(r, { unit_price: Number(value) }); return
    }
    if (!value || value > today()) { setError('התאריך לא תקין'); return }
    patch(r, field === 'sold_date' ? { sold_date: value } : { credited_at: value, credit_doc: edit.doc.trim() || null })
  }
  async function remove(r) {
    if (!window.confirm(`למחוק את ההחזרה של "${r.products?.name}" ל${r.suppliers?.name}? ${Number(r.quantity)} יח׳ יחזרו למלאי, והזיכוי (${money(returnGross(r))}) יתבטל.`)) return
    const { error: e } = await supabase.from('stock_writeoffs').delete().eq('id', r.id)
    if (e) { setError(e.message); return }
    refresh()
  }
  if (rows === null) return <div className="loading">טוען...</div>

  const needle = q.trim().toLowerCase()
  const scope = rows.filter(r => (!supplierId || r.supplier_id === supplierId) && (!month || r.sold_date.slice(0, 7) === month)
    && (!needle || `${r.products?.name || ''} ${r.products?.sku || ''} ${r.suppliers?.name || ''} ${r.credit_doc || ''} ${r.reason || ''}`.toLowerCase().includes(needle)))
  const waiting = scope.filter(r => !r.credited_at)
  const shown = sortRows(waitingOnly && waiting.length ? waiting : scope, {
    date: r => r.sold_date, supplier: r => r.suppliers?.name || '', name: r => r.products?.name || '', qty: r => Number(r.quantity), total: returnGross, credit: r => r.credited_at || '',
  }, sort)
  const cols = supplierId ? 9 : 10
  const editing = (r, field) => edit?.id === r.id && edit.field === field
  const buttons = <><button type="submit" className="cmp-tool">שמירה</button><button type="button" className="cmp-tool" onClick={() => setEdit(null)}>ביטול</button></>
  const esc = e => { if (e.key === 'Escape') setEdit(null) }
  const cell = (r, field, text, title) => editing(r, field)
    ? <form style={{ display: 'flex', gap: 4 }} onSubmit={e => { e.preventDefault(); saveEdit(r) }}>
        <input {...(field === 'unit_price' ? { type: 'number', min: 0, step: '0.01' } : { type: 'date', max: today() })} autoFocus aria-label={title} style={{ width: field === 'unit_price' ? 90 : 130 }}
          value={edit.value} onChange={e => setEdit({ ...edit, value: e.target.value })} onKeyDown={esc} />{buttons}
      </form>
    : <>{text} <button type="button" className="cmp-tool" title={title} aria-label={title} onClick={() => { setError(''); setEdit({ id: r.id, field, value: field === 'unit_price' ? String(Number(r.unit_price)) : r.sold_date }) }}>✏️</button></>

  return (
    <>
      {error && <div className="err-inline">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="cmp-sub">
          סחורה שהחזרנו לספק. כל החזרה יורדת מהמלאי, ממה שחייבים לספק ומההוצאות של החודש שבו הוחזרה.
          <br />{sum(scope, r => Number(r.quantity))} יח׳ · סה״כ זיכוי כולל מע״מ: <b className="pos">{money(sum(scope, returnGross))}</b>
          {waiting.length > 0 && <> · <button type="button" className={`cmp-tool ${waitingOnly ? 'ready-on' : ''}`} title="לחיצה מציגה רק החזרות שעוד לא התקבלה עליהן תעודת זיכוי" onClick={() => setWaitingOnly(!waitingOnly)}>ממתין לזיכוי: {money(sum(waiting, returnGross))}</button></>}
        </div>
        <button className="btn-add" onClick={() => setOpen(true)}>↩️ החזרה לספק</button>
      </div>
      {open && <StockOut kind={SUPPLIER_RETURN} supplierId={supplierId} onClose={() => setOpen(false)} onSaved={refresh} />}
      {editRec && <StockOut record={editRec} onClose={() => setEditRec(null)} onSaved={refresh} />}
      <div className="table-wrap"><table className="data-table">
        <thead><tr>
          <SortTh k="date" sort={sort} onSort={onSort}>הוחזר</SortTh>
          {!supplierId && <SortTh k="supplier" sort={sort} onSort={onSort}>ספק</SortTh>}
          <SortTh k="name" sort={sort} onSort={onSort}>מוצר</SortTh>
          <SortTh k="qty" sort={sort} onSort={onSort}>כמות</SortTh>
          <th title="ללא מע״מ">זיכוי ליחידה</th>
          <th>לפני מע״מ</th>
          <SortTh k="total" sort={sort} onSort={onSort}>כולל מע״מ</SortTh>
          <th>סיבה</th>
          <SortTh k="credit" sort={sort} onSort={onSort}>זיכוי</SortTh>
          <th></th>
        </tr></thead>
        <tbody>
          {shown.length > 0 && <tr className="totals-row"><td colSpan={supplierId ? 2 : 3}>סה״כ ({shown.length})</td><td>{sum(shown, r => Number(r.quantity))}</td><td></td><td>{money(sum(shown, returnNet))}</td><td>{money(sum(shown, returnGross))}</td><td colSpan={3}></td></tr>}
          {shown.length === 0 && <tr><td className="empty-col" colSpan={cols}>אין החזרות</td></tr>}
          {shown.map(r => (
            <tr key={r.id} style={{ cursor: 'pointer' }} onClick={e => { if (!e.target.closest('a, button, input, select, form')) setEditRec(r) }} title={r.created_by ? `נרשם ע״י ${r.created_by}` : undefined}>
              <td style={{ whiteSpace: 'nowrap' }}>{cell(r, 'sold_date', formatDateDots(r.sold_date), 'עריכת תאריך ההחזרה (קובע באיזה חודש היא נספרת)')}</td>
              {!supplierId && <td>{onSupplier ? <a href="#" onClick={e => { e.preventDefault(); onSupplier(r.supplier_id) }}>{r.suppliers?.name}</a> : <b>{r.suppliers?.name}</b>}</td>}
              <td><a href="#" onClick={e => { e.preventDefault(); openRecord('products', r.product_id) }}>{r.products?.name || '—'}</a>{r.products?.sku && <div className="cmp-sub">{r.products.sku}</div>}</td>
              <td>{Number(r.quantity)}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{cell(r, 'unit_price', money(r.unit_price), 'עריכת הזיכוי ליחידה (ללא מע״מ)')}</td>
              <td>{money(returnNet(r))}</td>
              <td><b className="pos">{money(returnGross(r))}</b></td>
              <td>{r.reason || '—'}</td>
              <td>{editing(r, 'credit')
                ? <form style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }} onSubmit={e => { e.preventDefault(); saveEdit(r) }}>
                    <input type="date" max={today()} aria-label="תאריך הזיכוי" style={{ width: 130 }} value={edit.value} onChange={e => setEdit({ ...edit, value: e.target.value })} onKeyDown={esc} />
                    <input autoFocus aria-label="מספר תעודת זיכוי" placeholder="מס׳ תעודת זיכוי" style={{ width: 120 }} value={edit.doc} onChange={e => setEdit({ ...edit, doc: e.target.value })} onKeyDown={esc} />{buttons}
                    {r.credited_at && <button type="button" className="cmp-tool" onClick={() => patch(r, { credited_at: null, credit_doc: null })}>עוד לא התקבל</button>}
                  </form>
                : r.credited_at
                  ? <><span className="pos">✓ התקבל {formatDateDots(r.credited_at)}</span> <button type="button" className="cmp-tool" aria-label="עריכת הזיכוי" onClick={() => { setError(''); setEdit({ id: r.id, field: 'credit', value: r.credited_at, doc: r.credit_doc || '' }) }}>✏️</button>{r.credit_doc && <div className="cmp-sub">תעודה {r.credit_doc}</div>}</>
                  : <><span className="neg">ממתין</span> <button type="button" className="cmp-tool" onClick={() => { setError(''); setEdit({ id: r.id, field: 'credit', value: today(), doc: '' }) }}>התקבל זיכוי</button></>}</td>
              <td><button type="button" className="cmp-tool" title="מחיקת ההחזרה: היחידות חוזרות למלאי" onClick={() => remove(r)}>🗑</button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
    </>
  )
}
