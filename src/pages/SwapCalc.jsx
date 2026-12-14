import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { calcProduct, calcOrder, noVat, unitCostAtSale, VAT_RATE, CLEARING_RATE } from '../lib/pricing'
import { groupOrders } from '../lib/orders'
import { formatDate } from '../lib/format'
import { inCategory, categoryOptions } from '../lib/category'
import ProductImg from '../components/ProductImg'

// מחשבון החלפות: הלקוח כבר שילם על מוצר, ומחפשים לו תחליף. המכירה נשארת מה ששולם, ומשתנה רק העלות.
// הרווח ליחידה באותה נוסחה כמו ברווחיות המוצרים (lib/pricing), ללא מע״מ, בלי משלוח ללקוח (זהה בשני המוצרים)
const r2 = n => Math.round(n * 100) / 100
const ils = n => `₪${r2(n).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${ils(Math.abs(n))}`
const profitAt = (p, paid) => p.cost === null ? null : calcProduct({ cost: p.cost, extra_expenses: p.extra, price: paid }).profit
const RANGES = [['10', 'מחיר דומה: עד 10% הפרש'], ['20', 'עד 20% הפרש'], ['40', 'עד 40% הפרש'], ['', 'כל המחירים']]

function Picker({ label, products, picked, onPick }) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const matches = needle ? products.filter(p => p.name.toLowerCase().includes(needle) || p.sku.toLowerCase().includes(needle)).slice(0, 8) : []
  return (
    <div className="field">
      <label>{label}</label>
      {picked ? (
        <div className="free-picked">
          <div className="line-cell mid"><ProductImg src={picked.image} /><span>{picked.name}{picked.sku ? ` · ${picked.sku}` : ''}</span></div>
          <button type="button" className="link-btn" onClick={() => onPick(null)}>נקה</button>
        </div>
      ) : (
        <>
          <input placeholder="חפש מוצר לפי שם או מק״ט" value={q} onChange={e => setQ(e.target.value)} />
          {matches.map(p => (
            <button key={p.id} type="button" className="free-option" onClick={() => { setQ(''); onPick(p) }}>
              {p.name} <span className="cmp-sub">{p.sku} · {ils(p.price)} · מלאי {p.stock}</span>
            </button>
          ))}
          {needle && matches.length === 0 && <div className="cmp-sub">לא נמצא מוצר</div>}
        </>
      )}
    </div>
  )
}

