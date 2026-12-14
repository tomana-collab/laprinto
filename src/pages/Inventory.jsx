import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabaseClient'
import ProductImg from '../components/ProductImg'
import { useNav } from '../contexts/NavContext'
import { useSort, sortRows, SortTh } from '../lib/sort'
import { useLiveReload } from '../lib/useLive'
import ExportButtons from '../components/ExportButtons'
import { buildLots, shelfCost, openingForCount } from '../lib/stockValue'
import LiveStatus from '../components/LiveStatus'
import SimpleStock from '../components/SimpleStock'
import Writeoffs from '../components/Writeoffs'
import SupplierReturns from '../components/SupplierReturns'
import Wholesale from '../components/Wholesale'
import Promos, { loadPromos } from '../components/Promos'
import StockOut from '../components/StockOut'
import { inCategory, categoryOptions } from '../lib/category'

const num = n => (Number(n) || 0).toLocaleString('he-IL', { maximumFractionDigits: 2 })

// מצב מלאי: מלאי = מה שנקלט פחות כל ההזמנות (גם פתוחות): הזמנה פתוחה מחזיקה מלאי. מלאי שלילי = חוסר.
// physical = מה שיש פיזית במחסן לפני ההזמנות הפתוחות (stock + reserved). אם ההזמנות הפתוחות גדולות ממנו — חסר, ואז צריך להשלים מהספק.
const shortage = r => Math.max(0, r.open_orders - Math.max(0, r.physical))   // הוזמן ואין במלאי
const needToOrder = r => Math.max(0, shortage(r) - r.incoming)                // חסר שעדיין לא הוזמן מהספק
const LOW_STOCK = 2 // מלאי נמוך = פחות מ-2 יחידות
function status(r) {
  if (shortage(r) > 0 && needToOrder(r) === 0) return { key: 'incoming', text: `חסר ${num(shortage(r))} להזמנות פתוחות — הוזמן, בהמתנה לאספקה`, cls: 'pos' }
  if (shortage(r) > 0) return { key: 'order', text: `חסר ${num(needToOrder(r))} — להזמין מהספק`, cls: 'neg' }
  // מוצר שאף פעם לא נקלט למלאי לא "אזל" — פשוט לא נקלט
  if (r.stock <= 0) return r.opening > 0 || r.received > 0 ? { key: 'out', text: 'אזל', cls: 'neg' } : { key: 'none', text: 'לא נקלט', cls: '' }
  // מלאי נמוך: פחות מ-2 יחידות (LOW_STOCK), או עד המינימום שהוגדר למוצר אם הוגדר
  if (r.stock < LOW_STOCK || (r.stock_min > 0 && r.stock <= r.stock_min)) return { key: 'low', text: 'מלאי נמוך', cls: 'neg' }
  return { key: 'ok', text: 'במלאי', cls: 'pos' }
}

