import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { formatDateTime } from '../lib/format'

// לוג סטטוסים של הזמנה: מתי השתנה סטטוס טיפול, מתי סומן מוכן / נחרט, מתי הוחלפה חברת משלוחים או תאריך מסירה.
// נרשם אוטומטית בבסיס הנתונים (order_status_log), גם כששינוי מגיע מהאתר או ממערכת אחרת
const ICON = { 'טיפול': '📋', 'מוכן': '✒️', 'משלוח': '🚚', 'מסירה': '📅' }

export default function OrderLog({ order }) {
  const key = String(order.wc_order_id || order.id)
  const [rows, setRows] = useState(null)
  async function load() {
    const { data } = await supabase.from('order_status_log').select('id, kind, text, changed_by, changed_at').eq('order_key', key).order('changed_at', { ascending: false })
    setRows(data || [])
  }
  useEffect(() => { load() }, [key])
  useLiveReload(load, ['order_status_log'])
  return (
    <div className="order-log">
      <h4>לוג סטטוסים</h4>
      {rows === null ? <div className="cmp-sub">טוען...</div> : <>
        {rows.map(r => (
          <div key={r.id} className="order-log-row">
            <span className="order-log-when">{formatDateTime(r.changed_at)}</span>
            <span>{ICON[r.kind] || '•'} {r.text}</span>
            {r.changed_by && <span className="cmp-sub">{r.changed_by}</span>}
          </div>
        ))}
        {order.order_date && <div className="order-log-row"><span className="order-log-when">{formatDateTime(order.order_date)}</span><span>🧾 ההזמנה נקלטה</span></div>}
        {rows.length === 0 && <div className="cmp-sub">עוד לא נרשמו שינויי סטטוס. מכאן והלאה כל שינוי יירשם כאן עם התאריך והשעה.</div>}
      </>}
    </div>
  )
}
