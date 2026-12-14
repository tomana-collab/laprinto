import { Fragment, useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { MODULES } from '../modules/moduleConfigs'
import { useAuth } from '../contexts/AuthContext'
import { NOTIFICATIONS_CHANGED } from '../pages/Notifications'
import Logo from './Logo'

// הנה״ח: קליטת תעודות (כולל הוצאות כלליות), ספקים (פרטים, יתרות, כרטסת ותשלומים) ומחשבון רווח
const BOOK_GROUP = ['monthly', 'receipts', 'ledger', 'calculator']
const STOCK_GROUP = ['inventory', 'products', 'competitors', 'restock', 'swap']
const DEV_GROUP = ['tasks', 'ideas', 'opportunities', 'trends']

export default function Sidebar({ active, onSelect, mobileOpen, onClose }) {
  const { user, signOut, signOutAllDevices } = useAuth()
  const [role, setRole] = useState(null) // null עד שנטען, כדי לא להבזיק תפריטים אדמין לפני שידוע שהם מותרים

  useEffect(() => {
    if (!user?.email) return
    supabase.from('team_members').select('role').ilike('email', user.email).maybeSingle()
      .then(({ data }) => setRole(data?.role || null))
  }, [user?.email])

  // הדגל: מספר ההודעות החשובות שלא נקראו. נטען בכניסה, בכל מעבר דף ואחרי סימון נקרא (בלי רענון מחזורי)
  const [unread, setUnread] = useState(0)
  useEffect(() => {
    const load = () => supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
      .then(({ count }) => setUnread(count || 0))
    load()
    window.addEventListener(NOTIFICATIONS_CHANGED, load)
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, load)
  }, [active])

  const [openGroups, setOpenGroups] = useState({})
  const isAdmin = role === 'אדמין'

  // סדר התפריט. מארזים וקליטת תעודות נשארים ליד המוצרים והמלאי שהם שייכים אליהם.
  // משתמשים — בתוך עמוד ההגדרות (לאדמין).
  const PAGES = {
    dashboard: { icon: '📊', label: 'דאשבורד', admin: true },
    notifications: { icon: '🔔', label: 'הודעות חשובות' },
    competitors: { icon: '🔎', label: 'השוואת מחירים' },
    bundles: { icon: '🎁', label: 'מארזים' },
    inventory: { icon: '🗃️', label: 'מלאי' },
    restock: { icon: '🧩', label: 'השלמת מוצרים' },
    monthly: { icon: '🗓️', label: 'סיכומים חודשיים', admin: true },
    receipts: { icon: '📥', label: 'קליטת תעודות' },
    ledger: { icon: '🏢', label: 'ספקים' },
    calculator: { icon: '🧮', label: 'מחשבון רווח' },
    swap: { icon: '🔁', label: 'מחשבון החלפות' },
    shipments: { icon: '🚚', label: 'משלוחים' },
  }
  // 'notifications' (הודעות מבדיקת מלאי הספק) הוסר מהתפריט: מלאי אצל הספק לא מוצג בפורטל
  const ORDER = ['dashboard', 'orders', 'shipments', 'stock', 'book', 'dev']

  const item = key => {
    if (key === 'stock') return group('stock', '📦', 'מלאי ומוצרים', STOCK_GROUP)
    if (key === 'book') return group('book', '📒', 'הנה״ח', BOOK_GROUP)
    if (key === 'dev') return group('dev', '🚀', 'פיתוח העסק', DEV_GROUP)
    const page = PAGES[key] || MODULES[key]
    if (!page) return null
    if ((page.admin || page.adminOnly) && !isAdmin) return null
    return (
      <button key={key} className={active === key ? 'active' : ''} onClick={() => { onSelect(key); onClose() }}>
        <span className="nav-icon">{page.icon}</span> {page.label}
        {key === 'notifications' && unread > 0 && <span className="nav-badge">{unread}</span>}
      </button>
    )
  }
  // קבוצה נפתחת בתפריט. כשדף מתוכה פעיל היא תמיד פתוחה
  const group = (id, icon, label, keys) => {
    const open = openGroups[id] || keys.includes(active)
    return (
      <Fragment key={id}>
        <button className={`nav-group ${open ? 'open' : ''}`} onClick={() => setOpenGroups(g => ({ ...g, [id]: !g[id] }))}>
          <span className="nav-icon">{icon}</span> {label} <span className="chev">◀</span>
        </button>
        {open && <div className="nav-sub">{keys.map(item)}</div>}
      </Fragment>
    )
  }

  return (
    <>
      {mobileOpen && <div className="sidebar-scrim" onClick={onClose} />}
      <aside className={`sidebar ${mobileOpen ? 'open' : ''}`}>
        {/* לחיצה על הלוגו חוזרת למסך הראשי (ההזמנות, המסך שנפתח בכניסה) */}
        <button type="button" className="sidebar-brand" title="חזרה למסך הראשי" onClick={() => { onSelect('orders'); onClose() }}>
          <Logo />
          <span>CRM פנימי</span>
        </button>
        <nav>
          {ORDER.map(item)}
        </nav>
        <div className="sidebar-footer">
          <button
            className={`settings-btn ${active === 'settings' ? 'active' : ''}`}
            onClick={() => { onSelect('settings'); onClose() }}
          >⚙️ הגדרות</button>
          <div className="user-line">{user?.email}</div>
          <button className="signout" onClick={signOut}>התנתקות</button>
          <button className="signout" onClick={() => { if (window.confirm('להתנתק מכל המכשירים והדפדפנים שמחוברים לחשבון הזה?')) signOutAllDevices() }}>התנתקות מכל המכשירים</button>
        </div>
      </aside>
    </>
  )
}