export default function Inventory() {
  const { openRecord } = useNav()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('instock')
  const [writeoffUnits, setWriteoffUnits] = useState(null) // יחידות שנרשמו כפחת
  const [takenUnits, setTakenUnits] = useState(null) // יחידות שנלקחו בעלות
  const [wholesaleUnits, setWholesaleUnits] = useState(null) // יחידות שנמכרו לסיטונאות
  const [returnUnits, setReturnUnits] = useState(null) // יחידות שהוחזרו לספק
  const [promoUnits, setPromoUnits] = useState(null) // יחידות שניתנו כקד״מ
  const [out, setOut] = useState(null) // הוצאה מהמלאי: { product } או {} = בוחרים מוצר בחלון
  const [version, setVersion] = useState(0) // מתקדם אחרי הוצאה, כדי שהרשימות ייטענו מחדש
  const [buyers, setBuyers] = useState([]) // סוחרים קיימים, להשלמה אוטומטית
  const [allCount, setAllCount] = useState(null) // מוצרים בחלון "כל המוצרים"
  const [simpleCount, setSimpleCount] = useState(null) // מספר המוצרים בחלון "במלאי" (חישוב פשוט לפי מק"ט)
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [countMode, setCountMode] = useState(false) // ספירת מלאי מרוכזת
  const [counts, setCounts] = useState({}) // id -> כמות בפועל שהוזנה
  const [savingCount, setSavingCount] = useState(false)
  const [sort, onSort] = useSort({ key: 'sold_total', dir: 'desc' }) // ברירת מחדל: הנמכרים ביותר למעלה
  const [counting, setCounting] = useState(null) // שורה לספירת מלאי

  async function load() {
    setError('')
    const [p, s, ri, mg] = await Promise.all([
      supabase.from('products').select('id, name, sku, image_url, category, subcategory, wc_categories, cost_after_discount, price, opening_stock, stock_min, wc_product_id, wc_parent_id, suppliers(name)').order('name'),
      supabase.from('product_stock').select('*'),
      supabase.from('stock_receipt_items').select('product_id, quantity, unit_cost, discount_percent, stock_receipts(status, doc_date, created_at)'),
      supabase.from('product_merges').select('from_product_id'), // מוצרים שאוחדו למוצר אחר: לא מוצגים, הכמויות שלהם נספרות במוצר שאליו אוחדו
    ])
    const err = [p, s, ri].find(x => x.error)
    if (err) { setError(err.error.message); setRows([]); return }
    const st = new Map(s.data.map(x => [x.product_id, x]))
    // עלות ממוצעת ליחידה מהתעודות שסופקו (אחרי הנחה) — משמשת כשלא הוזנה עלות במוצר עצמו
    const rc = new Map()
    for (const i of ri.data) {
      if ((i.stock_receipts?.status || 'סופק') !== 'סופק') continue
      const net = (Number(i.unit_cost) || 0) * (1 - (Number(i.discount_percent) || 0) / 100)
      const q = Number(i.quantity) || 0
      const cur = rc.get(i.product_id) || { qty: 0, sum: 0 }
      cur.qty += q; cur.sum += q * net
      rc.set(i.product_id, cur)
    }
    const lots = buildLots(ri.data) // תעודות קליטה לכל מוצר, לשווי הסחורה שבמלאי לפי מה ששולם בפועל
    const parents = new Set(p.data.map(x => x.wc_parent_id).filter(Boolean)) // מוצרים ראשיים שפוצלו לוריאציות
    const merged = new Set((mg.data || []).map(x => x.from_product_id))
    setRows(p.data.filter(pr => !parents.has(pr.wc_product_id) && !merged.has(pr.id)).map(pr => {
      const x = st.get(pr.id) || {}
      const physical = (Number(x.stock) || 0) + (Number(x.reserved) || 0)
      const fallback = Number(pr.cost_after_discount) || (rc.get(pr.id)?.qty ? rc.get(pr.id).sum / rc.get(pr.id).qty : 0)
      const shelf_cost = shelfCost(lots.get(pr.id), physical, fallback) // עלות היחידות שעל המדף לפי התעודות (הנקלטות האחרונות)
      return { ...pr, shelf_cost, shelf_unit_cost: physical > 0 ? shelf_cost / physical : fallback, opening: Number(x.opening) || 0, received: Number(x.received) || 0, sold: Number(x.sold) || 0, stock: Number(x.stock) || 0, reserved: Number(x.reserved) || 0, physical: (Number(x.stock) || 0) + (Number(x.reserved) || 0), incoming: Number(x.incoming) || 0, sold_total: Number(x.sold_total) || 0, writeoff: Number(x.writeoff) || 0, open_orders: Number(x.open_orders) || 0, stock_min: Number(pr.stock_min) || 0, unit_cost: Number(pr.cost_after_discount) || (rc.get(pr.id)?.qty ? rc.get(pr.id).sum / rc.get(pr.id).qty : 0), unit_price: Number(pr.price) || 0 }
    }))
  }
  useEffect(() => { load() }, [])
  // המסך חי: מתעדכן מיד כשנקלטת תעודה / מגיעה הזמנה / משתנה מוצר, וגם בחזרה ללשונית וכל דקה
  const liveState = useLiveReload(load, ['stock_receipts', 'stock_receipt_items', 'orders', 'products', 'stock_writeoffs'])
  // מספר היחידות על הלשוניות, גם לפני שפותחים אותן
  async function loadUnits() {
    const [w, promos] = await Promise.all([supabase.from('stock_writeoffs').select('kind, quantity, sold_to'), loadPromos().catch(() => null)])
    const units = list => (list || []).reduce((a, x) => a + Number(x.quantity), 0)
    if (!w.error) {
      setWriteoffUnits(units(w.data.filter(x => x.kind === 'פחת'))); setTakenUnits(units(w.data.filter(x => x.kind === 'נלקח בעלות'))); setWholesaleUnits(units(w.data.filter(x => x.kind === 'נמכר לסיטונאות'))); setReturnUnits(units(w.data.filter(x => x.kind === 'הוחזר לספק')))
      setBuyers([...new Set(w.data.filter(x => x.kind === 'נמכר לסיטונאות').map(x => x.sold_to).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he')))
    }
    if (promos) setPromoUnits(promos.reduce((a, r) => a + r.qty, 0))
  }
  useEffect(() => { loadUnits() }, [])
  const changed = () => { load(); loadUnits() }

  // ספירת מלאי: המשתמש מזין כמה יש בפועל, ואנחנו מחשבים מלאי פתיחה כך שהמלאי הנוכחי יתאים
  async function saveCount(row, actual, min) {
    // הספירה היא מה שיש פיזית במחסן; הזמנות פתוחות שמורות (reserved) יורדות ממנו בתצוגה
    const opening = openingForCount(row, actual)
    const { error: e } = await supabase.from('products').update({ opening_stock: opening, stock_min: Number(min) || 0 }).eq('id', row.id)
    if (e) { setError(e.message); return }
    setCounting(null); load()
  }

  // שמירת ספירה מרוכזת: לכל מוצר שהוזנה לו כמות שונה מהמלאי הנוכחי מחשבים מלאי פתיחה חדש
  async function saveCounts() {
    const changed = (rows || []).filter(r => counts[r.id] !== undefined && counts[r.id] !== '' && Number(counts[r.id]) !== r.physical)
    if (changed.length === 0) { setCountMode(false); setCounts({}); return }
    if (!window.confirm(`לעדכן את המלאי של ${changed.length} מוצרים לפי הספירה?`)) return
    setSavingCount(true)
    const results = await Promise.all(changed.map(r =>
      supabase.from('products').update({ opening_stock: openingForCount(r, counts[r.id]) }).eq('id', r.id)))
    setSavingCount(false)
    const failed = results.find(x => x.error)
    if (failed) { setError(failed.error.message); return }
    setCountMode(false); setCounts({}); load()
  }

  // כפתורי סינון מהיר. המלאי מציג רק מה שיש במחסן: נקלט ועוד לא נמכר (מלאי חיובי). בלי מינוסים ובלי מוצרים שלא נקלטו.
  // מוצרים שחסרים להזמנות — בעמוד "השלמת מוצרים"
  const FILTERS = [
    { key: 'instock', label: 'במלאי', test: r => r.stock > 0 },
    { key: 'all', label: 'כל המוצרים', test: () => false },
    { key: 'unsold', label: 'במלאי, אף פעם לא נמכר', test: r => r.stock > 0 && r.sold_total === 0 },
    { key: 'low', label: 'מלאי נמוך (פחות מ-2)', test: r => r.stock > 0 && status(r).key === 'low' },
    { key: 'writeoff', label: 'פחת', test: () => false },
    { key: 'promo', label: 'קד״מ', test: () => false },
    { key: 'taken', label: 'נלקח בעלות', test: () => false },
    { key: 'wholesale', label: 'נמכר לסיטונאות', test: () => false },
    { key: 'returns', label: 'הוחזר לספק', test: () => false },
  ]
  // קטגוריה וחיפוש חלים על הכול, כך שגם המספרים על הכפתורים מתעדכנים
  const base = useMemo(() => (rows || []).filter(r => {
    if (!inCategory(r, category)) return false
    const t = q.trim().toLowerCase()
    return !t || r.name.toLowerCase().includes(t) || (r.sku || '').toLowerCase().includes(t)
  }), [rows, q, category])
  const activeTest = FILTERS.find(f => f.key === filter)?.test || (() => true)
  // בספירת מלאי מוצגים כל המוצרים, כדי שאפשר יהיה להזין כמות גם למוצר שעוד לא נקלט בתעודה
  const shown = countMode ? base : base.filter(activeTest)

  if (rows === null) return <div className="loading">טוען מלאי...</div>


  return (
    <div>
      <div className="module-head">
        <h2>📦 מלאי <LiveStatus {...liveState} onRefresh={liveState.refresh} /></h2>
        <div style={{ display: 'flex', gap: 8 }}>
          {countMode && <button className="btn-add" onClick={() => { setCountMode(false); setCounts({}) }}>ביטול</button>}
          {!countMode && <button className="btn-add" onClick={() => setOut({})}>➖ הוצאה מהמלאי</button>}
          <button className="btn-add" disabled={savingCount} onClick={() => countMode ? saveCounts() : setCountMode(true)}>
            {countMode ? (savingCount ? 'שומר...' : 'שמירת ספירה') : '📝 ספירת מלאי'}
          </button>
        </div>
      </div>
      {countMode && <div className="summary-row" style={{ padding: '8px 12px', display: 'block' }}>
        מצב ספירה: הזן בעמודה "ספירה בפועל" כמה יש לך במחסן. מוצר שלא תזין לו כמות לא ישתנה. אפשר לסנן לפי קטגוריה (למשל סביבונים) ואז לשמור.
      </div>}
      {error && <div className="err-inline">{error}</div>}


      <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
        <input type="text" placeholder="חיפוש שם / מק״ט" value={q} onChange={e => setQ(e.target.value)} />
        <ExportButtons name="melai" title="מלאי" getData={() => {
          const list = sortRows(shown, {
            name: r => r.name, sku: r => r.sku || '', supplier: r => r.suppliers?.name || '',
            received: r => r.received, sold_total: r => r.sold_total,
            sold: r => r.sold, incoming: r => r.incoming, stock: r => r.stock, status: r => status(r).text, price: r => r.unit_price,
          }, sort)
          const r2 = n => Math.round(n * 100) / 100
          return {
            headers: ['מוצר', 'מק״ט', 'קטגוריה', 'ספק', 'נקלט', 'נמכר (סה״כ הזמנות)', 'ירד מהמלאי', 'בהמתנה לאספקה', 'שמור להזמנות פתוחות', 'מלאי נוכחי', 'עלות ליחידה', 'שווי בעלות', 'מחיר באתר', 'מצב'],
            rows: list.map(r => [r.name, r.sku || '', r.category || '', r.suppliers?.name || '', r.received, r.sold_total, r.sold, r.incoming || 0, r.reserved || 0, r.stock,
              r.physical > 0 && r.shelf_unit_cost ? r2(r.shelf_unit_cost) : '', r.physical > 0 ? r2(r.shelf_cost) : '', r.unit_price || '', status(r).text]),
          }
        }} />
        {/* קטגוריות ראשיות ותתי קטגוריות. בחירה בשם כוללת כל מוצר ששייך לקטגוריה הזו באתר */}
        <select value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">כל הקטגוריות</option>
          {(() => { const { roots, subs } = categoryOptions(rows); return <>
            <optgroup label="קטגוריות">{roots.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
            <optgroup label="תתי קטגוריות">{subs.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
          </> })()}
        </select>

      </div>

      <div className="status-filter">
        {FILTERS.map(f => (
          <button key={f.key} className={filter === f.key ? 'active' : ''} onClick={() => setFilter(f.key)}>
            {f.label} <span style={{ opacity: 0.6 }}>({f.key === 'instock' && simpleCount !== null ? `${simpleCount} יח׳` : f.key === 'all' ? (allCount ?? '…') : f.key === 'writeoff' ? `${writeoffUnits ?? '…'} יח׳` : f.key === 'promo' ? `${promoUnits ?? '…'} יח׳` : f.key === 'taken' ? `${takenUnits ?? '…'} יח׳` : f.key === 'wholesale' ? `${wholesaleUnits ?? '…'} יח׳` : f.key === 'returns' ? `${returnUnits ?? '…'} יח׳` : base.filter(f.test).length})</span>
          </button>
        ))}
      </div>

      {filter === 'writeoff' && !countMode ? <Writeoffs key="writeoff" onCount={setWriteoffUnits} onChanged={changed} /> : filter === 'taken' && !countMode ? <Writeoffs key="taken" kind="נלקח בעלות" onCount={setTakenUnits} onChanged={changed} />
        : filter === 'returns' && !countMode ? <SupplierReturns q={q} onCount={setReturnUnits} onChanged={changed} />
        : filter === 'promo' && !countMode ? <Promos onCount={setPromoUnits} onChanged={changed} />
        : filter === 'wholesale' && !countMode ? <Wholesale onCount={setWholesaleUnits} onChanged={changed} /> : filter === 'instock' && !countMode ? <SimpleStock key={`in${version}`} onOut={product => setOut({ product })} q={q} category={category} onCount={(n, units) => setSimpleCount(units)} />
        : filter === 'all' && !countMode ? <SimpleStock key={`all${version}`} all onOut={product => setOut({ product })} q={q} category={category} onCount={n => setAllCount(n)} /> : (
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <SortTh k="name" sort={sort} onSort={onSort}>מוצר</SortTh>
              <SortTh k="stock" sort={sort} onSort={onSort}>מלאי נוכחי</SortTh>
              <SortTh k="sold_total" sort={sort} onSort={onSort}>נמכר (סה״כ הזמנות)</SortTh>
              <SortTh k="received" sort={sort} onSort={onSort}>נקלט</SortTh>
              <SortTh k="sku" sort={sort} onSort={onSort}>מק״ט</SortTh>
              <SortTh k="supplier" sort={sort} onSort={onSort}>ספק</SortTh>
              <SortTh k="sold" sort={sort} onSort={onSort}>ירד מהמלאי</SortTh>
              <SortTh k="incoming" sort={sort} onSort={onSort}>בהמתנה לאספקה</SortTh>
              <th title="יחידות שמורות להזמנות פתוחות (עוד בלי סטטוס טיפול). הן כבר יורדות מהמלאי הנוכחי">שמור להזמנות פתוחות</th>
              <th title="לפי מה ששולם בתעודות הקליטה, לפני מע״מ ואחרי הנחת ספק">עלות ליחידה</th>
              <th title="עלות כל היחידות שעל המדף (כולל השמורות להזמנות)">שווי בעלות</th>
              <SortTh k="price" sort={sort} onSort={onSort} title="מחיר המכירה ליחידה באתר, כולל מע״מ">מחיר באתר</SortTh>
              <SortTh k="status" sort={sort} onSort={onSort}>מצב</SortTh>
              {countMode ? <th>ספירה בפועל</th> : <th></th>}
            </tr>
            {/* שורת סיכום מעל כל עמודה — לפי מה שמוצג */}
            <tr className="totals-row">
              <td>סה״כ · {shown.length} מוצרים</td>
              <td>{num(shown.filter(r => r.stock > 0).reduce((a, r) => a + r.stock, 0))}</td>
              <td>{num(shown.reduce((a, r) => a + r.sold_total, 0))}</td>
              <td>{num(shown.reduce((a, r) => a + r.received, 0))}</td>
              <td></td><td></td>
              <td>{num(shown.reduce((a, r) => a + r.sold, 0))}</td>
              <td>{num(shown.reduce((a, r) => a + r.incoming, 0)) || ''}</td>
              <td>{num(shown.reduce((a, r) => a + r.reserved, 0)) || ''}</td>
              <td></td>
              <td>₪{num(Math.round(shown.filter(r => r.physical > 0).reduce((a, r) => a + r.shelf_cost, 0)))}</td>
              <td></td>
              <td></td>
              <td></td>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td className="empty-col" colSpan={14}>אין מוצרים</td></tr>}
            {sortRows(shown, {
              name: r => r.name, sku: r => r.sku || '', supplier: r => r.suppliers?.name || '',
              received: r => r.received, sold_total: r => r.sold_total,
              sold: r => r.sold, incoming: r => r.incoming, stock: r => r.stock, status: r => status(r).text, price: r => r.unit_price,
            }, sort).map(r => {
              const s = status(r)
              return (
                <tr key={r.id} onClick={countMode ? undefined : () => setCounting(r)} style={countMode ? { cursor: 'default' } : undefined}>
                  <td><div className="line-cell mid"><ProductImg src={r.image_url} /><a href="#" onClick={e => { e.preventDefault(); e.stopPropagation(); openRecord('products', r.id) }}>{r.name}</a></div></td>
                  <td><b className={s.cls}>{num(r.stock)}</b></td>
                  <td><b>{num(r.sold_total)}</b></td>
                  <td>{num(r.received)}</td>
                  <td>{r.sku || '—'}</td>
                  <td>{r.suppliers?.name || '—'}</td>
                  <td>{num(r.sold)}</td>
                  <td>{r.incoming ? num(r.incoming) : '—'}</td>
                  <td>{r.reserved ? num(r.reserved) : '—'}</td>
                  <td>{r.physical > 0 && r.shelf_unit_cost ? `₪${num(Math.round(r.shelf_unit_cost * 100) / 100)}` : '—'}</td>
                  <td>{r.physical > 0 ? `₪${num(Math.round(r.shelf_cost))}` : '—'}</td>
                  <td>{r.unit_price ? `₪${num(r.unit_price)}` : '—'}</td>
                  <td><span className={s.cls}>{s.text}</span></td>
                  {!countMode && <td onClick={e => e.stopPropagation()}>{r.stock > 0 && <button type="button" className="cmp-tool" title="פחת, קד״מ, נלקח בעלות, סיטונאות או החזרה לספק" onClick={() => setOut({ product: { product_id: r.id, name: r.name, sku: r.sku || '', stock: r.stock } })}>הוצאה מהמלאי</button>}</td>}
                  {countMode && <td><input type="number" min="0" style={{ width: 90 }} placeholder={String(r.physical)} value={counts[r.id] ?? ''} onChange={e => setCounts(c => ({ ...c, [r.id]: e.target.value }))} /></td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      )}
      <p style={{ color: 'var(--ink-soft)', fontSize: 12.5, marginTop: 10 }}>
        מלאי נוכחי = מלאי פתיחה + מה שנקלט בתעודות שסופקו − הזמנות שנקבע להן סטטוס טיפול (נקלט ובטיפול / חריטה-אריזה / יצא למשלוח / הגיע ללקוח) או שהושלמו באתר. הזמנה בלי סטטוס טיפול לא מורידה מהמלאי; חוסר מחושב מולה במסך "השלמת מוצרים". "נמכר (סה״כ הזמנות)" סופר את כל ההזמנות שבטיפול/הושלמו. לחיצה על שורה = ספירת מלאי.
      </p>

      {out && <StockOut product={out.product || null} buyers={buyers} onClose={() => setOut(null)} onSaved={() => { changed(); setVersion(v => v + 1) }} />}
      {counting && <CountModal row={counting} onCancel={() => setCounting(null)} onSave={saveCount} />}
    </div>
  )
}

function CountModal({ row, onCancel, onSave }) {
  const [actual, setActual] = useState(row.physical)
  const [min, setMin] = useState(row.stock_min || 0)
  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className="modal">
        <h2>ספירת מלאי</h2>
        <p>{row.name}{row.sku ? ` · ${row.sku}` : ''}</p>
        <div className="field"><label>כמות בפועל במחסן</label>
          <input type="number" value={actual} onChange={e => setActual(e.target.value)} /></div>
        <div className="field"><label>התראת מלאי נמוך מתחת ל־</label>
          <input type="number" min="0" value={min} onChange={e => setMin(e.target.value)} /></div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onCancel}>ביטול</button>
          <button className="btn btn-primary" onClick={() => onSave(row, actual, min)}>שמירה</button>
        </div>
      </div>
    </div>
  )
}