// בחירת הזמנה קיימת: לחיצה בשדה פותחת את כל ההזמנות הפתוחות (בטיפול), וחיפוש לפי מספר או שם מוצא גם סגורות. אחר כך בוחרים את המוצר להחלפה
const ORDER_COLS = '*, products(name, image_url, cost_with_vat, extra_expenses)'
function OrderPicker({ picked, lineId, onPick }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState([])
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [openOrders, setOpenOrders] = useState(null)
  useEffect(() => {
    if (!open) return
    supabase.from('orders').select(ORDER_COLS).eq('wc_status', 'processing').order('order_date', { ascending: false }).order('created_at')
      .then(({ data, error: e }) => { if (e) setError(e.message); setOpenOrders(groupOrders(data || [])) })
  }, [open])
  useEffect(() => {
    const t = q.trim().replace(/[,()%*\\"]/g, '')
    if (t.length < 2) { setFound([]); return }
    let alive = true
    const timer = setTimeout(async () => {
      const hit = await supabase.from('orders').select('id, wc_order_id, merged_into_wc_order_id')
        .or(`order_number.ilike.%${t}%,customer_name.ilike.%${t}%`).order('order_date', { ascending: false }).limit(20)
      if (hit.error) { if (alive) setError(hit.error.message); return }
      // כל השורות של ההזמנות שנמצאו (גם הזמנות מאוחדות)
      const keys = [...new Set(hit.data.map(x => x.merged_into_wc_order_id || x.wc_order_id).filter(Boolean))]
      const single = hit.data.filter(x => !x.merged_into_wc_order_id && !x.wc_order_id).map(x => x.id)
      const parts = [keys.length && `wc_order_id.in.(${keys.join(',')})`, keys.length && `merged_into_wc_order_id.in.(${keys.join(',')})`, single.length && `id.in.(${single.join(',')})`].filter(Boolean)
      if (!parts.length) { if (alive) { setFound([]); setError('') } return }
      const rows = await supabase.from('orders').select(ORDER_COLS).or(parts.join(',')).order('order_date', { ascending: false }).order('created_at')
      if (!alive) return
      if (rows.error) { setError(rows.error.message); return }
      setError(''); setFound(groupOrders(rows.data).slice(0, 8))
    }, 300)
    return () => { alive = false; clearTimeout(timer) }
  }, [q])

  const searching = q.trim().length >= 2
  const list = searching ? found : open ? openOrders || [] : []
  const nameOf = l => l.products?.name || l.product_name || '—'
  const liveLines = o => o.lines.filter(l => !l.not_supplied)
  const title = o => `${o.order_number ? `#${o.order_number}` : 'הזמנה ידנית'} · ${o.customer_name || '—'} · ${formatDate(o.order_date)}`
  return (
    <div className="field">
      <label>הזמנה קיימת (לא חובה)</label>
      {picked ? (
        <>
          <div className="free-picked">
            <span>{title(picked)}</span>
            <button type="button" className="link-btn" onClick={() => { setQ(''); onPick(null) }}>נקה</button>
          </div>
          {liveLines(picked).length > 1 && <div className="cmp-sub">איזה מוצר מחליפים?</div>}
          {liveLines(picked).length === 0 && <div className="cmp-sub neg">אין בהזמנה מוצר שאפשר להחליף</div>}
          {liveLines(picked).map(l => (
            <button key={l.id} type="button" className={`free-option${l.id === lineId ? ' sel' : ''}`} onClick={() => onPick(picked, l)}>
              {l.id === lineId ? '✓ ' : ''}{nameOf(l)} <span className="cmp-sub">{l.sku} · ×{l.quantity} · שולם {ils(Number(l.total_amount) || 0)}</span>
            </button>
          ))}
        </>
      ) : (
        <>
          <input placeholder="לחץ לבחירה מההזמנות הפתוחות, או חפש לפי מספר / שם לקוח" value={q} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={e => setQ(e.target.value)} />
          {error && <div className="err-inline">{error}</div>}
          {open && !searching && <div className="cmp-sub">{openOrders === null ? 'טוען הזמנות פתוחות…' : openOrders.length ? `${openOrders.length} הזמנות פתוחות` : 'אין הזמנות פתוחות'} · <button type="button" className="link-btn" onClick={() => setOpen(false)}>סגירה</button></div>}
          {list.length > 0 && (
            <div className="order-pick-list">
              {list.map(o => (
                <button key={o.id} type="button" className="free-option" onClick={() => { const live = liveLines(o); setOpen(false); onPick(o, live.length === 1 ? live[0] : null) }}>
                  <span>{title(o)}</span> <span className="cmp-sub">{o.lines.map(nameOf).join(' | ')}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function SwapCalc() {
  const [products, setProducts] = useState(null)
  const [error, setError] = useState('')
  const [from, setFrom] = useState(null) // המוצר שהלקוח הזמין
  const [to, setTo] = useState(null) // החלופה
  const [order, setOrder] = useState(null) // הזמנה קיימת להדמיה
  const [line, setLine] = useState(null) // השורה שמחליפים בה
  const [paidInput, setPaidInput] = useState('') // כמה הלקוח שילם ליחידה, כולל מע״מ
  const [category, setCategory] = useState('')
  const [range, setRange] = useState('20')
  const [inStock, setInStock] = useState(true)
  const [noLoss, setNoLoss] = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('products').select('id, name, sku, image_url, price, cost, cost_after_discount, cost_with_vat, extra_expenses, category, subcategory, wc_categories, wc_product_id, wc_parent_id, wc_type, status, wc_removed_at').order('name'),
      supabase.from('product_stock').select('product_id, stock'),
      supabase.from('product_merges').select('from_product_id'),
    ]).then(([p, s, m]) => {
      const err = p.error || s.error || m.error
      if (err) { setError(err.message); setProducts([]); return }
      const stock = new Map(s.data.map(x => [x.product_id, Number(x.stock) || 0]))
      const parents = new Set(p.data.map(x => x.wc_parent_id).filter(Boolean)) // מוצר ראשי של וריאציות: רק הוריאציות
      const merged = new Set(m.data.map(x => x.from_product_id))
      setProducts(p.data.filter(x => !parents.has(x.wc_product_id) && !merged.has(x.id) && x.wc_type !== 'bundle_component').map(x => ({
        id: x.id, name: x.name, sku: x.sku || '', image: x.image_url, price: Number(x.price) || 0, stock: stock.get(x.id) ?? 0,
        cost: Number(x.cost) > 0 ? Number(x.cost_after_discount) || 0 : null, costWithVat: Number(x.cost_with_vat) || 0, extra: Number(x.extra_expenses) || 0,
        category: x.category, subcategory: x.subcategory, wc_categories: x.wc_categories,
        active: x.status === 'פעיל' && !x.wc_removed_at,
      })))
    })
  }, [])

  function pickFrom(p) {
    setOrder(null); setLine(null)
    setFrom(p); setTo(null)
    setPaidInput(p ? String(p.price || '') : '')
    setCategory(p ? p.subcategory || p.category || '' : '')
  }

  // בחירה מהזמנה: המוצר, הסכום ששולם בפועל ליחידה והעלות ביום המכירה
  function pickOrder(o, l) {
    if (!o) { pickFrom(null); return }
    if (!l) { pickFrom(null); setOrder(o); return }
    const p = products.find(x => x.id === l.product_id)
    const unit = unitCostAtSale(l)
    const item = { ...(p || { id: l.product_id || l.id, stock: 0, price: 0, category: '', subcategory: '' }),
      name: l.products?.name || l.product_name || '—', sku: p?.sku || l.sku || '', image: l.products?.image_url,
      cost: unit > 0 ? r2(unit / (1 + VAT_RATE)) : null, extra: Number(l.products?.extra_expenses) || 0 }
    pickFrom(item)
    const each = r2((Number(l.total_amount) || 0) / (Number(l.quantity) || 1))
    setPaidInput(String(each)); setOrder(o); setLine(l)
  }

  const paid = Number(paidInput) || 0
  const fromProfit = from && paid > 0 ? profitAt(from, paid) : null
  // כמה צריך להוסיף ללקוח (כולל מע״מ) כדי להגיע לאותו רווח
  const toCharge = diff => Math.ceil(diff / (1 / (1 + VAT_RATE) - CLEARING_RATE))

  const options = useMemo(() => categoryOptions(products || []), [products])
  const suggestions = useMemo(() => {
    if (!from || !(paid > 0)) return []
    return (products || [])
      .filter(p => p.id !== from.id && p.active && p.price > 0 && inCategory(p, category))
      .filter(p => !inStock || p.stock > 0)
      .filter(p => !range || Math.abs(p.price - paid) <= paid * Number(range) / 100)
      .map(p => ({ ...p, profit: profitAt(p, paid) }))
      .filter(p => !noLoss || (p.profit !== null && fromProfit !== null && p.profit >= fromProfit))
      // הקרובים במחיר קודם, ובמחיר זהה: הרווחיים יותר
      .sort((a, b) => Math.abs(a.price - paid) - Math.abs(b.price - paid) || (b.profit ?? -Infinity) - (a.profit ?? -Infinity))
  }, [products, from, paid, category, range, inStock, noLoss, fromProfit])

  if (products === null) return <div className="loading">טוען מוצרים...</div>

  const toProfit = to && paid > 0 ? profitAt(to, paid) : null
  const diff = fromProfit !== null && toProfit !== null ? r2(toProfit - fromProfit) : null
  const cls = n => n < 0 ? 'neg' : 'pos'

  // הדמיה על ההזמנה כולה: כמו "החלף מוצר" בהזמנה (המקורי לא מסופק, החדש נכנס עם אותו סכום), בלי לשמור כלום
  const now = order && line ? calcOrder(order) : null
  const after = now && to ? calcOrder({ ...order, lines: [
    ...order.lines.map(l => l.id === line.id ? { ...l, not_supplied: true } : l),
    { ...line, id: 'sim', manual_line: true, replaces_line_id: line.id, product_id: to.id, cost_at_sale: null, not_supplied: false,
      products: { name: to.name, cost_with_vat: to.cost === null ? 0 : to.costWithVat, extra_expenses: to.extra } },
  ] }) : null
  const orderDiff = after && now.profit !== null && after.profit !== null ? r2(after.profit - now.profit) : null
  const money = v => v === null ? 'חסרה עלות' : ils(v)
  const costText = p => p.cost === null ? 'לא הוזנה עלות' : ils(p.cost + p.extra)

  return (
    <div>
      <div className="module-head"><h2>🔁 מחשבון החלפות</h2></div>
      <div className="cmp-sub" style={{ marginBottom: 14 }}>
        בוחרים את המוצר שהלקוח הזמין וכמה שילם, ורואים מה קורה לרווח אם שולחים לו מוצר אחר באותו מחיר. אפשר לבחור חלופה ידנית, או מההצעות שלמטה. הרווח ליחידה, ללא מע״מ, בלי משלוח.
      </div>
      {error && <div className="err-inline">{error}</div>}

      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: 16 }}>
        <div className="summary-card" style={{ display: 'block', flex: '1 1 320px', maxWidth: 520 }}>
          <OrderPicker picked={order} lineId={line?.id} onPick={pickOrder} />
          <Picker label="המוצר שהלקוח הזמין" products={products} picked={from} onPick={pickFrom} />
          {from && <div className="field"><label>כמה הלקוח שילם ליחידה (₪, כולל מע״מ)</label><input type="number" min="0" step="0.01" value={paidInput} onChange={e => setPaidInput(e.target.value)} /></div>}
          <Picker label="מוצר חלופי" products={products.filter(p => p.id !== from?.id)} picked={to} onPick={setTo} />
        </div>

        {from && to && paid > 0 && (
          <div className="summary-card" style={{ display: 'block', flex: '1 1 380px', maxWidth: 620 }}>
            <table className="data-table">
              <thead><tr><th /><th>הוזמן</th><th>חלופה</th><th>הפרש</th></tr></thead>
              <tbody>
                <tr style={{ cursor: 'default' }}><td>מחיר באתר</td><td>{ils(from.price)}</td><td>{ils(to.price)}</td><td>{signed(to.price - from.price)}</td></tr>
                <tr style={{ cursor: 'default' }}><td>הלקוח שילם (ללא מע״מ)</td><td>{ils(noVat(paid))}</td><td>{ils(noVat(paid))}</td><td>—</td></tr>
                <tr style={{ cursor: 'default' }}><td>עלות (ללא מע״מ)</td><td>{costText(from)}</td><td>{costText(to)}</td>
                  <td>{from.cost !== null && to.cost !== null ? <span className={cls(from.cost + from.extra - to.cost - to.extra)}>{signed(to.cost + to.extra - from.cost - from.extra)}</span> : '—'}</td></tr>
                <tr style={{ cursor: 'default' }}><td><b>רווח</b></td>
                  <td>{fromProfit === null ? '—' : <b className={cls(fromProfit)}>{ils(fromProfit)}</b>}</td>
                  <td>{toProfit === null ? '—' : <b className={cls(toProfit)}>{ils(toProfit)}</b>}</td>
                  <td>{diff === null ? '—' : <b className={cls(diff)}>{signed(diff)}</b>}</td></tr>
                <tr style={{ cursor: 'default' }}><td>מלאי</td><td>{from.stock}</td><td><span className={to.stock > 0 ? '' : 'neg'}>{to.stock}</span></td><td /></tr>
              </tbody>
            </table>
            <div style={{ marginTop: 10, fontWeight: 700 }}>
              {toProfit === null ? <span className="neg">אי אפשר לחשב: לחלופה לא הוזנה עלות</span>
                : toProfit < 0 ? <span className="neg">⚠️ הפסד של {ils(-toProfit)}. כדי לא להפסיד הלקוח צריך להוסיף {ils(toCharge(-toProfit))}</span>
                : diff === null ? <span className="pos">נשאר רווח של {ils(toProfit)}. למוצר המקורי לא הוזנה עלות, ולכן אין השוואה</span>
                : diff >= 0 ? <span className="pos">✓ אפשר להחליף: {diff > 0 ? `הרווח עולה ב-${ils(diff)}` : 'אותו רווח'}</span>
                : <span>עדיין ברווח, אבל {ils(-diff)} פחות. לאותו רווח הלקוח צריך להוסיף {ils(toCharge(-diff))}</span>}
            </div>
          </div>
        )}
      </div>

      {now && to && (
        <div className="summary-card" style={{ display: 'block', maxWidth: 620, marginBottom: 16 }}>
          <b>הדמיה על הזמנה {order.order_number ? `#${order.order_number}` : ''}</b>
          <div className="cmp-sub">רווח ההזמנה כולה, כולל משלוח ועמלת סליקה, לכל הכמות ({Number(line.quantity) || 1} יח׳). ההזמנה עצמה לא משתנה.</div>
          <table className="data-table">
            <thead><tr><th /><th>עכשיו</th><th>אחרי החלפה</th><th>הפרש</th></tr></thead>
            <tbody>
              <tr style={{ cursor: 'default' }}><td>הלקוח שילם (כולל מע״מ)</td><td>{ils(now.paid)}</td><td>{ils(after.paid)}</td><td>{after.paid === now.paid ? '—' : signed(after.paid - now.paid)}</td></tr>
              <tr style={{ cursor: 'default' }}><td>עלות המוצרים (ללא מע״מ)</td><td>{money(now.cost)}</td><td>{money(after.cost)}</td><td>{now.cost !== null && after.cost !== null ? <span className={cls(now.cost - after.cost)}>{signed(after.cost - now.cost)}</span> : '—'}</td></tr>
              <tr style={{ cursor: 'default' }}><td><b>רווח ההזמנה (ללא מע״מ)</b></td>
                <td>{now.profit === null ? '—' : <b className={cls(now.profit)}>{ils(now.profit)}</b>}</td>
                <td>{after.profit === null ? '—' : <b className={cls(after.profit)}>{ils(after.profit)}</b>}</td>
                <td>{orderDiff === null ? '—' : <b className={cls(orderDiff)}>{signed(orderDiff)}</b>}</td></tr>
            </tbody>
          </table>
        </div>
      )}

      {from && paid > 0 && (
        <>
          <h3 style={{ margin: '0 0 8px' }}>הצעות להחלפה</h3>
          <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <select value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">כל הקטגוריות</option>
              <optgroup label="קטגוריות">{options.roots.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
              <optgroup label="תתי קטגוריות">{options.subs.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
            </select>
            <select value={range} onChange={e => setRange(e.target.value)}>
              {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="cmp-check"><input type="checkbox" checked={inStock} onChange={e => setInStock(e.target.checked)} />רק מה שיש במלאי</label>
            <label className="cmp-check"><input type="checkbox" checked={noLoss} disabled={fromProfit === null} onChange={e => setNoLoss(e.target.checked)} />רק בלי לרדת ברווח</label>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>מוצר</th><th>מק״ט</th><th>מלאי</th><th>מחיר באתר</th><th>הפרש מחיר</th><th>עלות (ללא מע״מ)</th><th>רווח אם מחליפים</th><th>לעומת המקורי</th></tr></thead>
              <tbody>
                {suggestions.length === 0 && <tr><td className="empty-col" colSpan={8}>אין הצעות לפי הסינון. אפשר להרחיב את טווח המחיר או את הקטגוריה, או לבטל את "רק מה שיש במלאי"</td></tr>}
                {suggestions.slice(0, 60).map(p => {
                  const d = p.profit !== null && fromProfit !== null ? r2(p.profit - fromProfit) : null
                  return (
                    <tr key={p.id} title="לחיצה משווה את המוצר הזה" onClick={() => { setTo(p); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
                      <td><div className="line-cell mid"><ProductImg small src={p.image} /><span>{p.name}</span></div></td>
                      <td>{p.sku || '—'}</td>
                      <td>{p.stock}</td>
                      <td>{ils(p.price)}</td>
                      <td>{signed(p.price - paid)}</td>
                      <td>{costText(p)}</td>
                      <td>{p.profit === null ? '—' : <b className={cls(p.profit)}>{ils(p.profit)}</b>}</td>
                      <td>{d === null ? '—' : <span className={cls(d)}>{signed(d)}</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {suggestions.length > 60 && <div className="cmp-sub" style={{ marginTop: 6 }}>מוצגות 60 הקרובות במחיר מתוך {suggestions.length}</div>}
        </>
      )}
    </div>
  )
}
