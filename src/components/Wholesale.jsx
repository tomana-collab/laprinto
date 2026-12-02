import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../contexts/AuthContext'
import { useLiveReload } from '../lib/useLive'
import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { useSort, sortRows, SortTh } from '../lib/sort'
import { loadSimpleStock } from './SimpleStock'
import { VAT_RATE, WHOLESALE, calcWholesale, noVat } from '../lib/pricing'

// נמכר לסיטונאות: מכירה ישירה מהמלאי לסוחר (stock_writeoffs, kind = 'נמכר לסיטונאות').
// כל רישום יורד מהמלאי בכל המסכים; המכירה נספרת בהכנסות, ברווח ובמע״מ שבדשבורד. מחיקת רישום מחזירה את היחידות למלאי.
const r2 = n => Math.round(n * 100) / 100
const ils = n => `${n < 0 ? '−' : ''}₪${Math.abs(r2(n)).toLocaleString('he-IL')}`
const today = () => new Date().toLocaleDateString('sv-SE') // YYYY-MM-DD לפי השעון המקומי

export default function Wholesale({ onCount }) {
  const { user } = useAuth()
  const { openRecord } = useNav()
  const [rows, setRows] = useState(null)
  const [stock, setStock] = useState([])
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState(null)
  const [buyer, setBuyer] = useState('')
  const [qty, setQty] = useState(1)
  const [price, setPrice] = useState('')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState(null) // עריכת מחיר בשורה: { id, price }
  const [only, setOnly] = useState('') // סינון הטבלה לפי קונה
  const [sort, onSort] = useSort({ key: 'date', dir: 'desc' })

  async function load() {
    const [w, st] = await Promise.all([
      supabase.from('stock_writeoffs').select('*, products(name, sku, cost_with_vat)').eq('kind', WHOLESALE).order('created_at', { ascending: false }),
      loadSimpleStock().catch(() => []),
    ])
    if (w.error) { setError(w.error.message); setRows([]); return }
    setRows(w.data); setStock(st)
  }
  useEffect(() => { load() }, [])
  useLiveReload(load, ['stock_writeoffs', 'stock_receipts', 'stock_receipt_items', 'orders'])
  useEffect(() => { if (rows) onCount?.(rows.reduce((a, r) => a + Number(r.quantity), 0)) }, [rows])

  const inStock = useMemo(() => stock.filter(s => s.stock > 0), [stock])
  const needle = q.trim().toLowerCase()
  const matches = needle ? inStock.filter(s => s.name.toLowerCase().includes(needle) || s.sku.toLowerCase().includes(needle)).slice(0, 8) : []

  async function add() {
    setError('')
    const n = Number(qty)
    if (!buyer.trim()) { setError('כתוב למי נמכר'); return }
    if (!picked) { setError('בחר מוצר'); return }
    if (!Number.isInteger(n) || n < 1) { setError('כמות חייבת להיות מספר שלם, 1 לפחות'); return }
    if (n > picked.stock) { setError(`במלאי יש רק ${picked.stock} יחידות של המוצר הזה`); return }
    if (price === '' || !(Number(price) > 0)) { setError('הזן מחיר מכירה ליחידה'); return }
    if (!date || date > today()) { setError('תאריך המכירה לא תקין'); return }
    setBusy(true)
    // העלות נשמרת ברגע המכירה, כדי שהרווח לא ישתנה אם מחיר הקנייה יתעדכן אחר כך
    const { data: p, error: pe } = await supabase.from('products').select('cost_with_vat').eq('id', picked.product_id).maybeSingle()
    if (pe) { setBusy(false); setError(pe.message); return }
    const { error: e } = await supabase.from('stock_writeoffs').insert({
      kind: WHOLESALE, product_id: picked.product_id, quantity: n, sold_to: buyer.trim(), reason: note.trim(),
      unit_price: Number(price), unit_cost: noVat(p?.cost_with_vat), created_by: user?.email || '',
      ...(date !== today() ? { created_at: new Date(`${date}T12:00:00`).toISOString() } : {}),
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    // הקונה והתאריך נשארים, כדי להוסיף עוד מוצרים לאותה מכירה
    setPicked(null); setQ(''); setQty(1); setPrice('')
    load()
  }
  async function savePrice(r) {
    setError('')
    if (edit.price === '' || !(Number(edit.price) > 0)) { setError('הזן מחיר מכירה ליחידה'); return }
    const { data, error: e } = await supabase.from('stock_writeoffs').update({ unit_price: Number(edit.price) }).eq('id', r.id).eq('kind', WHOLESALE).select('id')
    if (e || !data?.length) { setError(e?.message || 'המחיר לא נשמר'); return }
    setEdit(null); load()
  }
  async function remove(r) {
    if (!window.confirm(`למחוק את המכירה של "${r.products?.name}" ל${r.sold_to}? ${r.quantity} יח׳ יחזרו למלאי.`)) return
    const { error: e } = await supabase.from('stock_writeoffs').delete().eq('id', r.id)
    if (e) { setError(e.message); return }
    load()
  }
  function close() { setOpen(false); setPicked(null); setQ(''); setQty(1); setPrice(''); setBuyer(''); setNote(''); setDate(today()); setError('') }

  if (rows === null) return <div className="loading">טוען...</div>

  const list = rows.map(r => ({ ...r, c: calcWholesale(r) }))
  const sum = (arr, f) => arr.reduce((a, r) => a + f(r), 0)
  const buyers = [...new Set(list.map(r => r.sold_to))].sort((a, b) => a.localeCompare(b, 'he'))
  const shown = only && buyers.includes(only) ? list.filter(r => r.sold_to === only) : list
  const noCost = shown.filter(r => r.c.profit === null).length
  const sorted = sortRows(shown, {
    date: r => r.created_at, name: r => r.products?.name || '', buyer: r => r.sold_to, qty: r => Number(r.quantity),
    price: r => Number(r.unit_price), sale: r => r.c.sale, profit: r => r.c.profit ?? -Infinity,
  }, sort)
  // תצוגה חיה של המכירה לפני השמירה
  const live = picked && Number(price) > 0 && Number(qty) > 0
    ? calcWholesale({ quantity: qty, unit_price: price, unit_cost: noVat(picked.cost) }) : null

  return (
    <>
      {error && <div className="err-inline">{error}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
        <div className="cmp-sub">
          מוצרים שנמכרו לסוחרים ישירות מהמלאי. כל מכירה יורדת מהמלאי ונספרת בהכנסות, ברווח ובמע״מ שבדשבורד. הסכומים ללא מע״מ.
          <br />{sum(shown, r => Number(r.quantity))} יח׳ · מכירות: <b className="pos">{ils(sum(shown, r => r.c.sale))}</b>
          {' · '}רווח: <b className={sum(shown, r => r.c.profit || 0) >= 0 ? 'pos' : 'neg'}>{ils(sum(shown, r => r.c.profit || 0))} ללא מע״מ</b>
          {noCost > 0 && <span className="neg"> · {noCost} מכירות של מוצר בלי עלות לא נספרות ברווח</span>}
        </div>
        {!open && <button className="btn-add" onClick={() => setOpen(true)}>➕ מכירה לסיטונאות</button>}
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

      {open && (
        <div className="free-add">
          <b>מכירה לסיטונאות</b>
          <div className="free-row">
            <label>למי נמכר <input list="wholesale-buyers" autoFocus value={buyer} placeholder="שם החנות / הלקוח" onChange={e => setBuyer(e.target.value)} /></label>
            <datalist id="wholesale-buyers">{buyers.map(b => <option key={b} value={b} />)}</datalist>
            <label>תאריך <input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} /></label>
            <label>הערה <input value={note} placeholder="לא חובה" onChange={e => setNote(e.target.value)} /></label>
          </div>
          {picked ? (
            <div className="free-picked">
              <span>{picked.name}{picked.sku ? ` · ${picked.sku}` : ''} <span className="cmp-sub">(במלאי: {picked.stock} · עלות ללא מע״מ: {picked.cost ? ils(noVat(picked.cost)) : 'לא הוזנה'} · מחיר באתר: {ils(picked.price)})</span></span>
              <button type="button" className="link-btn" onClick={() => setPicked(null)}>החלף</button>
            </div>
          ) : (
            <>
              <input placeholder="חפש מוצר שבמלאי לפי שם או מק״ט" value={q} onChange={e => setQ(e.target.value)} />
              {matches.map(m => (
                <button key={m.sku || m.product_id} type="button" className="free-option" onClick={() => setPicked(m)}>
                  {m.name} <span className="cmp-sub">{m.sku} · במלאי {m.stock}</span>
                </button>
              ))}
              {needle && matches.length === 0 && <div className="cmp-sub">לא נמצא מוצר במלאי</div>}
            </>
          )}
          <div className="free-row">
            <label>כמות <input type="number" min="1" step="1" style={{ width: 80 }} value={qty} onChange={e => setQty(e.target.value)} /></label>
            <label>מחיר ליחידה (₪, ללא מע״מ) <input type="number" min="0" step="0.01" style={{ width: 110 }} value={price} onChange={e => setPrice(e.target.value)} /></label>
            <button type="button" className="btn-add" disabled={busy} onClick={add}>{busy ? 'שומר…' : 'הוסף'}</button>
            <button type="button" className="cmp-tool" onClick={close}>סגור</button>
          </div>
          {live && <div className="cmp-sub">
            סה״כ ללא מע״מ: <b>{ils(live.sale)}</b> · הקונה משלם כולל מע״מ: <b>{ils(live.sale * (1 + VAT_RATE))}</b>
            {' · '}רווח: {live.profit === null ? 'לא ידוע, חסרה עלות למוצר' : <b className={live.profit >= 0 ? 'pos' : 'neg'}>{ils(live.profit)} ללא מע״מ</b>}
          </div>}
        </div>
      )}

      <div className="table-wrap">
        <table className="data-table">
          <thead><tr>
            <SortTh k="date" sort={sort} onSort={onSort}>תאריך</SortTh>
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
            {sorted.length === 0 && <tr><td className="empty-col" colSpan={10}>אין מכירות לסיטונאות</td></tr>}
            {sorted.map(r => (
              <tr key={r.id} style={{ cursor: 'default' }} title={r.created_by ? `נרשם ע״י ${r.created_by}` : undefined}>
                <td>{formatDateDots(r.created_at)}</td>
                <td><b>{r.sold_to}</b></td>
                <td><a href="#" onClick={e => { e.preventDefault(); openRecord('products', r.product_id) }}>{r.products?.name || '—'}</a>{r.products?.sku && <div className="cmp-sub">{r.products.sku}</div>}</td>
                <td>{Number(r.quantity)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{edit?.id === r.id
                  ? <form style={{ display: 'flex', gap: 4 }} onSubmit={e => { e.preventDefault(); savePrice(r) }}>
                      <input type="number" min="0" step="0.01" autoFocus style={{ width: 90 }} value={edit.price}
                        onChange={e => setEdit({ id: r.id, price: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') setEdit(null) }} />
                      <button type="submit" className="cmp-tool">שמירה</button>
                      <button type="button" className="cmp-tool" onClick={() => setEdit(null)}>ביטול</button>
                    </form>
                  : <>{ils(Number(r.unit_price))} <button type="button" className="cmp-tool" title="עריכת המחיר ליחידה (ללא מע״מ)" onClick={() => setEdit({ id: r.id, price: String(Number(r.unit_price)) })}>✏️</button></>}</td>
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
