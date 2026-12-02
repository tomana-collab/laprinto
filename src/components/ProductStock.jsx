import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { openingForCount } from '../lib/stockValue'

// המלאי של המוצר בתוך חלון העריכה, ליד השם, עם עדכון לפי מה שיש בפועל במחסן (כמו "ספירת מלאי").
// נשמר מיד, בלי קשר לכפתור השמירה של המוצר
export default function ProductStock({ product, onChanged }) {
  const [s, setS] = useState(null) // שורה מ-product_stock | { parent: true }
  const [error, setError] = useState('')
  const [actual, setActual] = useState(null) // null = לא בעריכה
  const [saving, setSaving] = useState(false)

  async function fetchStock() {
    // מוצר שאוחד למוצר אחר: הכמויות נספרות במוצר שאליו אוחד
    const { data: m, error: e1 } = await supabase.from('product_merges').select('into_product_id').eq('from_product_id', product.id).maybeSingle()
    if (e1) throw e1
    const { data, error: e2 } = await supabase.from('product_stock').select('*').eq('product_id', m?.into_product_id || product.id).single()
    if (e2) throw e2
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, k === 'product_id' ? v : Number(v) || 0]))
  }
  async function load() {
    try {
      if (product.wc_product_id) {
        const { count, error: e } = await supabase.from('products').select('id', { count: 'exact', head: true }).eq('wc_parent_id', product.wc_product_id)
        if (e) throw e
        if (count) { setS({ parent: true }); return }
      }
      setS(await fetchStock()); setError('')
    } catch (e) { setError(e.message) }
  }
  useEffect(() => { load() }, [product.id])

  async function save() {
    const n = Number(actual)
    if (actual === '' || !Number.isInteger(n) || n < 0) { setError('צריך להזין מספר שלם, 0 ומעלה'); return }
    setSaving(true); setError('')
    try {
      const now = await fetchStock() // מספרים עדכניים, למקרה שנכנסה הזמנה בזמן שהחלון היה פתוח
      const { error: e } = await supabase.from('products').update({ opening_stock: openingForCount(now, n) }).eq('id', now.product_id)
      if (e) throw e
      setActual(null); await load(); onChanged?.()
    } catch (e) { setError(e.message) }
    setSaving(false)
  }

  const physical = s && !s.parent ? s.stock + s.reserved : 0
  return (
    <div className="field">
      <label>{actual === null ? 'במלאי' : 'כמה יש בפועל במחסן'}</label>
      {s?.parent ? <div className="cmp-sub">המלאי נספר בכל וריאציה בנפרד</div>
        : !s ? <div className="cmp-sub">{error ? '—' : 'טוען…'}</div>
        : actual === null ? (
          <div className="stock-box">
            <b className={s.stock < 0 ? 'neg' : s.stock > 0 ? 'pos' : ''}>{s.stock < 0 ? `חסר ${-s.stock}` : s.stock}</b>
            <button type="button" className="cmp-tool" onClick={() => { setError(''); setActual(String(Math.max(0, physical))) }}>עדכון מלאי</button>
          </div>
        ) : (
          <div className="stock-box">
            <input type="number" min="0" step="1" autoFocus value={actual} onChange={e => setActual(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save() }} />
            <button type="button" className="cmp-tool" disabled={saving} onClick={save}>{saving ? 'שומר…' : 'שמירת מלאי'}</button>
            <button type="button" className="link-btn" onClick={() => { setActual(null); setError('') }}>ביטול</button>
          </div>
        )}
      {s && !s.parent && (s.reserved > 0 || s.incoming > 0) && (
        <div className="cmp-sub">
          {s.reserved > 0 && <>{s.reserved} מוזמנים בהזמנות פתוחות ויורדים מהמלאי. במחסן לפני הורדתם: {physical}</>}
          {s.reserved > 0 && s.incoming > 0 && ' · '}
          {s.incoming > 0 && <>בדרך מהספק: {s.incoming}</>}
        </div>
      )}
      {error && <div className="err-inline">{error}</div>}
    </div>
  )
}
