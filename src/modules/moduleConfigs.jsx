import { lineStockMap, lineStockTip, engravingText } from '../lib/orders'
import ReadyButton from '../components/ReadyButton'
import ProductImg from '../components/ProductImg'
import ReplacedTag from '../components/ReplacedTag'
// כל מודול מוגדר כאן: שם טבלה ב-Supabase, השדות שלו, ועמודות הטבלה בתצוגה.
// כדי להוסיף מודול חדש בעתיד — רק מוסיפים בלוק כאן, אין צורך בקוד UI נוסף.

import { formatDate, formatDateTime, ORDER_STATUS_LABELS } from '../lib/format'
import { calcOrder, FREE_SHIP_OVER, SHIPPING_COMPANIES, noVat, getShippingCost, expenseNoVat, expenseVat } from '../lib/pricing'
import { supabase } from '../supabaseClient'
import { loadSimpleStock } from '../components/SimpleStock'
import { StockOutButton } from '../components/StockOut'

const SHOWN_ORDER_STATUSES = ['processing', 'completed']
const SHOWN_ORDER_LABELS = Object.fromEntries(SHOWN_ORDER_STATUSES.map(k => [k, ORDER_STATUS_LABELS[k]]))
// "בוצעה חריטה / אריזה" הוסר: הסימון נעשה פר מוצר (כפתור המוכן בשורת המוצר)
const HANDLING_STATUSES = ['נקלט ובטיפול', 'יצא למשלוח', 'הגיע ללקוח']

// הזמנה עם כמה מוצרים: בטבלה מוצגת שורה אחת בלבד (המוצר הראשון + "+N"), כדי שהשורות לא יתארכו.
// ריחוף מציג את כל המוצרים, ולחיצה על השורה פותחת את ההזמנה המלאה (שם כל הפריטים מופיעים בטבלה).
const lineName = l => l.products?.name || l.product_name || '—'
// עיר למשלוח: מהשדה shipping_city (מהאתר). בהזמנות שעוד לא סונכרנו מאז — מתוך הכתובת ("שם · רחוב, עיר, מיקוד")
const cityOf = row => {
  if (row.shipping_city) return row.shipping_city
  const addr = String(row.shipping_address || '').split(' · ').pop()
  const parts = addr.split(',').map(x => x.trim()).filter(x => x && !/^\d+$/.test(x))
  if (parts.length > 1) return parts[parts.length - 1]
  return parts[0] ? parts[0].split(/\s+/).pop() : ''
}
// מלאי של מוצר לפי חישוב "במלאי" (extra של מודול המוצרים)
const normSku = s => String(s || '').trim().toUpperCase()
const oneStock = (r, extra) => (r.sku ? extra.bySku.get(normSku(r.sku)) : extra.byId.get(r.id)) ?? 0
// באנדל: אין לו מלאי משלו, המלאי שלו הוא המינימום של שני הרכיבים (לפי המק"ט של כל רכיב)
const inStockOf = (r, extra) => !extra ? 0 : r.bundle_parts?.parts?.length
  ? Math.min(...r.bundle_parts.parts.map(p => oneStock({ id: p.product_id, sku: p.sku }, extra)))
  : oneStock(r, extra)
// רכיבים פנימיים של באנדל (wc_type bundle_component, לא קיימים כמוצר באתר) לא מוצגים ברשימה הראשית,
// רק בתוך החלון של הבאנדל. מחושב פעם אחת לכל טעינה של הרשימה
const bundlePartsMemo = new WeakMap()
const isHiddenBundlePart = (r, all) => {
  if (r.wc_type !== 'bundle_component') return false
  let ids = bundlePartsMemo.get(all)
  if (!ids) { ids = new Set(all.flatMap(x => (x.bundle_parts?.parts || []).map(p => p.product_id))); bundlePartsMemo.set(all, ids) }
  return ids.has(r.id)
}
// קיצור לשיטת משלוח לרשימה: איסוף עצמי / משלוח חינם / משלוח
const shipShort = m => !m ? '' : /איסוף/.test(m) ? 'איסוף עצמי' : /חינם/.test(m) ? 'משלוח חינם' : /משלוח/.test(m) ? 'משלוח' : m
// שיטות המשלוח באתר (כפי שהן מגיעות בסנכרון)
const SHIPPING_METHODS = ['משלוח עד בית הלקוח', 'משלוח חינם עד בית הלקוח', 'איסוף עצמי - ללא עלות', 'משלוח', 'משלוח חינם', 'תעריף קבוע']
// כמה מוצרים בהזמנה יסופקו בפועל (בלי שורות שסומנו "לא לספק")
const liveCount = row => row.lines.filter(l => !l.not_supplied).length
const lineLabel = l => (Number(l.quantity) > 1 ? `${lineName(l)} ×${l.quantity}` : lineName(l))
// מלאי קיים לשורת הזמנה: קודם המוצר המקושר בשורה (כולל וריאציה) כשהמק"ט שלו זהה למק"ט בשורה, ורק אחרת לפי מק"ט.
// כך וריאציה והמוצר הראשי שלה, שחולקים מק"ט, לא מתערבבים.
const stockOf = (extra, l) => {
  if (!extra) return undefined
  const pid = extra.merged?.get(l.product_id) || l.product_id
  if (pid && extra.byId.has(pid) && (!l.sku || extra.skuById.get(pid) === l.sku)) return extra.byId.get(pid)
  return l.sku && extra.bySku.has(l.sku) ? extra.bySku.get(l.sku) : extra.byId.get(l.product_id)
}
// המלאי שמוצג בהזמנה: כל עוד לא סופקה, ההזמנה עצמה לא יורדת מהמספר, רק הזמנות פתוחות שנכנסו לפניה (order_line_stock).
// הזמנה שסופקה: המלאי הפנוי כעת. short = אין מספיק להזמנה הזו
const lineStockOf = (extra, l) => {
  const q = extra?.lineStock?.get(l.id)
  if (q) return { v: q.available, short: q.available < q.needed, tip: lineStockTip(q) }
  const v = stockOf(extra, l)
  return { v, short: v < 0, tip: 'המלאי הפנוי כעת' }
}

