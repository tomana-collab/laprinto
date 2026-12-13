import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { calcProduct, noVat, FREE_SHIP_OVER } from '../lib/pricing'
import { wpProductEditUrl } from '../lib/site'
import ProductStock from './ProductStock'
import { RelationField, ProductOrders } from '../modules/GenericModule'

// באנדל (מארז) מהאתר: מוצר אחד באתר שמורכב משני מוצרים (bundle_parts.parts, מסונכרן מוורדפרס).
// מחיר המכירה של המארז כולו מגיע מהאתר. מחירי הקנייה, הספק וההוצאות מנוהלים ב-CRM בכל רכיב בנפרד.
// עלות הבאנדל עצמו (products.cost) מחושבת ב-DB מהרכיבים (טריגרים lp_bundle_*), ולכן לא נערכת כאן.
// בהזמנות המחיר מתחלק שווה בשווה בין שני הרכיבים (splitPair בסנכרון), וכך מוצג גם החלק של כל רכיב.
const EDIT = ['supplier_id', 'supplier_url', 'cost', 'supplier_discount_percent', 'extra_expenses']
const NUM = ['cost', 'supplier_discount_percent', 'extra_expenses']
const money = n => `₪${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString('he-IL')}`
const toForm = p => Object.fromEntries(EDIT.map(k => [k, p[k] ?? (NUM.includes(k) ? 0 : '')]))

export const bundlePartIds = row => (row?.bundle_parts?.parts || []).map(p => p.product_id).filter(Boolean)

