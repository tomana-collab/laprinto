import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import { calcOrder, lineCost, unitCostAtSale, giveawayLineIds, freeShipCost, VAT_RATE, CLEARING_RATE } from '../lib/pricing'
import { simulate } from '../lib/swap'
import { groupOrders } from '../lib/orders'
import { formatDate } from '../lib/format'
import { inCategory, categoryOptions } from '../lib/category'
import ProductImg from '../components/ProductImg'

// מחשבון החלפות (הדמיה בלבד, לא נשמר כלום): מה הוזמן מול מה שנשלח במקום. כסף ההזמנה נשאר, משתנות העלויות
const r2 = n => Math.round(n * 100) / 100
const ils = n => `₪${r2(n).toLocaleString('he-IL', { maximumFractionDigits: 2 })}`
const signed = n => `${n > 0 ? '+' : n < 0 ? '−' : ''}${ils(Math.abs(n))}`
const cls = n => n < 0 ? 'neg' : 'pos'
const RANGES = [['10', 'מחיר דומה: עד 10% הפרש'], ['20', 'עד 20% הפרש'], ['40', 'עד 40% הפרש'], ['', 'כל המחירים']]
const ORDER_COLS = '*, products(name, image_url, cost_with_vat, extra_expenses)'
let seq = 0
const newRow = (patch = {}) => ({ key: `r${++seq}`, product: null, qty: 1, paid: '', line: null, ...patch })
const unitCost = p => p.costWithVat > 0 ? r2(p.costWithVat / (1 + VAT_RATE) + p.extra) : null
const nameOf = l => l.products?.name || l.product_name || '—'

function ProductPick({ products, product, onPick, note }) {
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const matches = needle ? products.filter(p => p.name.toLowerCase().includes(needle) || p.sku.toLowerCase().includes(needle)).slice(0, 8) : []
  if (product) return (
    <div className="free-picked">
      <div className="line-cell mid"><ProductImg small src={product.image} /><span>{product.name}{product.sku ? ` · ${product.sku}` : ''}{note && <div className="cmp-sub">{note}</div>}</span></div>
      <button type="button" className="link-btn" onClick={() => onPick(null)}>החלף</button>
    </div>
  )
  return (
    <>
      <input placeholder="חפש מוצר לפי שם או מק״ט" value={q} onChange={e => setQ(e.target.value)} />
      {matches.map(p => (
        <button key={p.id} type="button" className="free-option" onClick={() => { setQ(''); onPick(p) }}>
          <span>{p.name}</span> <span className="cmp-sub">{p.sku} · {ils(p.price)} · מלאי {p.stock}</span>
        </button>
      ))}
      {needle && matches.length === 0 && <div className="cmp-sub">לא נמצא מוצר</div>}
    </>
  )
}

