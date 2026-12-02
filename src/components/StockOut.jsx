import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabaseClient'
import { useAuth } from '../contexts/AuthContext'
import { loadSimpleStock } from './SimpleStock'
import { netCost } from '../lib/receipts'
import { VAT_RATE, WHOLESALE, SUPPLIER_RETURN, calcWholesale, noVat } from '../lib/pricing'

// הוצאה מהמלאי שלא דרך הזמנה רגילה: פחת, קד״מ, נלקח בעלות, סיטונאות או החזרה לספק. טופס אחד לכל הסוגים, שנפתח מכל שורה במלאי.
// נשמר ב-stock_writeoffs (kind), ולכן יורד מהמלאי בכל המסכים. קד״מ שצריך הזמנה (משלוח, חריטה) נפתח כהזמנת קד״מ בעמוד ההזמנות.
export const WASTE = 'פחת', TAKEN = 'נלקח בעלות', PROMO = 'קד״מ'
export const TAKERS = ['אמיר', 'רועי', 'נטלי', 'לינוי', 'שונות']
const KINDS = [
  { k: WASTE, icon: '🗑️', label: 'פחת', hint: 'נשבר, נפל, פגום או אבד. העלות נספרת כהפסד.' },
  { k: PROMO, icon: '🎁', label: 'קד״מ', hint: 'מתנה או חלוקה בלי חיוב, בלי לפתוח הזמנה. העלות נספרת ב"פחת וקד״מ".' },
  { k: TAKEN, icon: '🙋', label: 'נלקח בעלות', hint: 'לקחנו ושילמנו מחיר עלות. התשלום נספר בהכנסות, וברווח רק ההפרש מהעלות.' },
  { k: WHOLESALE, icon: '🏬', label: 'סיטונאות', hint: 'נמכר לסוחר וכבר שולם. נספר בהכנסות, ברווח ובמע״מ של החודש שבתאריך.' },
  { k: SUPPLIER_RETURN, icon: '↩️', label: 'החזרה לספק', hint: 'הוחזר לספק ומגיע עליו זיכוי. יורד ממה שחייבים לספק ומההוצאות של החודש שבתאריך.' },
]
const REASONS = {
  [WASTE]: ['נשבר', 'נפל', 'פגום מהספק', 'אבד', 'שימוש עצמי / מתנה'],
  [TAKEN]: ['לשימוש אישי', 'מתנה', 'לעסק'],
  [PROMO]: ['מתנה ללקוח', 'משפיענית', 'הגרלה', 'צילומים'],
  [WHOLESALE]: [],
  [SUPPLIER_RETURN]: ['פגום', 'טעות באספקה', 'לא נמכר', 'עודף'],
}
const ils = n => `${n < 0 ? '−' : ''}₪${(Math.round(Math.abs(n) * 100) / 100).toLocaleString('he-IL')}`
const today = () => new Date().toLocaleDateString('sv-SE')