export default function BundleModal({ bundle: initial, onClose, onSaved }) {
  const [bundle, setBundle] = useState(initial)
  const [parts, setParts] = useState(null) // רכיבים מה-DB, לפי סדר bundle_parts.parts
  const [forms, setForms] = useState({}) // id → שדות לעריכה
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState('')
  const ids = bundlePartIds(initial)

  async function load() {
    const [c, b] = await Promise.all([
      supabase.from('products').select('*, suppliers(name)').in('id', ids),
      supabase.from('products').select('*, suppliers(name)').eq('id', initial.id).single(),
    ])
    if (c.error || b.error) { setError((c.error || b.error).message); return }
    const byId = new Map(c.data.map(p => [p.id, p]))
    const list = (initial.bundle_parts.parts || []).map(pt => byId.get(pt.product_id) || { missing: true, id: pt.product_id, name: pt.name, sku: pt.sku })
    setParts(list)
    setForms(Object.fromEntries(list.filter(p => !p.missing).map(p => [p.id, toForm(p)])))
    setBundle(b.data)
  }
  useEffect(() => { load() }, [initial.id])

  const set = (id, k, v) => setForms(f => ({ ...f, [id]: { ...f[id], [k]: v } }))
  const changes = (parts || []).filter(p => !p.missing).map(p => {
    const f = forms[p.id] || {}, patch = {}
    for (const k of EDIT) {
      const v = NUM.includes(k) ? (f[k] === '' ? 0 : Number(f[k])) : (f[k] || null)
      const old = NUM.includes(k) ? Number(p[k]) || 0 : (p[k] || null)
      if (v !== old) patch[k] = v
    }
    return { id: p.id, patch }
  }).filter(x => Object.keys(x.patch).length)

  async function save() {
    setError(''); setSavedMsg('')
    for (const { patch } of changes) {
      for (const k of NUM) if (k in patch && (!Number.isFinite(patch[k]) || patch[k] < 0)) { setError('מחיר קנייה, הנחה והוצאות חייבים להיות מספר חיובי'); return }
      if ('supplier_discount_percent' in patch && patch.supplier_discount_percent > 100) { setError('הנחת ספק לא יכולה לעבור 100%'); return }
    }
    setSaving(true)
    // כל רכיב נשמר בנפרד לפי המזהה שלו. עדכון עלות/הנחה ברכיב מפעיל ב-DB חישוב מחדש של עלות הבאנדל
    for (const { id, patch } of changes) {
      const { error: e } = await supabase.from('products').update(patch).eq('id', id)
      if (e) { setSaving(false); setError(e.message); return }
    }
    await load()
    setSaving(false)
    setSavedMsg(changes.length ? 'נשמר. עלות הבאנדל חושבה מחדש מהרכיבים' : 'אין שינויים לשמירה')
    if (changes.length) onSaved?.()
  }

  // חישובים: לכל רכיב לפי הטופס (חי), ולבאנדל כולו
  const price = Number(bundle.price) || 0
  const live = (parts || []).map(p => p.missing ? null : calcProduct({ ...forms[p.id], price: parts.length ? price / parts.length : 0, noShip: true }))
  const complete = parts && parts.length > 0 && parts.every((p, i) => !p.missing && Number(forms[p.id]?.cost) > 0 && live[i])
  const partsCost = live.reduce((a, c) => a + (c?.costAfterDiscount || 0), 0)
  const partsExtra = live.reduce((a, c) => a + (c?.extra || 0), 0)
  const extraTotal = partsExtra + (Number(bundle.extra_expenses) || 0)
  const total = calcProduct({ cost: partsCost, supplier_discount_percent: 0, extra_expenses: extraTotal, price })
  const dbCost = Number(bundle.cost) || 0
  const managed = bundle.bundle_parts?.managed !== false

  const row = (label, value, cls) => (
    <div className="bnd-line"><span>{label}</span><b className={cls}>{value}</b></div>
  )

  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal wide bnd-modal">
        <div className="modal-title-row">
          <h2>{bundle.name} <span className="bundle-badge">🎁 באנדל</span>{price > FREE_SHIP_OVER && <span className="freeship-badge">🚚 משלוח חינם</span>}</h2>
        </div>

        <div className="bnd-head">
          <div><span>מק״ט באתר</span><b dir="ltr">{bundle.sku || '—'}</b></div>
          <div><span>מחיר מכירה למארז (מהאתר)</span><b>{money(price)}</b><small className="cmp-sub"> ללא מע״מ {money(noVat(price))}</small></div>
          <div><span>מלאי באתר</span><b>{bundle.stock_status === 'instock' ? 'במלאי' : bundle.stock_status === 'outofstock' ? 'אזל' : bundle.stock_status || '—'}</b></div>
          <div className="bnd-links">
            {bundle.product_url && <a href={bundle.product_url} target="_blank" rel="noreferrer">צפייה באתר ↗</a>}
            {wpProductEditUrl(bundle.wc_product_id) && <a href={wpProductEditUrl(bundle.wc_product_id)} target="_blank" rel="noreferrer">עריכה בוורדפרס ↗</a>}
          </div>
        </div>
        <div className="cmp-sub" style={{ margin: '6px 0 12px' }}>
          מחיר המכירה מגיע מהאתר. מחירי הקנייה, הספק וההוצאות נשמרים בכל רכיב בנפרד כאן ב-CRM, ולא נשלחים לאתר.
        </div>

        {error && <div className="err-inline">{error}</div>}
        {!parts ? <div className="loading">טוען את רכיבי הבאנדל…</div> : (
          <div className="bnd-cards">
            {parts.map((p, i) => p.missing ? (
              <div key={p.id || i} className="bnd-card">
                <div className="bnd-card-title"><span className="bnd-num">רכיב {i + 1}</span><b>{p.name}</b></div>
                <div className="err-inline">הרכיב לא נמצא במוצרים (מק״ט {p.sku}). יש להריץ סנכרון מוצרים מהאתר.</div>
              </div>
            ) : (
              <div key={p.id} className="bnd-card">
                <div className="bnd-card-title">
                  <span className="bnd-num">רכיב {i + 1}</span>
                  <b>{p.name}</b>
                  <span className="cmp-sub" dir="ltr">{p.sku || '—'}</span>
                </div>
                <div className="fields-grid">
                  <div className="field">
                    <label>ספק</label>
                    <RelationField value={forms[p.id]?.supplier_id} onChange={v => set(p.id, 'supplier_id', v)} relation={{ table: 'suppliers', labelField: 'name' }} />
                  </div>
                  <ProductStock product={p} onChanged={onSaved} />
                  <div className="field full">
                    <label>קישור למוצר באתר הספק</label>
                    <div className="link-input-row">
                      <input type="text" dir="ltr" value={forms[p.id]?.supplier_url || ''} onChange={e => set(p.id, 'supplier_url', e.target.value)} placeholder="https://" />
                      {/^https?:\/\//i.test(String(forms[p.id]?.supplier_url || '').trim())
                        ? <a className="btn-view-link" href={String(forms[p.id].supplier_url).trim()} target="_blank" rel="noopener noreferrer">צפייה אצל הספק ↗</a>
                        : <span className="btn-view-link disabled">אין קישור</span>}
                    </div>
                  </div>
                  <div className="field">
                    <label>מחיר קנייה מהספק (₪, לפני מע״מ)</label>
                    <input type="number" min="0" step="0.01" value={forms[p.id]?.cost ?? ''} onChange={e => set(p.id, 'cost', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>הנחת ספק (%)</label>
                    <input type="number" min="0" max="100" step="0.1" value={forms[p.id]?.supplier_discount_percent ?? ''} onChange={e => set(p.id, 'supplier_discount_percent', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>הוצאות נוספות ליחידה (₪, ללא מע״מ)</label>
                    <input type="number" min="0" step="0.01" value={forms[p.id]?.extra_expenses ?? ''} onChange={e => set(p.id, 'extra_expenses', e.target.value)} />
                  </div>
                </div>
                <div className="bnd-calc">
                  {row('מחיר קנייה ללא מע״מ (אחרי הנחת ספק)', money(live[i].costAfterDiscount))}
                  {row('מחיר קנייה כולל מע״מ', money(live[i].costWithVat))}
                  {live[i].extra > 0 && row('הוצאות נוספות', money(live[i].extra))}
                  <hr />
                  <div className="cmp-sub" title="בהזמנות מהאתר מחיר המארז מתחלק שווה בשווה בין שני הרכיבים">חלק הרכיב במחיר המארז (חלוקה שווה, כמו בהזמנות):</div>
                  {row('מחיר מכירה ללא מע״מ', money(live[i].priceNoVat))}
                  {row('עמלת סליקה (0.75%)', `−${money(live[i].clearingFee)}`, 'neg')}
                  {Number(forms[p.id]?.cost) > 0
                    ? row('רווח הרכיב (בלי משלוח)', `${money(live[i].profit)} (${live[i].margin}%)`, live[i].profit >= 0 ? 'pos' : 'neg')
                    : <div className="cmp-sub">לא הוזן מחיר קנייה לרכיב</div>}
                </div>
              </div>
            ))}
          </div>
        )}

        {parts && (
          <div className="summary-card bnd-total">
            <b className="bnd-total-title">סיכום עלויות ורווחיות של הבאנדל</b>
            {row('מחיר מכירה ללא מע״מ', money(total.priceNoVat))}
            {parts.map((p, i) => !p.missing && row(`מחיר קנייה: ${p.sku || p.name}`, `−${money(live[i].costAfterDiscount)}`, 'neg'))}
            {extraTotal > 0 && row('הוצאות נוספות (רכיבים ובאנדל)', `−${money(extraTotal)}`, 'neg')}
            {row('עמלת סליקה ללא מע״מ (0.75%)', `−${money(total.clearingFee)}`, 'neg')}
            {total.shipCost > 0 && row(`הובלה (משלוח חינם מעל ₪${FREE_SHIP_OVER})`, `−${money(total.shipCost)}`, 'neg')}
            <div className="cmp-sub">לידיעה: עלות כוללת כולל מע״מ {money(live.reduce((a, c) => a + (c?.costWithVat || 0), 0))}</div>
            <hr />
            {complete
              ? row('רווח סופי למארז', `${money(total.profit)} ללא מע״מ (${total.margin}%)`, total.profit >= 0 ? 'pos' : 'neg')
              : <div className="err-inline" style={{ margin: 0 }}>חסר מחיר קנייה באחד הרכיבים, לכן הרווח עוד לא סופי</div>}
            {!managed && Math.abs(dbCost - partsCost) > 0.01 && (
              <div className="cmp-sub" style={{ marginTop: 6 }}>
                ⚠ במוצר הבאנדל עצמו נשמרה עלות ידנית ({money(dbCost)}), ולכן היא לא מתעדכנת מהרכיבים. ברשימת המוצרים הרווח מחושב לפיה.
              </div>
            )}
          </div>
        )}

        {savedMsg && <div className="cmp-sub" style={{ margin: '8px 0', fontWeight: 700 }}>✓ {savedMsg}</div>}
        <ProductOrders product={bundle} />

        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>סגירה</button>
          <button className="btn btn-primary" disabled={saving || !parts} onClick={save}>{saving ? 'שומר…' : changes.length ? `שמירת ${changes.length === 1 ? 'רכיב אחד' : `${changes.length} רכיבים`}` : 'שמירה'}</button>
        </div>
      </div>
    </div>
  )
}