async function toggleSupplied(l, ui) {
  const { error } = await supabase.from('orders').update({ not_supplied: !l.not_supplied }).eq('id', l.id)
  if (error) { window.alert('העדכון נכשל: ' + error.message); return }
  ui?.reload?.()
}

// פירוט הזמנה עם כמה מוצרים: מלאי קיים לכל מוצר, וכפתור לפתיחת ההזמנה
function OrderDetail({ row, nav, extra, ui }) {
  return (
    <div className="order-detail">
      <table className="data-table">
        <thead><tr><th>מוצר</th><th>מק"ט</th><th>כמות</th><th>מלאי קיים</th><th></th></tr></thead>
        <tbody>
          {/* מוצרים שהוחלפו / לא לספק בסוף הרשימה */}
          {[...row.lines].sort((x, y) => (x.not_supplied ? 1 : 0) - (y.not_supplied ? 1 : 0)).map(l => {
            const { v, short, tip } = lineStockOf(extra, l)
            return (
              <tr key={l.id} style={{ cursor: 'default' }}>
                <td className={l.has_engraving && !l.not_supplied ? 'eng-cell' : undefined}>
                  {l.product_id ? <a href="#" className={l.not_supplied ? 'ns-name' : ''} onClick={e => { e.preventDefault(); nav.openRecord('products', l.product_id) }}>{lineName(l)}</a> : <span className={l.not_supplied ? 'ns-name' : ''}>{lineName(l)}</span>}
                  {l.not_supplied && <span style={{ marginInlineStart: 8 }}><NotSupplied n={1} /></span>}
                  {l.has_engraving && <div style={{ fontSize: 12.5 }}>✒️ <b>חריטה אישית:</b> {engravingText(l.engraving)}</div>}
                </td>
                <td>{l.sku || '—'}</td>
                <td>{l.quantity}</td>
                <td>{l.not_supplied ? '—' : v === undefined ? '—' : <b className={short ? 'neg' : ''} title={tip}>{v}</b>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{!l.not_supplied && <><ReadyButton line={l} onChanged={ui?.reload} />{' '}</>}<button type="button" className="cmp-tool" title={l.not_supplied ? 'להחזיר: המוצר יסופק' : 'לא לספק את המוצר (הכסף וההזמנה לא משתנים)'} onClick={() => toggleSupplied(l, ui)}>{l.not_supplied ? '↺ יסופק' : '✕ לא לספק'}</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="order-detail-actions">
        <button type="button" className="btn-add" onClick={ui.open}>פתח הזמנה</button>
        <button type="button" className="cmp-tool" onClick={ui.close}>סגור</button>
      </div>
    </div>
  )
}

// שורה שסומנה "לא לספק": שם חתוך באדום + תווית. הכסף וההזמנה לא משתנים
const NotSupplied = ({ n }) => <span className="sup-stock sup-out_of_stock" title="מוצר שהוחלט לא לספק (לא יורד מהמלאי)">לא לספק{n > 1 ? ` ×${n}` : ''}</span>
function OneLine({ main, count, tip, bad, pen }) {
  return (
    <div className="order-cell" title={tip}>
      {pen && <span title="חריטה אישית" style={{ marginInlineEnd: 4 }}>✒️</span>}
      <span className="order-cell-main">{main}</span>
      {count > 1 && <span className={`order-more ${bad ? 'neg' : ''}`}>+{count - 1}</span>}
    </div>
  )
}

// הזמנה (לא קד"מ בלבד) שאחד המוצרים בה בלי מחיר קניה
const needsCost = row => { const c = calcOrder(row); return c.cost === null && !c.promoOnly }

export const MODULES = {
  tasks: {
    key: 'tasks',
    table: 'tasks',
    label: 'משימות',
    icon: '✓',
    statusField: 'status',
    statusOptions: ['לביצוע', 'בתהליך', 'הושלם'],
    // מביא גם את שם האחראי (team_members) דרך ה-foreign key
    selectQuery: '*, team_members(full_name)',
    fields: [
      { key: 'title', label: 'כותרת', type: 'text', required: true },
      { key: 'description', label: 'תיאור', type: 'textarea' },
      { key: 'assignee_id', label: 'אחראי', type: 'relation', relation: { table: 'team_members', labelField: 'full_name' } },
      { key: 'priority', label: 'עדיפות', type: 'select', options: ['נמוכה', 'רגילה', 'גבוהה'], default: 'רגילה' },
      { key: 'due_date', label: 'תאריך יעד', type: 'date' },
    ],
    columns: [
      { key: 'title', label: 'כותרת' },
      { key: 'assignee', label: 'אחראי', render: row => row.team_members?.full_name || '—' },
      { key: 'priority', label: 'עדיפות' },
      { key: 'created_by', label: 'נוצר על ידי', render: row => row.created_by || '—' },
      { key: 'due_date', label: 'תאריך יעד', render: row => formatDate(row.due_date) || '—' },
    ],
  },

  ideas: {
    key: 'ideas',
    table: 'ideas',
    label: 'רעיונות',
    icon: '💡',
    fields: [
      { key: 'title', label: 'כותרת', type: 'text', required: true },
      { key: 'description', label: 'תיאור', type: 'textarea' },
      { key: 'tag', label: 'תגית', type: 'text' },
    ],
    columns: [
      { key: 'title', label: 'כותרת' },
      { key: 'description', label: 'תיאור', render: row => row.description || '—' },
      { key: 'tag', label: 'תגית', render: row => row.tag || '—' },
    ],
  },

  products: {
    key: 'products',
    table: 'products',
    label: 'מוצרים',
    icon: '📦',
    statusField: 'status',
    statusOptions: ['פעיל', 'לא פעיל'], // מסונכרן מהאתר: מפורסם = פעיל
    // מביא גם את שם הספק (suppliers) דרך ה-foreign key
    // + הצעות מתחרים (לסינון "ללא השוואה": אין התאמה מאושרת אצל אף מתחרה)
    selectQuery: '*, suppliers(name), competitor_offers(review_status)',
    fields: [
      { key: 'name', label: 'שם מוצר', type: 'text', required: true },
      { key: 'sku', label: 'מק"ט — מסונכרן מהאתר', type: 'text' },
      { key: 'supplier_id', label: 'ספק', type: 'relation', relation: { table: 'suppliers', labelField: 'name' } },
      { key: 'supplier_url', label: 'קישור למוצר באתר הספק', type: 'text', link: 'צפייה במוצר אצל הספק' },
      { key: 'cost', label: 'עלות ליחידה מהספק (₪, לפני מע"מ)', type: 'number' },
      { key: 'supplier_discount_percent', label: 'הנחת ספק (%)', type: 'number', default: 0 },
      { key: 'price', label: 'מחיר מכירה באתר (₪) — מסונכרן מהאתר', type: 'number' },
      { key: 'product_url', label: 'קישור למוצר באתר', type: 'text', link: 'צפייה במוצר באתר' },
      { key: 'notes', label: 'הערות', type: 'textarea' },
    ],
    // cost_with_vat, clearing_fee, profit ו-margin_percent מחושבים אוטומטית ב-DB (generated columns)
    // ובטופס העריכה מוצג פירוט החישוב החי (src/lib/pricing.js)
    isProduct: true,
    rowFilter: (r, i, all) => !isHiddenBundlePart(r, all),
    // חילוק הטבלה לקבוצות לפי קטגוריה (מסונכרנת מהאתר)
    groupBy: { key: 'category', empty: 'ללא קטגוריה' },
    searchField: ['name', 'sku'],
    searchLabel: 'חיפוש לפי שם או מק"ט',
    filters: [
      { key: 'category', label: 'כל הקטגוריות', type: 'category' },
      // מה נשאר להשלים במוצרים (המספר בסוגריים מתעדכן לפי הנתונים)
      // ברירת מחדל: המוצרים שבחנות עצמה — מפורסמים באתר (פעיל), לא הוסרו, ובמלאי באתר (לא "אין במלאי").
      // מוצר ראשי של וריאציות לא מוצג (הוריאציות שלו מוצגות), וגם לא מוצר שלא קיים באתר
      { key: 'missing', type: 'preset', options: [
        { value: 'store', label: 'בחנות (פעילים ובמלאי באתר)', test: r => r.status === 'פעיל' && !r.wc_removed_at && ['instock', 'onbackorder'].includes(r.stock_status) },
        { value: 'all', label: 'כל המוצרים' },
        { value: 'in_stock', label: 'יש במחסן (לפי קליטות ומכירות)', test: (r, extra) => !extra || inStockOf(r, extra) > 0 },
        { value: 'no_sku', label: 'ללא מק"ט', test: r => !String(r.sku || '').trim() },
        { value: 'no_price', label: 'ללא מחיר', test: r => !(Number(r.price) > 0) },
        { value: 'no_supplier', label: 'ללא ספק', test: r => !r.supplier_id },
        { value: 'no_cost', label: 'ללא מחיר קנייה', test: r => !(Number(r.cost) > 0) },
        { value: 'no_compare', label: 'ללא השוואה למתחרים', test: r => !(r.competitor_offers || []).some(o => o.review_status === 'approved') },
      ] },
    ],
    // לחיצה על כותרת עמודה ממיינת לפיה
    sortable: true,
    // מלאי לכל מוצר (לסינון "במלאי" ולעמודת המלאי): מק"ט → יחידות במלאי, ומוצר בלי מק"ט לפי המזהה
    extraLoad: async () => {
      const rows = await loadSimpleStock().catch(() => [])
      const bySku = new Map(), byId = new Map()
      for (const r of rows) { if (r.sku) bySku.set(normSku(r.sku), r.stock); else byId.set(r.product_id, r.stock) }
      return { bySku, byId }
    },
    // כפתור "סנכרן מהאתר" — קורא ל-Edge Function sync-wc-products
    syncFunction: 'sync-wc-products',
    syncBody: { target: 'products' },
    syncNoun: 'מוצרים',
    columns: [
      // תמונת המוצר הראשית מ-WooCommerce (products.image_url) לצד השם
      { key: 'name', label: 'שם מוצר', render: row => (
        <div className="prod-cell">
          <ProductImg src={row.image_url} />
          <span>{row.name}</span>
        </div>
      ) },
      { key: 'sku', label: 'מק"ט', render: row => <>{row.sku || '—'}{row.bundle_parts?.parts?.length > 0 && <span className="bundle-badge" title={`באנדל: ${row.bundle_parts.parts.map(p => p.sku).join(' + ')}`}>🎁 באנדל</span>}{row.engraving_enabled && <span className="engrave-badge" title="חריטה אישית מופעלת למוצר באתר">✍ חריטה</span>}{Number(row.price) > FREE_SHIP_OVER && <span className="freeship-badge" title={`מחיר מעל ₪${FREE_SHIP_OVER}: הלקוח מקבל משלוח חינם, ועלות ההובלה יורדת מהרווח`}>🚚 משלוח חינם</span>}</> },
      { key: 'in_stock', label: 'במלאי', sortValue: (row, extra) => inStockOf(row, extra), render: (row, nav, extra, ui) => { const n = inStockOf(row, extra); if (row.bundle_parts?.parts?.length) return n !== 0 ? <span className={n < 0 ? 'neg' : ''} title="באנדל: המלאי הנמוך מבין שני הרכיבים">{n}</span> : '—'; return n > 0 ? <StockOutButton product={{ product_id: row.id, name: row.name, sku: row.sku || '', stock: n }} onSaved={ui?.reload} /> : n < 0 ? <span className="neg" title="נמכר יותר ממה שנקלט">{n}</span> : '—' } },
      { key: 'subcategory', label: 'תת-קטגוריה', render: row => row.subcategory || '—' },
      { key: 'supplier', label: 'ספק', render: row => row.suppliers?.name || '—', sortValue: row => row.suppliers?.name || null },
      {
        key: 'product_url',
        noSort: true,
        label: 'באתר',
        render: row => row.product_url
          ? <a href={row.product_url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>פתח</a>
          : '—',
      },
      { key: 'cost_after_discount', label: 'עלות (מחיר סופי אחרי הנחה)', render: row => Number(row.cost) > 0 ? `₪${row.cost_after_discount}` : '—' },
      { key: 'price', label: 'מחיר באתר', render: row => (
        row.sale_price != null && row.regular_price != null && row.sale_price < row.regular_price
          ? <span>₪{row.price} <s style={{ opacity: 0.55 }}>₪{row.regular_price}</s></span>
          : `₪${row.price}`
      ) },
      // רווח מיד אחרי המחיר באתר
      // רווח נטו ליחידה ללא מע״מ: מחיר באתר ללא מע״מ פחות מחיר קנייה ללא מע״מ (אחרי הנחת ספק) ועמלת סליקה. מעל 555 ₪ (משלוח חינם) יורדת גם עלות ההובלה.
      // מחושב ב-DB (profit). מוצר בלי עלות: "—" (אחרת היה נראה כאילו כל המחיר רווח)
      { key: 'profit', label: 'רווח נטו ללא מע״מ', sortValue: row => Number(row.cost) > 0 ? Number(row.profit) : -Infinity,
        render: row => Number(row.cost) > 0
          ? <span className={row.profit >= 0 ? 'pos' : 'neg'} title={`מחיר באתר ללא מע״מ ₪${noVat(row.price)} − מחיר קנייה ללא מע״מ ₪${row.cost_after_discount ?? row.cost} − עמלת סליקה ₪${row.clearing_fee}${Number(row.free_ship_cost) > 0 ? ` − הובלה ₪${row.free_ship_cost} (משלוח חינם)` : ''} (ללא מע״מ)`}><b>₪{row.profit}</b> <small className="cmp-sub">ללא מע״מ</small></span>
          : <span className="cmp-sub" title="לא הוזנה עלות למוצר">אין עלות</span> },
      { key: 'clearing_fee', label: 'עמלת סליקה (ללא מע״מ)', render: row => Number(row.cost) > 0 ? `₪${row.clearing_fee}` : '—' },
      { key: 'margin_percent', label: 'מרווח (מהמחיר ללא מע״מ)', sortValue: row => Number(row.cost) > 0 ? Number(row.margin_percent) : -Infinity, render: row => Number(row.cost) > 0 ? `${row.margin_percent}%` : '—' },
    ],
  },

  suppliers: {
    key: 'suppliers',
    table: 'suppliers',
    label: 'ספקים',
    icon: '🚚',
    fields: [
      { key: 'name', label: 'שם הספק', type: 'text', required: true },
      { key: 'contact_person', label: 'איש קשר', type: 'text' },
      { key: 'phone', label: 'טלפון', type: 'text' },
      { key: 'email', label: 'אימייל', type: 'text' },
      { key: 'products_supplied', label: 'מוצרים שמספק', type: 'text' },
      { key: 'terms', label: 'תנאי תשלום/הזמנה', type: 'textarea' },
      { key: 'notes', label: 'הערות', type: 'textarea' },
    ],
    columns: [
      { key: 'name', label: 'שם הספק' },
      { key: 'contact_person', label: 'איש קשר', render: row => row.contact_person || '—' },
      { key: 'phone', label: 'טלפון', render: row => row.phone || '—' },
      { key: 'email', label: 'אימייל', render: row => row.email || '—' },
    ],
  },

  opportunities: {
    key: 'opportunities',
    table: 'opportunities',
    label: 'הזדמנויות',
    icon: '🎯',
    statusField: 'status',
    statusOptions: ['חדש', 'בבדיקה', 'במגעים', 'סגור-הצלחה', 'סגור-נכשל'],
    fields: [
      { key: 'title', label: 'כותרת', type: 'text', required: true },
      { key: 'description', label: 'תיאור', type: 'textarea' },
      { key: 'value', label: 'שווי משוער (₪)', type: 'number' },
    ],
    columns: [
      { key: 'title', label: 'כותרת' },
      { key: 'description', label: 'תיאור', render: row => row.description || '—' },
      { key: 'value', label: 'שווי משוער', render: row => row.value ? `₪${row.value}` : '—' },
    ],
  },

  trends: {
    key: 'trends',
    table: 'trends',
    label: 'טרנדים',
    icon: '📈',
    fields: [
      { key: 'title', label: 'כותרת', type: 'text', required: true },
      { key: 'description', label: 'תיאור', type: 'textarea' },
      { key: 'source', label: 'מקור', type: 'text' },
      { key: 'link', label: 'קישור', type: 'text' },
    ],
    columns: [
      { key: 'title', label: 'כותרת' },
      { key: 'source', label: 'מקור', render: row => row.source || '—' },
      {
        key: 'link',
        label: 'קישור',
        render: row => row.link
          ? <a href={row.link} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>קישור</a>
          : '—',
      },
    ],
  },

  orders: {
    key: 'orders',
    table: 'orders',
    label: 'הזמנות',
    icon: '🧾',
    // מביא גם את המוצר (שם/קישור/עלות) ואת מי שקיבל דרך ה-foreign keys
    selectQuery: '*, products(name, image_url, product_url, wc_product_id, cost_with_vat, extra_expenses), team_members(full_name)',
    orderBy: 'order_date',
    // שורות פריט של אותה הזמנת אתר מאוחדות להזמנה אחת (src/lib/orders.js); חלון העריכה רחב על כל הדף
    groupOrders: true,
    // בחירה מרובה + פעולות בכמות (מחיקה / עדכון סטטוס)
    bulk: true,
    bulkNoun: 'הזמנות',
    bulkStatus: [
      { field: 'handling_status', prompt: 'סטטוס טיפול ל...', labels: Object.fromEntries(HANDLING_STATUSES.map(h => [h, h])) },
      { field: 'wc_status', prompt: 'סטטוס הזמנה ל...', labels: SHOWN_ORDER_LABELS },
    ],
    // ב-CRM מוצגות רק הזמנות בטיפול / שהושלמו (והזמנות ידניות). ממתינות לתשלום, מבוטלות וכו' לא נמשכות ולא מוצגות
    rowFilter: r => !r.wc_status || SHOWN_ORDER_STATUSES.includes(r.wc_status),
    bulkSyncNote: 'שים לב: סטטוס שעודכן כאן נשאר גם אחרי הסנכרון מהאתר, אבל הזמנה שנמחקה תחזור בסנכרון הבא.',
    // הזמנה שחסר בה מחיר קניה (בלי עלות לאחד המוצרים): מסגרת כחולה והערה בתא המוצר
    rowClass: row => needsCost(row) ? 'row-needs-cost' : '',
    modalWide: true,
    // מלאי קיים לכל מוצר, כדי להציג אותו ליד כל שורת הזמנה (מקושר לפי מק"ט כמו ב-view של המלאי, ואם אין — לפי המוצר)
    extraLoad: async supabase => {
      const [{ data: prods }, { data: stock }, { data: merges }, { data: logs }, { data: queue }] = await Promise.all([
        supabase.from('products').select('id, sku, wc_product_id, wc_parent_id'),
        supabase.from('product_stock').select('product_id, stock'),
        supabase.from('product_merges').select('from_product_id, into_product_id'),
        supabase.from('order_status_log').select('order_key, kind, changed_at').eq('kind', 'טיפול').order('changed_at', { ascending: false }).limit(5000),
        supabase.from('order_line_stock').select('line_id, available, needed, ahead'),
      ])
      const lineStock = lineStockMap(queue)
      // מתי עודכן לאחרונה סטטוס הטיפול של כל הזמנה (לעמודת הסטטוס)
      const lastHandling = new Map()
      for (const l of logs || []) if (!lastHandling.has(l.order_key)) lastHandling.set(l.order_key, l.changed_at)
      const merged = new Map((merges || []).map(m => [m.from_product_id, m.into_product_id])) // מוצר שאוחד למוצר אחר: המלאי מוצג של המוצר שאליו אוחד
      const byId = new Map((stock || []).map(r => [r.product_id, Number(r.stock) || 0]))
      const skuById = new Map((prods || []).map(p => [p.id, p.sku]))
      const parents = new Set((prods || []).map(p => p.wc_parent_id).filter(Boolean)) // מוצר ראשי של וריאציות לא משמש לחיפוש לפי מק"ט
      const bySku = new Map()
      for (const p of prods || []) if (p.sku && !parents.has(p.wc_product_id) && !merged.has(p.id) && !bySku.has(p.sku)) bySku.set(p.sku, byId.get(p.id) ?? 0)
      return { byId, bySku, skuById, merged, lastHandling, lineStock }
    },
    fields: [
      // מוצר/מחיר/כמות מסונכרנים מהאתר — מוצגים לעריכה רק בהזמנה ידנית
      { key: 'product_id', label: 'מוצר', type: 'relation', relation: { table: 'products', labelField: 'name' }, required: true, manualOnly: true },
      { key: 'customer_name', label: 'שם הלקוח / למי', type: 'text', manualOnly: true },
      { key: 'quantity', label: 'כמות', type: 'number', default: 1, required: true, manualOnly: true },
      { key: 'is_promo', label: '🎁 קד״מ — ללא חיוב (יורד מהמלאי, העלות נספרת ברווח)', type: 'checkbox', manualOnly: true },
      { key: 'price', label: 'מחיר ליחידה (₪) — ריק = המחיר באתר', type: 'number', manualOnly: true },
      { key: 'handling_status', label: 'סטטוס טיפול', type: 'select', options: ['', ...HANDLING_STATUSES] },
      // חברת משלוחים (ב-CRM בלבד): קובעת את עלות המשלוח ברווח — פרדי / הובלות / אנחנו (המחירים בהגדרות)
      { key: 'shipping_company', label: 'חברת משלוחים (קובעת את עלות המשלוח ברווח)', type: 'select', options: ['', ...SHIPPING_COMPANIES.map(c => c.label)] },
      // תאריך מסירה ידני (ב-CRM בלבד): למשל מכינים היום והמשלוח יוצא מחר
      { key: 'delivery_date', label: 'תאריך מסירה (ידני, ב-CRM בלבד)', type: 'date' },
      { key: 'notes', label: 'הערות פנימיות', type: 'textarea' },
    ],
    // total_amount מחושב אוטומטית ב-DB (generated column, כמו profit במוצרים)
    isOrder: true,
    // הזמנה ידנית חדשה: שם ומק"ט מהמוצר (כדי שתרד מהמלאי בכל המסכים), סטטוס "בטיפול" (כדי שתופיע ברשימה כמו הזמנת אתר),
    // קד"מ = מחיר 0, ובלי מחיר = המחיר באתר. מחזיר הודעת שגיאה או null
    beforeInsert: async payload => {
      if (!payload.product_id) return 'בחר מוצר'
      const { data: p, error } = await supabase.from('products').select('name, sku, price').eq('id', payload.product_id).maybeSingle()
      if (error || !p) return error?.message || 'המוצר לא נמצא'
      payload.product_name = p.name
      payload.sku = p.sku || ''
      payload.order_date = new Date().toISOString()
      payload.wc_status = 'processing'
      payload.handling_status = payload.handling_status || null
      if (payload.is_promo) payload.price = 0
      else if (!(Number(payload.price) > 0)) payload.price = Number(p.price) || 0
      return null
    },
    liveTables: ['orders', 'stock_receipts', 'stock_receipt_items', 'products', 'order_status_log'],
    expandRender: (row, nav, extra, ui) => row.lines.length > 1 ? <OrderDetail row={row} nav={nav} extra={extra} ui={ui} /> : null,
    // כפתור "סנכרן הזמנות מהאתר" — אותה Edge Function, target=orders
    syncFunction: 'sync-wc-products',
    syncBody: { target: 'orders' },
    syncButtonLabel: '↻ סנכרן הזמנות מהאתר',
    syncNoun: 'שורות הזמנה',
    searchField: ['product_name', 'sku', 'order_number', 'customer_name', 'customer_phone'],
    searchLabel: 'חיפוש לפי מוצר, מק"ט, הזמנה או מזמין',
    filters: [
      // ברירת מחדל: רק הזמנות פתוחות (בטיפול / ממתינות לתשלום / בהמתנה). הזמנה ידנית נחשבת סגורה
      { key: 'view', type: 'preset', options: [
        { value: 'open', label: 'בטיפול', test: r => r.wc_status === 'processing' },
        { value: 'completed', label: 'הושלמו / ידניות', test: r => !r.wc_status || r.wc_status === 'completed' },
        { value: 'all', label: 'הצג את כל ההזמנות' },
      ] },
      { key: 'engraving', type: 'preset', options: [
        { value: 'all', label: 'כל ההזמנות (חריטה ובלי)' },
        { value: 'only', label: '✒️ רק הזמנות עם חריטה אישית', test: r => r.has_engraving },
      ] },
      { key: 'order_date', label: 'כל החודשים', type: 'month' },
      { key: 'handling_status', label: 'כל סטטוסי הטיפול', type: 'values' },
      { key: 'shipping_company', label: 'כל חברות המשלוח', type: 'values' },
      { key: 'delivery_date', type: 'hidden' }, // נבחר מהקוביות שמעל הטבלה (מסירה היום / מחר)
      { key: 'wc_status', label: 'סטטוס הזמנה', type: 'values', labels: SHOWN_ORDER_LABELS },
    ],
    // מספר הזמנה ופרטים מלאים — בתוך חלון העריכה בלבד
    columns: [
      // במובייל רק התאריך, בלי השעה (dt-time מוסתר ב-CSS)
      { key: 'order_date', label: 'תאריך', render: row => {
        const t = formatDateTime(row.order_date)
        if (!t) return '—'
        const [d, h] = t.split(', ')
        return <>{d}{h && <span className="dt-time">, {h}</span>}</>
      } },
      { key: 'customer_name', label: 'מזמין', render: row => <>{row.customer_name || '—'}{row.merged_orders && <span className="merge-tag" title={`הזמנה מאוחדת: ${row.merged_orders.join(' + ')}`}>🔗 {row.merged_orders.length}</span>}</> },
      // שיטת משלוח בקיצור (המלא במעבר עכבר). בהזמנה עם איסוף עצמי אין עיר
      // שיטת המשלוח מהאתר (תג) + חברת השליחויות (ב-CRM בלבד), ניתנת לשינוי ישר מהרשימה. קובעת את עלות המשלוח ברווח
      { key: 'shipping_method', label: 'משלוח', sortValue: row => `${shipShort(row.shipping_method)} ${row.shipping_company || ''}`, render: (row, nav, extra, ui) => (
        <div className="ship-cell">
          {row.shipping_method
            ? <span title={row.shipping_method} className={`ship-badge ${/איסוף/.test(row.shipping_method) ? 'ship-pickup' : 'ship-delivery'}`}>{shipShort(row.shipping_method)}</span>
            : <span>—</span>}
          {!/איסוף/.test(row.shipping_method || '') && (
            <select className="ship-company-select" value={row.shipping_company || ''} title="חברת שליחויות (ב-CRM בלבד). קובעת את עלות המשלוח ברווח"
              onClick={e => e.stopPropagation()}
              onChange={async e => {
                const { error } = await supabase.from('orders').update({ shipping_company: e.target.value }).in('id', row.line_ids || [row.id])
                if (error) ui?.setError?.(error.message)
                ui?.reload?.()
              }}>
              <option value="">{`— לא נבחר (ממוצע ₪${getShippingCost()})`}</option>
              {SHIPPING_COMPANIES.map(c => <option key={c.key} value={c.label}>{c.label}</option>)}
            </select>
          )}
          {!/איסוף/.test(row.shipping_method || '') && (
            <input type="date" className="ship-date-input" value={row.delivery_date || ''} title="תאריך מסירה ידני (ב-CRM בלבד): למשל מכינים היום והמשלוח יוצא מחר"
              onClick={e => e.stopPropagation()}
              onChange={async e => {
                const { error } = await supabase.from('orders').update({ delivery_date: e.target.value || null }).in('id', row.line_ids || [row.id])
                if (error) ui?.setError?.(error.message)
                ui?.reload?.()
              }} />
          )}
        </div>
      ) },
      { key: 'shipping_city', label: 'עיר', sortValue: row => cityOf(row), render: row => /איסוף/.test(row.shipping_method || '') ? '—' : (cityOf(row) || '—') },
      {
        // הזמנה עם מוצר אחד: שם המוצר. עם כמה מוצרים: "3 מוצרים", ולחיצה עליהם פותחת פירוט (עם מלאי) מתחת לשורה
        key: 'product',
        label: 'מוצר',
        // יש חריטה (גם רק באחד המוצרים בהזמנה): התא בצהוב מרקר עם כיתוב שחור. מוצר שסומן "לא לספק" לא נספר
        cellClass: row => row.lines.some(l => l.has_engraving && !l.not_supplied) ? 'eng-cell' : '',
        // בלי סימון "לא לספק" ברשימה: הוא מופיע רק בחלון ההזמנה ובפירוט שנפתח מתחת לשורה
        render: (row, nav, extra, ui) => <>{needsCost(row) && <div className="need-cost-note">חסר מחיר קניה</div>}<ReplacedTag lines={row.lines} />{row.lines.length === 1
          ? <div className="line-cell mid"><ProductImg small src={row.lines[0].products?.image_url} /><div>{row.lines[0].is_promo && <span className="sup-stock" title="קד״מ: ללא חיוב, יורד מהמלאי" style={{ marginInlineEnd: 6 }}>🎁 קד״מ</span>}<OneLine main={lineLabel(row.lines[0])} count={1} tip={lineLabel(row.lines[0])} pen={row.has_engraving} /></div></div>
          : <button type="button" className={`order-multi ${ui?.expanded ? 'on' : ''}`} title="לחץ לפירוט המוצרים והמלאי" onClick={e => { e.stopPropagation(); ui?.toggle() }}>
              {row.has_engraving && '✒️ '}{liveCount(row) === 1 ? '1 מוצר' : `${liveCount(row)} מוצרים`} {ui?.expanded ? '▴' : '▾'}
            </button>}</>,
      },
      // רווח ללא מע״מ, מיד אחרי המוצר: מכירה + משלוח ששולם − עלות − עלות משלוח − עמלה, הכל ללא מע״מ
      {
        key: 'profit',
        label: 'רווח (ללא מע״מ)',
        // ברשימה רק רווח ללא מע״מ (בלי עמודות מכירה ועלות, כדי שלא תהיה גלילה לצד). הפירוט במעבר עכבר ובתוך ההזמנה
        sortValue: row => calcOrder(row).profit ?? -Infinity,
        render: row => {
          const { profit, saleNoVat, shippingNoVat, shipCost, shipEstimated, fee, cost, missing, giveCost, promoOnly } = calcOrder(row)
          // הזמנת קד"מ: לא חלק מהרווח. העלות שלה נספרת ב"פחת וקד״מ" בדשבורד
          if (promoOnly) return <span className="sup-stock" title={`קד״מ: לא נספר ברווח. עלות ₪${giveCost} נספרת בפחת וקד״מ`}>🎁 קד״מ</span>
          return profit === null
            ? <span title={`חסרה עלות: ${missing.join(', ')}`}>—</span>
            : <span className={profit >= 0 ? 'pos' : 'neg'} title={`הכל ללא מע״מ: מכירה ₪${saleNoVat} − עלות ₪${cost}${shippingNoVat ? ` + משלוח ששולם ₪${shippingNoVat}` : ''} − עלות משלוח ₪${shipCost}${shipEstimated ? ` (ממוצע, לא נבחרה חברת שליחויות)` : ''} − עמלת סליקה ₪${fee}${giveCost ? ` · מתנה / קד״מ ₪${giveCost} (נספר בפחת וקד״מ, לא כאן)` : ''}`}>₪{profit}{shipEstimated ? '*' : ''}</span>
        },
      },
      {
        // מספר המוצרים (שורות פריט) בהזמנה; בסוגריים סך היחידות אם יש כמות גדולה מ-1
        key: 'items_count',
        label: 'כמות מוצרים',
        // מוצר שסומן "לא לספק" לא נספר
        sortValue: row => liveCount(row),
        render: row => {
          const live = row.lines.filter(l => !l.not_supplied)
          const units = live.reduce((a, l) => a + (Number(l.quantity) || 0), 0)
          return live.length + (units > live.length ? ` (${units} יח')` : '')
        },
      },
      {
        // מלאי קיים = נקלט - נמכר (לפי מק"ט), כמו בעמוד המלאי. בהזמנה עם כמה מוצרים: רק סיכום (הפירוט בלחיצה על "מוצרים")
        key: 'stock_left',
        label: 'מלאי קיים',
        render: (row, nav, extra) => {
          // מוצר שסומן "לא לספק" לא נספר (לא יורד מהמלאי)
          const live = row.lines.filter(l => !l.not_supplied)
          if (!live.length) return '—'
          const vals = live.map(l => lineStockOf(extra, l))
          // המספר לא כולל את ההזמנה הזו עצמה, ולכן חוסר = פחות ממה שהוזמן בה
          if (row.lines.length === 1) return vals[0].v === undefined ? '—' : <span className={vals[0].short ? 'neg' : ''} title={vals[0].tip}>{vals[0].v}</span>
          const short = vals.filter(x => x.short).length
          return short ? <span className="neg" title="מוצרים בהזמנה שאין להם מלאי">חסר ב-{short}</span> : <span className="pos">✓ במלאי</span>
        },
      },
      {
        key: 'handling_status',
        label: 'סטטוס טיפול',
        // הסטטוס, מתי עודכן לאחרונה (מהלוג), וכמה מוצרים סומנו מוכנים / נחרטו
        render: (row, nav, extra) => {
          const last = extra?.lastHandling?.get(String(row.wc_order_id || row.id))
          const live = row.lines.filter(l => !l.not_supplied)
          const ready = live.filter(l => l.ready_at).length
          return <>
            <div>{row.handling_status || '—'}</div>
            {row.handling_status && last && <div className="cmp-sub" title="מתי עודכן הסטטוס (הלוג המלא בתוך ההזמנה)">{formatDateTime(last)}</div>}
            {live.length > 0 && ready > 0 && <div className={ready === live.length ? 'pos' : 'cmp-sub'} style={{ fontSize: 12 }}>{ready === live.length ? '✓ הכול מוכן' : `מוכן ${ready}/${live.length}`}</div>}
          </>
        },
      },
    ],
  },

  expenses: {
    key: 'expenses',
    table: 'expenses',
    label: 'הוצאות',
    icon: '💸',
    statusField: 'status',
    statusOptions: ['ממתין לתשלום', 'שולם'],
    // מביא גם את שם הספק (suppliers) ואת שם מי ששילם (team_members) דרך ה-foreign keys
    selectQuery: '*, suppliers(name), team_members(full_name)',
    fields: [
      { key: 'title', label: 'מה זה', type: 'text', required: true },
      { key: 'category', label: 'קטגוריה', type: 'select', options: ['תפעול', 'שיווק', 'משלוחים', 'ציוד', 'מימון', 'אחר'], default: 'תפעול' },
      { key: 'amount', label: 'סכום (₪, כפי ששולם — כולל מע״מ)', type: 'number', required: true },
      { key: 'includes_vat', label: 'יש חשבונית מס עם מע״מ (המע״מ מקוזז מהמע״מ לתשלום)', type: 'checkbox', default: true },
      { key: 'supplier_id', label: 'ספק', type: 'relation', relation: { table: 'suppliers', labelField: 'name' } },
      { key: 'paid_by', label: 'מי שילם', type: 'relation', relation: { table: 'team_members', labelField: 'full_name' } },
      { key: 'expense_date', label: 'תאריך', type: 'date' },
      { key: 'payment_method', label: 'אמצעי תשלום', type: 'select', options: ['מזומן', 'אשראי', 'העברה בנקאית'], default: 'אשראי' },
      { key: 'invoice_on', label: 'על שם מי החשבונית', type: 'select', options: ['', 'אמיר', 'רועי', 'נטלי', 'כללי'] },
      { key: 'reported_to_accountant', label: 'דווח לרו"ח', type: 'checkbox', default: false },
      { key: 'receipt_path', label: 'חשבונית רכישה', type: 'file' },
      { key: 'notes', label: 'הערות', type: 'textarea' },
    ],
    // total/paid/pending מחושבים בצד הלקוח מתוך amount + status
    isExpense: true,
    // מוסתר מהתפריט לעובד שאינו אדמין (וגם חסום ב-DB ברמת RLS — ראו supabase/schema.sql)
    adminOnly: true,
    columns: [
      { key: 'expense_date', label: 'תאריך', render: row => formatDate(row.expense_date) || '—' },
      { key: 'title', label: 'מה זה' },
      { key: 'category', label: 'קטגוריה' },
      { key: 'supplier', label: 'ספק', render: row => row.suppliers?.name || '—' },
      { key: 'paid_by', label: 'מי שילם', render: row => row.team_members?.full_name || '—' },
      { key: 'invoice_on', label: 'חשבונית על שם', render: row => row.invoice_on || '—' },
      { key: 'amount', label: 'סכום (כולל מע״מ)', render: row => `₪${row.amount}` },
      { key: 'amount_no_vat', label: 'ללא מע״מ', sortValue: row => expenseNoVat(row), render: row => `₪${expenseNoVat(row)}` },
      { key: 'vat', label: 'מע״מ לקיזוז', sortValue: row => expenseVat(row), render: row => row.includes_vat === false ? <span className="cmp-sub">אין</span> : `₪${expenseVat(row)}` },
      { key: 'reported_to_accountant', label: 'דווח לרו"ח', render: row => row.reported_to_accountant ? '✓ דווח' : '—' },
      { key: 'receipt_path', label: 'קובץ', render: row => row.receipt_path ? '📎' : '—' },
    ],
    // בחירה מרובה: סימון "דווח לרו\"ח" או מחיקה בכמות
    bulk: true,
    bulkNoun: 'הוצאות',
    bulkStatus: { field: 'reported_to_accountant', labels: { true: 'דווח לרו"ח', false: 'טרם דווח לרו"ח' }, prompt: 'סימון דווח לרו"ח...' },
    searchField: 'title',
    searchLabel: 'חיפוש לפי שם',
    filters: [
      { key: 'supplier_id', label: 'כל הספקים', type: 'relation', relation: { table: 'suppliers', labelField: 'name' } },
      { key: 'invoice_on', label: 'כל השמות', type: 'values' },
      { key: 'accountant', type: 'preset', options: [
        { value: 'all', label: 'דווח וטרם דווח' },
        { value: 'no', label: 'טרם דווח לרו"ח', test: r => !r.reported_to_accountant },
        { value: 'yes', label: 'דווח לרו"ח', test: r => !!r.reported_to_accountant },
      ] },
      { key: 'expense_date', label: 'כל החודשים', type: 'month' },
    ],
  },

  team_members: {
    key: 'team_members',
    table: 'team_members',
    label: 'משתמשים',
    icon: '👤',
    statusField: 'role',
    statusOptions: ['עובד', 'אדמין'], // עובד = ברירת מחדל למשתמש חדש, מקודמים ידנית לאדמין
    fields: [
      { key: 'full_name', label: 'שם מלא', type: 'text', required: true },
      { key: 'phone', label: 'טלפון', type: 'text' },
      { key: 'email', label: 'מייל', type: 'text' },
    ],
    columns: [
      { key: 'full_name', label: 'שם מלא' },
      { key: 'phone', label: 'טלפון', render: row => row.phone || '—' },
      { key: 'email', label: 'מייל', render: row => row.email || '—' },
    ],
    // מציג בטופס העריכה שדה "סיסמת התחברות" שקורא ל-Edge Function ייעודי
    // (לא כותב ל-team_members עצמה — יוצר/מאפס login אמיתי ב-Supabase Auth)
    hasLoginAction: true,
  },
}

export const MODULE_ORDER = ['tasks', 'ideas', 'products', 'orders', 'suppliers', 'opportunities', 'trends', 'expenses', 'team_members']
