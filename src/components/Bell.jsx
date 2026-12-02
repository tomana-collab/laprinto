import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useLiveReload } from '../lib/useLive'
import { useNav } from '../contexts/NavContext'
import { MODULES } from '../modules/moduleConfigs'
import { groupOrders } from '../lib/orders'
import { calcOrder } from '../lib/pricing'
import { NOTIFICATIONS_CHANGED } from '../pages/Notifications'

// פעמון עליון: כל מה שדורש טיפול. הזמנות שחסר בהן מחיר קנייה, משימות פתוחות והודעות שלא נקראו.
const URGENT = 'גבוהה'
// הזמנות מלפני התאריך הזה (ספטמבר והקודמים) לא מוצגות בפעמון
const FROM = '2026-10-01'

export default function Bell({ onOpenPage }) {
  const { openRecord } = useNav()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState({ orders: [], tasks: [], unread: 0 })
  const box = useRef(null)

  async function load() {
    const cfg = MODULES.orders
    const [o, t, n] = await Promise.all([
      supabase.from('orders').select(cfg.selectQuery).order('order_date', { ascending: false }).limit(1500),
      supabase.from('tasks').select('id, title, priority, due_date, status').neq('status', 'הושלם').order('due_date', { ascending: true, nullsFirst: false }).limit(50),
      supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
    ])
    const groups = groupOrders((o.data || []).filter(cfg.rowFilter)).filter(g => String(g.order_date || '').slice(0, 10) >= FROM)
    const orders = []
    for (const g of groups) {
      const c = calcOrder(g)
      if (c.cost !== null || c.promoOnly) continue
      const lines = g.lines || [g]
      orders.push({
        id: g.id, num: g.order_number, customer: g.customer_name, date: g.order_date ? String(g.order_date).slice(0, 10).split('-').reverse().join('.') : '', paid: c.paid,
        items: c.missing.map(name => ({ name, product_id: lines.find(l => (l.products?.name || l.product_name) === name)?.product_id || null })),
      })
    }
    setData({ orders, tasks: t.data || [], unread: n.count || 0 })
  }
  useEffect(() => { load() }, [])
  useEffect(() => { window.addEventListener(NOTIFICATIONS_CHANGED, load); return () => window.removeEventListener(NOTIFICATIONS_CHANGED, load) }, [])
  useLiveReload(load, ['orders', 'products', 'tasks', 'notifications'])

  useEffect(() => {
    if (!open) return undefined
    const off = e => { if (box.current && !box.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', off)
    return () => document.removeEventListener('mousedown', off)
  }, [open])

  const urgentTasks = data.tasks.filter(t => t.priority === URGENT)
  const count = data.orders.length + data.tasks.length + data.unread
  const go = fn => { setOpen(false); fn() }

  return (
    <div className="bell" ref={box}>
      <button type="button" className="bell-btn" title="התראות: מה דורש טיפול" aria-label="התראות" onClick={() => setOpen(o => !o)}>
        🔔{count > 0 && <span className={`bell-count ${data.orders.length || urgentTasks.length ? 'urgent' : ''}`}>{count}</span>}
      </button>
      {open && (
        <div className="bell-pop" role="dialog" aria-label="התראות">
          {count === 0 && <div className="cmp-sub" style={{ padding: 14 }}>אין מה לטפל בו כרגע 🎉</div>}

          {data.orders.length > 0 && <>
            <div className="bell-h urgent">⚠️ חסר מחיר קניה · {data.orders.length} הזמנות</div>
            {data.orders.map(o => (
              <div key={o.id} className="bell-row">
                <button type="button" className="link-btn" onClick={() => go(() => openRecord('orders', o.id))}>{o.num ? `הזמנה #${o.num}` : `הזמנה ידנית ${o.date}`}{o.customer ? ` · ${o.customer}` : ''}{!o.num && o.paid ? ` · ₪${o.paid}` : ''}</button>
                <div className="cmp-sub">{o.items.map((it, i) => (
                  <span key={i}>{i > 0 && ', '}{it.product_id
                    ? <button type="button" className="link-btn" onClick={() => go(() => openRecord('products', it.product_id))}>{it.name}</button>
                    : <span title="לא מקושר למוצר ב-CRM: פתח את ההזמנה וקשר מוצר">{it.name && it.name !== '?' ? `${it.name} (לא מקושר למוצר)` : 'בלי מוצר'}</span>}</span>
                ))}</div>
              </div>
            ))}
          </>}

          {data.tasks.length > 0 && <>
            <div className={`bell-h ${urgentTasks.length ? 'urgent' : ''}`}>✓ משימות פתוחות · {data.tasks.length}{urgentTasks.length ? ` (${urgentTasks.length} בעדיפות גבוהה)` : ''}</div>
            {data.tasks.slice(0, 8).map(t => (
              <div key={t.id} className="bell-row">
                <button type="button" className="link-btn" onClick={() => go(() => openRecord('tasks', t.id))}>{t.priority === URGENT ? '🔥 ' : ''}{t.title}</button>
                {t.due_date && <div className="cmp-sub">יעד: {t.due_date.split('-').reverse().join('.')}</div>}
              </div>
            ))}
            {data.tasks.length > 8 && <div className="bell-row"><button type="button" className="link-btn" onClick={() => go(() => onOpenPage('tasks'))}>עוד {data.tasks.length - 8} משימות...</button></div>}
          </>}

          {data.unread > 0 && <>
            <div className="bell-h">🔔 הודעות חשובות</div>
            <div className="bell-row"><button type="button" className="link-btn" onClick={() => go(() => onOpenPage('notifications'))}>{data.unread} הודעות שלא נקראו</button></div>
          </>}
        </div>
      )}
    </div>
  )
}
