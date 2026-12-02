import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import StockOut from './StockOut'

// כמה זמין במלאי, בתוך חלון העריכה של המוצר ליד השם. המספר לתצוגה בלבד (עדכון: "ספירת מלאי" בדף המלאי).
// משם אפשר גם לרשום קד״מ, פחת, נלקח בעלות או סיטונאות
export default function ProductStock({ product, onChanged }) {
  const [s, setS] = useState(null) // { stock, reserved, incoming } | { parent: true }
  const [error, setError] = useState('')
  const [out, setOut] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    async function load() {
      if (product.wc_product_id) {
        const { count, error: e } = await supabase.from('products').select('id', { count: 'exact', head: true }).eq('wc_parent_id', product.wc_product_id)
        if (e) throw e
        if (count) return { parent: true }
      }
      // מוצר שאוחד למוצר אחר: הכמויות נספרות במוצר שאליו אוחד
      const { data: m, error: e1 } = await supabase.from('product_merges').select('into_product_id').eq('from_product_id', product.id).maybeSingle()
      if (e1) throw e1
      const { data, error: e2 } = await supabase.from('product_stock').select('stock, reserved, incoming').eq('product_id', m?.into_product_id || product.id).single()
      if (e2) throw e2
      return { product_id: m?.into_product_id || product.id, stock: Number(data.stock) || 0, reserved: Number(data.reserved) || 0, incoming: Number(data.incoming) || 0 }
    }
    load().then(x => { if (alive) setS(x) }).catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [product.id, version])

  return (
    <div className="field">
      <label>זמין במלאי</label>
      {error ? <div className="err-inline">{error}</div>
        : !s ? <div className="cmp-sub">טוען…</div>
        : s.parent ? <div className="cmp-sub">המלאי נספר בכל וריאציה בנפרד</div>
        : <div className="stock-box"><b className={s.stock < 0 ? 'neg' : s.stock > 0 ? 'pos' : ''}>{s.stock < 0 ? `חסר ${-s.stock}` : s.stock}</b>
            {s.stock > 0 && <button type="button" className="cmp-tool" title="קד״מ, פחת, נלקח בעלות, סיטונאות או החזרה לספק" onClick={() => setOut(true)}>🎁 קד״מ / פחת / בעלות</button>}</div>}
      {s && (s.reserved > 0 || s.incoming > 0) && (
        <div className="cmp-sub">
          {[s.reserved > 0 && `אחרי הורדת ${s.reserved} שמוזמנים בהזמנות פתוחות`, s.incoming > 0 && `בדרך מהספק: ${s.incoming}`].filter(Boolean).join(' · ')}
        </div>
      )}
      {out && <StockOut product={{ product_id: s.product_id, name: product.name, sku: product.sku || '', stock: s.stock }} onClose={() => setOut(false)} onSaved={() => { setVersion(v => v + 1); onChanged?.() }} />}
    </div>
  )
}