// product: { product_id, name, sku, stock }, או ריק = בוחרים מוצר בחלון. kind: הסוג שנבחר מראש
// record: רישום קיים (שורה מ-stock_writeoffs עם products) = מצב עריכה: אפשר לשנות סוג, כמות, תאריך, למי, מחיר וסיבה, והמוצר נשאר
const DATE_KINDS = [WHOLESALE, SUPPLIER_RETURN] // סוגים שהתאריך שלהם הוא sold_date
const dayOf = r => r.sold_date || new Date(r.created_at).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jerusalem' })
const whoOf = (r, k) => k === TAKEN ? r.taken_by || '' : k === WHOLESALE || k === PROMO ? r.sold_to || '' : ''
const priceOf = (r, k) => (k === TAKEN || k === WHOLESALE || k === SUPPLIER_RETURN) && r.unit_price != null ? String(Number(r.unit_price)) : ''
export default function StockOut({ record = null, product = null, kind: initialKind = '', supplierId = '', buyers = [], onClose, onSaved }) {
  const { user } = useAuth()
  const [kind, setKind] = useState(record?.kind || initialKind)
  const [picked, setPicked] = useState(product || (record ? { product_id: record.product_id, name: record.products?.name || '', sku: record.products?.sku || '', stock: Number(record.quantity) } : null))
  const [info, setInfo] = useState(null) // עלות, מחיר ושם המוצר שנבחר, ישר מהמוצר
  const [stock, setStock] = useState(null) // רשימת מה שבמלאי, לבחירת מוצר
  const [q, setQ] = useState('')
  const [qty, setQty] = useState(record ? Number(record.quantity) : 1)
  const [reason, setReason] = useState(record?.reason || '')
  const [who, setWho] = useState(record ? whoOf(record, record.kind) : '') // מי לקח / למי נמכר / למי ניתן
  const [price, setPrice] = useState(record ? priceOf(record, record.kind) : '')
  const [date, setDate] = useState(record ? dayOf(record) : today)
  const [supplier, setSupplier] = useState(record?.supplier_id || supplierId) // החזרה לספק: למי
  const [suppliers, setSuppliers] = useState([])
  const [bought, setBought] = useState([]) // תעודות שבהן נקנה המוצר, מהחדשה לישנה
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [busy, setBusy] = useState(false)

  // עריכה: מה שזמין לרישום הזה = המלאי עכשיו ועוד מה שהרישום כבר הוריד (הכמות הקיימת תמיד מותרת)
  useEffect(() => {
    if (!record) return
    supabase.from('product_stock').select('stock').eq('product_id', record.product_id).maybeSingle().then(({ data }) => {
      const had = Number(record.quantity)
      setPicked(p => p && { ...p, stock: Math.max(had, Number(data?.stock || 0) + had) })
    })
  }, [])
  useEffect(() => { if (!product && !record) loadSimpleStock().then(l => setStock(l.filter(s => s.stock > 0))).catch(e => setError(e.message)) }, [])
  useEffect(() => {
    setInfo(null)
    if (!picked) return undefined
    let alive = true
    supabase.from('products').select('name, sku, cost_with_vat, price, supplier_id').eq('id', picked.product_id).maybeSingle().then(({ data, error: e }) => {
      if (!alive) return
      if (e || !data) setError(e?.message || 'המוצר לא נמצא')
      else setInfo(data)
    })
    return () => { alive = false }
  }, [picked?.product_id])

  // החזרה לספק: ממי המוצר נקנה ובכמה, לפי התעודה האחרונה
  useEffect(() => {
    if (kind === SUPPLIER_RETURN && !suppliers.length) supabase.from('suppliers').select('id, name').order('name').then(({ data, error: e }) => e ? setError(e.message) : setSuppliers(data))
  }, [kind])
  useEffect(() => {
    setBought([])
    if (kind !== SUPPLIER_RETURN || !info || !picked) return undefined
    let alive = true
    supabase.from('stock_receipt_items').select('unit_cost, discount_percent, stock_receipts(supplier_id, doc_number, doc_date, created_at)').eq('product_id', picked.product_id).then(({ data }) => {
      if (!alive) return
      const day = i => String(i.stock_receipts?.doc_date || i.stock_receipts?.created_at || '')
      const list = (data || []).filter(i => i.stock_receipts).sort((a, b) => day(b).localeCompare(day(a)))
      setBought(list)
      setSupplier(s => s || list[0]?.stock_receipts.supplier_id || info.supplier_id || '')
    })
    return () => { alive = false }
  }, [kind, info])
  const lastBuy = bought.find(i => i.stock_receipts.supplier_id === supplier)

  const cost = noVat(info?.cost_with_vat) // ללא מע״מ, אחרי הנחת ספק
  const needle = q.trim().toLowerCase()
  const matches = needle ? (stock || []).filter(s => s.name.toLowerCase().includes(needle) || s.sku.toLowerCase().includes(needle)).slice(0, 8) : []
  const n = Number(qty)
  const def = KINDS.find(x => x.k === kind)
  const credit = lastBuy ? Math.round(netCost(lastBuy) * 100) / 100 : cost // הזיכוי הצפוי ליחידה: המחיר שנקנה בו
  const unitPrice = price !== '' ? Number(price) : kind === TAKEN ? cost : kind === SUPPLIER_RETURN ? credit : 0
  const calc = info && n > 0 && (kind === TAKEN || (kind === WHOLESALE && Number(price) > 0)) ? calcWholesale({ quantity: n, unit_price: unitPrice, unit_cost: cost }) : null

  // בעריכה: חזרה לסוג המקורי מחזירה את מה שהיה רשום, ומעבר לסוג אחר שומר כמות, תאריך וסיבה ומנקה את מה שלא שייך לו
  function switchKind(k) {
    setKind(k); setError(''); setDone('')
    if (record) { setWho(whoOf(record, k)); setPrice(priceOf(record, k)); if (k === SUPPLIER_RETURN || record.supplier_id) setSupplier(record.supplier_id || '') }
    else { setReason(''); setWho(''); setPrice('') }
  }

  async function save(more) {
    setError(''); setDone('')
    if (!kind) { setError('בחר לאן המוצר יצא'); return }
    if (!picked || !info) { setError('בחר מוצר'); return }
    if (!Number.isInteger(n) || n < 1) { setError('כמות חייבת להיות מספר שלם, 1 לפחות'); return }
    if (n > picked.stock) { setError(`במלאי יש רק ${picked.stock} יחידות של המוצר הזה`); return }
    if (kind === WASTE && !reason.trim()) { setError('בחר או כתוב סיבה'); return }
    if (kind === TAKEN && !who) { setError('בחר מי לקח'); return }
    if (kind === TAKEN && price !== '' && !(Number(price) >= 0)) { setError('המחיר ששולם לא תקין'); return }
    if (kind === WHOLESALE && !who.trim()) { setError('כתוב למי נמכר'); return }
    if (kind === WHOLESALE && !(Number(price) > 0)) { setError('הזן מחיר מכירה ליחידה'); return }
    if (kind === SUPPLIER_RETURN && !supplier) { setError('בחר ספק'); return }
    if (kind === SUPPLIER_RETURN && !(unitPrice > 0)) { setError('הזן את הזיכוי ליחידה'); return }
    if (!date || date > today()) { setError('התאריך לא תקין'); return }
    const at = date === today() ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString()
    setBusy(true)
    if (record) {
      // העלות נשמרת ברגע הרישום. מעבר בין פחת (כולל מע״מ) לשאר הסוגים (ללא מע״מ) ממיר אותה, ובלי עלות שמורה לוקחים את העלות הנוכחית
      const had = Number(record.unit_cost) || 0
      const base = record.kind === WASTE ? had / (1 + VAT_RATE) : had
      const unit_cost = had > 0 ? Math.round((kind === WASTE ? base * (1 + VAT_RATE) : base) * 10000) / 10000 : kind === WASTE ? Number(info.cost_with_vat) || 0 : cost
      const dateKind = DATE_KINDS.includes(kind)
      const { data, error: e } = await supabase.from('stock_writeoffs').update({
        kind, quantity: n, reason: reason.trim(), unit_cost,
        created_at: dateKind || (!DATE_KINDS.includes(record.kind) && date === dayOf(record)) ? record.created_at : at,
        taken_by: kind === TAKEN ? who : null,
        sold_to: kind === WHOLESALE ? who.trim() : kind === PROMO ? who.trim() || null : null,
        unit_price: kind === TAKEN || kind === WHOLESALE || kind === SUPPLIER_RETURN ? unitPrice : null,
        supplier_id: kind === SUPPLIER_RETURN ? supplier : null,
        sold_date: dateKind ? date : null,
        credited_at: kind === SUPPLIER_RETURN ? record.credited_at : null, credit_doc: kind === SUPPLIER_RETURN ? record.credit_doc : null,
      }).eq('id', record.id).select('id')
      setBusy(false)
      if (e || !data?.length) { setError(e?.message || 'השינוי לא נשמר'); return }
      onSaved?.(); onClose(); return
    }
    // העלות נשמרת ברגע הרישום, כדי שהחישוב לא ישתנה אם מחיר הקנייה יתעדכן. בפחת היא נשמרת כולל מע״מ, בשאר ללא מע״מ
    const { error: e } = await supabase.from('stock_writeoffs').insert({
        product_id: picked.product_id, quantity: n, reason: reason.trim(), kind, created_at: at, created_by: user?.email || '',
        unit_cost: kind === WASTE ? Number(info.cost_with_vat) || 0 : cost,
        ...(kind === TAKEN ? { taken_by: who, unit_price: unitPrice } : {}),
        ...(kind === PROMO ? { sold_to: who.trim() || null } : {}),
        ...(kind === WHOLESALE ? { sold_to: who.trim(), unit_price: unitPrice, sold_date: date } : {}),
        ...(kind === SUPPLIER_RETURN ? { supplier_id: supplier, unit_price: unitPrice, sold_date: date } : {}),
      })
    setBusy(false)
    if (e) { setError(e.message); return }
    onSaved?.()
    if (!more) { onClose(); return }
    // עוד מוצר לאותו סוג, אדם ותאריך
    setDone(`נשמר: ${info.name} × ${n}`)
    setStock(l => (l || []).map(s => s.product_id === picked.product_id ? { ...s, stock: s.stock - n } : s).filter(s => s.stock > 0))
    setPicked(null); setQ(''); setQty(1); setPrice('')
  }

  const chips = (list, value, set) => list.length > 0 && (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
      {list.map(x => <button key={x} type="button" className={`cmp-tool ${value === x ? 'ready-on' : ''}`} onClick={() => set(x)}>{x}</button>)}
    </div>
  )
  return createPortal(
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal">
        <h2>{record ? 'עריכת רישום מהמלאי' : 'הוצאה מהמלאי'}</h2>
        {picked ? (
          <div className="free-picked">
            <span><b>{picked.name}</b>{picked.sku ? ` · ${picked.sku}` : ''} <span className="cmp-sub">במלאי: {picked.stock}{info ? ` · עלות ללא מע״מ: ${cost ? ils(cost) : 'לא הוזנה'} · מחיר באתר: ${ils(Number(info.price) || 0)}` : ''}</span></span>
            {!product && !record && <button type="button" className="link-btn" onClick={() => setPicked(null)}>החלף</button>}
          </div>
        ) : (
          <div className="field"><label>מוצר</label>
            <input autoFocus placeholder={stock ? 'חפש מוצר שבמלאי לפי שם או מק״ט' : 'טוען מלאי…'} value={q} onChange={e => setQ(e.target.value)} />
            {matches.map(m => (
              <button key={m.sku || m.product_id} type="button" className="free-option" style={{ width: '100%', marginTop: 4 }} onClick={() => { setPicked(m); setDone('') }}>
                {m.name} <span className="cmp-sub">{m.sku} · במלאי {m.stock}</span>
              </button>
            ))}
            {needle && stock && matches.length === 0 && <div className="cmp-sub">לא נמצא מוצר במלאי</div>}
          </div>
        )}

        <div className="stockout-kinds">
          {KINDS.map(x => <button key={x.k} type="button" aria-pressed={kind === x.k} className={kind === x.k ? 'on' : ''} onClick={() => switchKind(x.k)}><span>{x.icon}</span>{x.label}</button>)}
        </div>

        {def && <>
          <div className="cmp-sub" style={{ marginBottom: 12 }}>{def.hint}</div>
          <div className="fields-grid">
            <div className="field"><label>כמות</label><input type="number" min="1" step="1" max={picked?.stock} value={qty} onChange={e => setQty(e.target.value)} /></div>
            <div className="field"><label>{kind === WHOLESALE ? 'נמכר ושולם בתאריך' : kind === SUPPLIER_RETURN ? 'תאריך ההחזרה' : 'תאריך'}</label><input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} /></div>
            {kind === TAKEN && <div className="field full"><label>מי לקח</label>{chips(TAKERS, who, setWho)}</div>}
            {kind === WHOLESALE && <div className="field"><label>למי נמכר</label>
              <input list="stockout-buyers" value={who} placeholder="שם החנות / הלקוח" onChange={e => setWho(e.target.value)} />
              <datalist id="stockout-buyers">{buyers.map(b => <option key={b} value={b} />)}</datalist></div>}
            {kind === PROMO && <div className="field"><label>למי ניתן (לא חובה)</label><input value={who} placeholder="שם" onChange={e => setWho(e.target.value)} /></div>}
            {kind === SUPPLIER_RETURN && <>
              <div className="field"><label>ספק</label><select value={supplier} onChange={e => setSupplier(e.target.value)}><option value="">בחר ספק</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
              <div className="field"><label>זיכוי ליחידה (₪, ללא מע״מ)</label><input type="number" min="0" step="0.01" value={price} placeholder={credit ? `${credit} (${lastBuy ? 'המחיר בתעודה האחרונה' : 'העלות'})` : ''} onChange={e => setPrice(e.target.value)} /></div>
            </>}
            {(kind === TAKEN || kind === WHOLESALE) && <div className="field"><label>{kind === TAKEN ? 'שולם ליחידה (₪, ללא מע״מ)' : 'מחיר ליחידה (₪, ללא מע״מ)'}</label>
              <input type="number" min="0" step="0.01" value={price} placeholder={kind === TAKEN && cost ? `${cost} (העלות)` : ''} onChange={e => setPrice(e.target.value)} /></div>}
            <div className="field full"><label>{kind === WASTE ? 'סיבה' : 'הערה (לא חובה)'}</label>
              {chips(REASONS[kind], reason, setReason)}
              <input value={reason} placeholder={kind === WASTE ? 'או כתוב סיבה אחרת' : ''} onChange={e => setReason(e.target.value)} /></div>
          </div>
          {info && n > 0 && (kind === WASTE || kind === PROMO) && <div className="cmp-sub">{cost ? <>עלות שתיספר: <b className="neg">{ils(cost * n)} ללא מע״מ</b></> : 'למוצר לא הוזנה עלות, ולכן לא ייספר הפסד'}</div>}
          {kind === SUPPLIER_RETURN && info && n > 0 && unitPrice > 0 && <div className="cmp-sub">זיכוי צפוי: <b className="pos">{ils(unitPrice * n * (1 + VAT_RATE))} כולל מע״מ</b> ({ils(unitPrice * n)} ללא מע״מ){lastBuy?.stock_receipts.doc_number ? ` · נקנה בתעודה ${lastBuy.stock_receipts.doc_number}` : ''}</div>}
          {calc && <div className="cmp-sub">סה״כ ללא מע״מ: <b>{ils(calc.sale)}</b>{kind === WHOLESALE && <> · הקונה משלם כולל מע״מ: <b>{ils(calc.sale * (1 + VAT_RATE))}</b></>}
            {' · '}רווח: {calc.profit === null ? 'לא ידוע, חסרה עלות למוצר' : <b className={calc.profit >= 0 ? 'pos' : 'neg'}>{ils(calc.profit)} ללא מע״מ</b>}</div>}
        </>}
        {error && <div className="err-inline">{error}</div>}
        {done && <div className="cmp-sub pos" style={{ marginTop: 8 }}>✓ {done}</div>}
        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{done ? 'סגירה' : 'ביטול'}</button>
          {!product && !record && <button type="button" className="btn btn-ghost" disabled={busy || !kind} onClick={() => save(true)}>שמירה ועוד מוצר</button>}
          <button type="button" className="btn btn-primary" disabled={busy || !kind} onClick={() => save(false)}>{busy ? 'שומר…' : record ? 'שמירת שינויים' : 'שמירה'}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ברשימת המוצרים: המספר במלאי, ולידו כפתור קטן שפותח את החלון
export function StockOutButton({ product, onSaved }) {
  const [open, setOpen] = useState(false)
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={e => e.stopPropagation()}>
      <b>{product.stock}</b>
      <button type="button" className="cmp-tool" style={{ padding: '2px 7px' }} title="קד״מ, פחת, נלקח בעלות, סיטונאות או החזרה לספק" aria-label={`הוצאה מהמלאי: ${product.name}`} onClick={() => setOpen(true)}>🎁</button>
      {open && <StockOut product={product} onClose={() => setOpen(false)} onSaved={onSaved} />}
    </span>
  )
}