// בחירת הזמנה קיימת: לחיצה בשדה פותחת את כל ההזמנות הפתוחות (בטיפול), וחיפוש לפי מספר או שם מוצא גם סגורות
function OrderPicker({ picked, onPick }) {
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
  const title = o => `${o.order_number ? `#${o.order_number}` : 'הזמנה ידנית'} · ${o.customer_name || '—'} · ${formatDate(o.order_date)}`
  if (picked) return (
    <div className="free-picked">
      <b>{title(picked)}</b>
      <button type="button" className="link-btn" onClick={() => { setQ(''); onPick(null) }}>הזמנה אחרת / ידני</button>
    </div>
  )
  return (
    <div className="field">
      <label>הזמנה קיימת (לא חובה)</label>
      <input placeholder="לחץ לבחירה מההזמנות הפתוחות, או חפש לפי מספר / שם לקוח" value={q} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={e => setQ(e.target.value)} />
      {error && <div className="err-inline">{error}</div>}
      {open && !searching && <div className="cmp-sub">{openOrders === null ? 'טוען הזמנות פתוחות…' : openOrders.length ? `${openOrders.length} הזמנות פתוחות` : 'אין הזמנות פתוחות'} · <button type="button" className="link-btn" onClick={() => setOpen(false)}>סגירה</button></div>}
      {list.length > 0 && (
        <div className="order-pick-list">
          {list.map(o => (
            <button key={o.id} type="button" className="free-option" onClick={() => { setOpen(false); onPick(o) }}>
              <span>{title(o)}</span> <span className="cmp-sub">{o.lines.map(nameOf).join(' | ')}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// חישוב קופון (הדמיה): מוצר + אחוז הנחה → הרווח ליחידה. אותה נוסחה כמו בעמוד המוצרים (מעל 555 ₪ יורדת גם ההובלה)
function CouponCalc({ products }) {
  const [product, setProduct] = useState(null)
  const [percent, setPercent] = useState('10')
  const unit = product ? unitCost(product) : null
  const pct = Math.min(100, Math.max(0, Number(percent) || 0))
  const at = d => {
    const paid = r2(product.price * (1 - d / 100))
    const sale = r2(paid / (1 + VAT_RATE)), fee = r2(paid * CLEARING_RATE), ship = freeShipCost(paid)
    const profit = unit === null ? null : r2(paid / (1 + VAT_RATE) - unit - paid * CLEARING_RATE - ship)
    return { paid, sale, cost: unit, ship, fee, profit, margin: profit !== null && sale > 0 ? Math.round(profit / sale * 1000) / 10 : null }
  }
  const full = product && product.price > 0 ? at(0) : null
  const coupon = full ? at(pct) : null
  // הקופון הגדול ביותר (באחוזים שלמים) שעדיין לא מפסיד
  let max = -1
  if (full && unit !== null) while (max < 100 && at(max + 1).profit >= 0) max++
  const ROWS = [['הלקוח משלם (כולל מע״מ)', 'paid', false], ['מכירה ללא מע״מ', 'sale', false], ['עלות קנייה, ללא מע״מ', 'cost', true], ['הובלה (משלוח חינם מעל 555 ₪)', 'ship', true], ['עמלת סליקה', 'fee', true], ['רווח ליחידה, ללא מע״מ', 'profit', false], ['אחוז רווח', 'margin', false]]
  const show = (v, k, isCost) => v === null ? '—' : k === 'margin' ? `${v}%` : `${isCost && v ? '−' : ''}${ils(v)}`

  return (
    <div className="summary-card" style={{ display: 'block', maxWidth: 620 }}>
      <b>חישוב קופון</b>
      <div style={{ marginTop: 8 }}>
        <ProductPick products={products} product={product} onPick={setProduct}
          note={product && <>מחיר באתר {ils(product.price)} · קנייה ליחידה {unit === null ? <span className="neg">חסרה</span> : ils(unit)} · מלאי {product.stock}</>} />
      </div>
      <div className="swap-nums" style={{ margin: '10px 0' }}>
        <label>אחוז הנחה<input type="number" min="0" max="100" step="1" value={percent} onChange={e => setPercent(e.target.value)} /></label>
        {[5, 10, 15, 20].map(d => <button key={d} type="button" className="cmp-tool" onClick={() => setPercent(String(d))}>{d}%</button>)}
      </div>
      {product && !full && <div className="neg">למוצר אין מחיר באתר</div>}
      {full && (
        <>
          <table className="data-table">
            <thead><tr><th /><th>בלי קופון</th><th>עם קופון {pct}%</th></tr></thead>
            <tbody>
              {ROWS.map(([label, k, isCost]) => (
                <tr key={k} style={{ cursor: 'default', fontWeight: k === 'profit' ? 700 : 400 }}>
                  <td>{label}</td>
                  {[full, coupon].map((x, i) => <td key={i} className={k === 'profit' && x[k] !== null ? cls(x[k]) : undefined}>{show(x[k], k, isCost)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: 10, fontWeight: 700 }}>
            {unit === null ? <span className="neg">חסרה עלות למוצר, אי אפשר לחשב רווח</span>
              : coupon.profit < 0 ? <span className="neg">⚠️ בקופון {pct}% יש הפסד של {ils(-coupon.profit)}</span>
              : <span className="pos">✓ בקופון {pct}% נשאר רווח של {ils(coupon.profit)}</span>}
            {unit !== null && <div className="cmp-sub">{max < 0 ? 'גם בלי קופון המוצר בהפסד' : `קופון מקסימלי בלי להפסיד: ${max}%`}</div>}
          </div>
        </>
      )}
    </div>
  )
}

export default function SwapCalc() {
  const [tab, setTab] = useState('swap')
  const [products, setProducts] = useState(null)
  const [error, setError] = useState('')
  const [order, setOrder] = useState(null)
  const [ordered, setOrdered] = useState(() => [newRow()]) // ידני: מה הוזמן
  const [rows, setRows] = useState(() => [newRow()])       // מה נשלח במקום
  const [extra, setExtra] = useState('')                   // תוספת מהלקוח (או זיכוי במינוס)
  const [active, setActive] = useState(null)               // השורה שמציגים לה הצעות
  const [category, setCategory] = useState('')
  const [range, setRange] = useState('20')
  const [inStock, setInStock] = useState(true)
  const [noLoss, setNoLoss] = useState(false)

  useEffect(() => {
    Promise.all([
      supabase.from('products').select('id, name, sku, image_url, price, cost_with_vat, extra_expenses, category, subcategory, wc_categories, wc_product_id, wc_parent_id, wc_type, status, wc_removed_at').order('name'),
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
        costWithVat: Number(x.cost_with_vat) || 0, extra: Number(x.extra_expenses) || 0,
        category: x.category, subcategory: x.subcategory, wc_categories: x.wc_categories,
        active: x.status === 'פעיל' && !x.wc_removed_at,
      })))
    })
  }, [])

  // המוצר המקורי של שורת הזמנה: שם, תמונה ועלות כפי שהם בהזמנה
  const origItem = l => {
    const p = products.find(x => x.id === l.product_id)
    return { ...(p || { id: l.product_id || l.id, stock: 0, price: 0, category: '', subcategory: '' }), orig: true,
      name: nameOf(l), sku: p?.sku || l.sku || '', image: l.products?.image_url,
      costWithVat: unitCostAtSale(l), extra: Number(l.products?.extra_expenses) || 0 }
  }
  const liveLines = o => o.lines.filter(l => !l.not_supplied)
  // כמה הלקוח שילם ליחידה על השורה (בהזמנה), להצעות לפי מחיר
  const paidUnit = l => r2((Number(l.total_amount) || 0) / (Number(l.quantity) || 1))

  function pickOrder(o) {
    setOrder(o); setExtra(''); setActive(null); setOrdered([newRow()])
    // מה שנשלח מתחיל כהעתק של ההזמנה, ומשם מחליפים / מוסיפים / מסירים
    setRows(o ? liveLines(o).map(l => newRow({ product: origItem(l), qty: Number(l.quantity) || 1, line: l })) : [newRow()])
  }

  const patch = (set, key, p) => set(list => list.map(r => r.key === key ? { ...r, ...p } : r))

  // מה הוזמן, כהזמנה לחישוב: ההזמנה עצמה, או מה שהוזן ידנית (בלי משלוח)
  const base = useMemo(() => {
    if (order) return order
    const lines = ordered.filter(r => r.product && Number(r.qty) > 0).map(r => ({
      id: r.key, product_id: r.product.id, quantity: Number(r.qty), total_amount: r2((Number(r.paid) || 0) * Number(r.qty)), cost_at_sale: null,
      products: { name: r.product.name, cost_with_vat: r.product.costWithVat, extra_expenses: r.product.extra },
    }))
    return lines.length ? { lines } : null
  }, [order, ordered])
  const now = base ? calcOrder(base) : null
  const hasNew = !!order || rows.some(r => r.product)
  const after = base && hasNew ? simulate(base, rows, extra) : null
  const diff = after && now.profit !== null && after.profit !== null ? r2(after.profit - now.profit) : null
  // כמה הלקוח צריך להוסיף (כולל מע״מ) כדי לכסות הפרש רווח
  const toCharge = d => Math.ceil(d / (1 / (1 + VAT_RATE) - CLEARING_RATE))

  // הצעות לשורה שנבחרה: קרובות למה ששולם על המוצר שמוחלף
  const target = rows.find(r => r.key === active)
  const refLine = target?.line || (order && liveLines(order)[0])
  const refPrice = order ? (refLine ? paidUnit(refLine) : 0) : Number((ordered[rows.findIndex(r => r.key === active)] || ordered[0])?.paid) || 0
  const options = useMemo(() => categoryOptions(products || []), [products])
  const suggestions = !target || !base ? [] : (products || [])
    .filter(p => p.active && p.price > 0 && inCategory(p, category) && !(target.product?.orig && p.id === target.product.id))
    .filter(p => !inStock || p.stock > 0)
    .filter(p => !range || !(refPrice > 0) || Math.abs(p.price - refPrice) <= refPrice * Number(range) / 100)
    .sort((a, b) => Math.abs(a.price - refPrice) - Math.abs(b.price - refPrice))
    .map(p => ({ ...p, result: simulate(base, rows.map(r => r.key === active ? { ...r, product: p } : r), extra) }))
    .filter(p => !noLoss || (p.result.profit !== null && now.profit !== null && p.result.profit >= now.profit))

  function suggest(row) {
    const i = rows.findIndex(r => r.key === row.key)
    const src = row.line ? products.find(p => p.id === row.line.product_id) : order ? products.find(p => p.id === liveLines(order)[0]?.product_id) : (ordered[i] || ordered[0])?.product
    setActive(row.key); setCategory(src?.subcategory || src?.category || '')
  }

  if (products === null) return <div className="loading">טוען מוצרים...</div>

  const gifts = order ? giveawayLineIds(order.lines) : new Set()
  const money = (v, sign = '') => v === null ? '—' : `${v ? sign : ''}${ils(v)}`
  // שורות הטבלה: [כותרת, שדה מ-calcOrder, האם עלות (עלייה = רע)]
  const SUMMARY = [
    ['הלקוח שילם (כולל מע״מ)', 'paid', false],
    ['מוצרים, ללא מע״מ', 'saleNoVat', false],
    ['משלוח ששילם, ללא מע״מ', 'shippingNoVat', false],
    ['עלות קנייה, ללא מע״מ', 'cost', true],
    ['עלות המשלוח שלנו', 'shipCost', true],
    ['עמלת סליקה', 'fee', true],
    ['רווח, ללא מע״מ', 'profit', false],
  ]

  return (
    <div>
      <div className="module-head"><h2>🔁 מחשבון החלפות וקופונים</h2></div>
      <div className="cmp-tabs">
        <button type="button" className={tab === 'swap' ? 'on' : ''} onClick={() => setTab('swap')}>🔁 החלפת מוצרים</button>
        <button type="button" className={tab === 'coupon' ? 'on' : ''} onClick={() => setTab('coupon')}>🏷️ חישוב קופון</button>
      </div>
      {error && <div className="err-inline">{error}</div>}
      {/* שתי הלשוניות נשארות טעונות, כדי שמעבר ביניהן לא ימחק את מה שהוזן */}
      <div hidden={tab !== 'coupon'}><CouponCalc products={products} /></div>
      <div hidden={tab !== 'swap'}>
      <div className="cmp-sub" style={{ marginBottom: 14 }}>
        הדמיה בלבד: שום דבר לא נשמר ולא משתנה. בוחרים הזמנה (או מזינים ידנית), מחליפים, מוסיפים או מסירים מוצרים, ורואים מה קורה לרווח.
      </div>

      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'flex-start', marginBottom: 16 }}>
        <div className="summary-card" style={{ display: 'block', flex: '1 1 380px', maxWidth: 620 }}>
          <b>מה הוזמן</b>
          <div style={{ marginTop: 8 }}><OrderPicker picked={order} onPick={pickOrder} /></div>
          {order ? (
            <table className="data-table">
              <thead><tr><th>מוצר</th><th>כמות</th><th>שילם</th><th>קנייה (ללא מע״מ)</th></tr></thead>
              <tbody>
                {liveLines(order).map(l => {
                  const c = lineCost(l)
                  return (
                    <tr key={l.id} style={{ cursor: 'default' }}>
                      <td><div className="line-cell mid"><ProductImg small src={l.products?.image_url} /><span>{nameOf(l)}{gifts.has(l.id) && <div className="cmp-sub">🎁 ללא חיוב, לא נספר ברווח</div>}</span></div></td>
                      <td>{l.quantity}</td>
                      <td>{ils(Number(l.total_amount) || 0)}</td>
                      <td>{c === null ? <span className="neg">חסרה עלות</span> : ils(c)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <>
              {ordered.map(r => (
                <div key={r.key} className="swap-row">
                  <ProductPick products={products} product={r.product} onPick={p => patch(setOrdered, r.key, { product: p, paid: p ? String(p.price || '') : '' })} />
                  <div className="swap-nums">
                    <label>כמות<input type="number" min="1" value={r.qty} onChange={e => patch(setOrdered, r.key, { qty: e.target.value })} /></label>
                    <label>שילם ליחידה (כולל מע״מ)<input type="number" min="0" step="0.01" value={r.paid} onChange={e => patch(setOrdered, r.key, { paid: e.target.value })} /></label>
                    {ordered.length > 1 && <button type="button" className="cmp-tool" onClick={() => setOrdered(l => l.filter(x => x.key !== r.key))}>✕ הסר</button>}
                  </div>
                </div>
              ))}
              <button type="button" className="btn-add" onClick={() => setOrdered(l => [...l, newRow()])}>+ מוצר</button>
            </>
          )}
        </div>

        <div className="summary-card" style={{ display: 'block', flex: '1 1 380px', maxWidth: 620 }}>
          <b>מה נשלח במקום</b>
          {rows.map(r => {
            const cost = r.product && unitCost(r.product)
            return (
              <div key={r.key} className={`swap-row${r.key === active ? ' on' : ''}`}>
                <ProductPick products={products} product={r.product} onPick={p => patch(setRows, r.key, { product: p })}
                  note={r.product && <>{r.product.orig ? 'כמו בהזמנה · ' : `מחיר באתר ${ils(r.product.price)} · מלאי ${r.product.stock} · `}קנייה ליחידה {cost === null ? <span className="neg">חסרה</span> : ils(cost)}</>} />
                <div className="swap-nums">
                  <label>כמות<input type="number" min="1" value={r.qty} onChange={e => patch(setRows, r.key, { qty: e.target.value })} /></label>
                  {r.line && !r.product?.orig && <button type="button" className="cmp-tool" onClick={() => patch(setRows, r.key, { product: origItem(r.line) })}>↺ החזר מקורי</button>}
                  <button type="button" className="cmp-tool" disabled={!base} title={base ? undefined : 'קודם בוחרים מה הוזמן'} onClick={() => suggest(r)}>💡 הצעות</button>
                  <button type="button" className="cmp-tool" onClick={() => { setRows(l => l.filter(x => x.key !== r.key)); if (active === r.key) setActive(null) }}>✕ הסר</button>
                </div>
              </div>
            )
          })}
          <button type="button" className="btn-add" onClick={() => setRows(l => [...l, newRow()])}>+ מוצר</button>
          <div className="field" style={{ marginTop: 10 }}>
            <label>תוספת שהלקוח ישלם (₪, כולל מע״מ; זיכוי ללקוח: במינוס)</label>
            <input type="number" step="1" value={extra} onChange={e => setExtra(e.target.value)} placeholder="0" />
          </div>
        </div>
      </div>

      {now && (
        <div className="summary-card" style={{ display: 'block', maxWidth: 720, marginBottom: 16 }}>
          <table className="data-table">
            <thead><tr><th /><th>עכשיו (מה שהוזמן)</th><th>אחרי ההחלפה</th><th>הפרש</th></tr></thead>
            <tbody>
              {SUMMARY.map(([label, k, isCost]) => {
                const a = now[k], b = after ? after[k] : null, d = a !== null && b !== null ? r2(b - a) : null
                const main = k === 'profit'
                return (
                  <tr key={k} style={{ cursor: 'default', fontWeight: main ? 700 : 400 }}>
                    <td>{label}</td>
                    <td className={main && a !== null ? cls(a) : undefined}>{money(a, isCost ? '−' : '')}</td>
                    <td className={main && b !== null ? cls(b) : undefined}>{money(b, isCost ? '−' : '')}</td>
                    <td>{d ? <span className={cls(isCost ? -d : d)}>{signed(d)}</span> : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div style={{ marginTop: 10, fontWeight: 700 }}>
            {now.missing.length > 0 && <div className="neg">חסרה עלות למוצר שהוזמן: {now.missing.join(', ')}</div>}
            {after?.missing.length > 0 && <div className="neg">חסרה עלות למוצר החדש: {after.missing.join(', ')}</div>}
            {after && after.profit !== null && (after.profit < 0
              ? <span className="neg">⚠️ הפסד של {ils(-after.profit)}. כדי לא להפסיד הלקוח צריך להוסיף {ils(toCharge(-after.profit))}</span>
              : diff === null ? <span className="pos">אחרי ההחלפה נשאר רווח של {ils(after.profit)}</span>
              : diff >= 0 ? <span className="pos">✓ אפשר להחליף: {diff > 0 ? `הרווח עולה ב-${ils(diff)}` : 'אותו רווח'}</span>
              : <span>עדיין ברווח, אבל {ils(-diff)} פחות. לאותו רווח הלקוח צריך להוסיף {ils(toCharge(-diff))}</span>)}
          </div>
        </div>
      )}

      {target && base && (
        <>
          <div className="modal-title-row" style={{ justifyContent: 'flex-start' }}>
            <h3 style={{ margin: 0 }}>הצעות להחלפה{target.product ? ` במקום ${target.product.name}` : ''}</h3>
            <button type="button" className="link-btn" onClick={() => setActive(null)}>סגירה</button>
          </div>
          <div style={{ display: 'flex', gap: 10, margin: '8px 0 10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select value={category} onChange={e => setCategory(e.target.value)}>
              <option value="">כל הקטגוריות</option>
              <optgroup label="קטגוריות">{options.roots.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
              <optgroup label="תתי קטגוריות">{options.subs.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
            </select>
            <select value={range} onChange={e => setRange(e.target.value)}>
              {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="cmp-check"><input type="checkbox" checked={inStock} onChange={e => setInStock(e.target.checked)} />רק מה שיש במלאי</label>
            <label className="cmp-check"><input type="checkbox" checked={noLoss} disabled={now.profit === null} onChange={e => setNoLoss(e.target.checked)} />רק בלי לרדת ברווח</label>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>מוצר</th><th>מק״ט</th><th>מלאי</th><th>מחיר באתר</th><th>קנייה (ללא מע״מ)</th><th>רווח אם בוחרים</th><th>לעומת עכשיו</th></tr></thead>
              <tbody>
                {suggestions.length === 0 && <tr><td className="empty-col" colSpan={7}>אין הצעות לפי הסינון. אפשר להרחיב את טווח המחיר או את הקטגוריה, או לבטל את "רק מה שיש במלאי"</td></tr>}
                {suggestions.slice(0, 60).map(p => {
                  const profit = p.result.profit, d = profit !== null && now.profit !== null ? r2(profit - now.profit) : null
                  return (
                    <tr key={p.id} title="לחיצה בוחרת את המוצר" onClick={() => { patch(setRows, active, { product: p }); setActive(null); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>
                      <td><div className="line-cell mid"><ProductImg small src={p.image} /><span>{p.name}</span></div></td>
                      <td>{p.sku || '—'}</td>
                      <td>{p.stock}</td>
                      <td>{ils(p.price)}</td>
                      <td>{unitCost(p) === null ? 'אין' : ils(unitCost(p))}</td>
                      <td>{profit === null ? '—' : <b className={cls(profit)}>{ils(profit)}</b>}</td>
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
    </div>
  )
}
