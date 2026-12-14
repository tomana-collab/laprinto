import { useEffect, useState } from 'react'
import { useAuth } from './contexts/AuthContext'
import Login from './pages/Login'
import SettingsLoader from './components/SettingsLoader'
import MfaGate from './pages/MfaGate'
import Settings from './pages/Settings'
import Restock from './pages/Restock'
import Dashboard from './pages/Dashboard'
import MonthlySummary from './pages/MonthlySummary'
import Bundles from './pages/Bundles'
import Receipts from './pages/Receipts'
import Ledger from './pages/Ledger'
import Inventory from './pages/Inventory'
import Competitors from './pages/Competitors'
import Notifications from './pages/Notifications'
import ProfitCalc from './pages/ProfitCalc'
import Shipments from './pages/Shipments'
import Sidebar from './components/Sidebar'
import JobAlert from './components/JobAlert'
import SwapCalc from './pages/SwapCalc'
import Bell from './components/Bell'
import GenericModule from './modules/GenericModule'
import { MODULES } from './modules/moduleConfigs'
import { NavProvider } from './contexts/NavContext'

const PAGES = ['dashboard', 'settings', 'bundles', 'receipts', 'ledger', 'inventory', 'competitors', 'restock', 'notifications', 'calculator', 'shipments', 'monthly', 'swap']
const isPage = k => PAGES.includes(k) || !!MODULES[k]

// הדף הפעיל נשמר ב-hash של ה-URL, כך שרענון (או חזרה אחורה) נשארים על אותו דף
function pageFromHash() {
  // כתובת ישירה כמו /competitors → מתורגמת ל-hash (ה-CRM עובד בניווט לפי hash)
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '')
  if (path && isPage(path)) { window.history.replaceState(null, '', '/#/' + path); return path }
  const k = decodeURIComponent(window.location.hash.replace(/^#\/?/, ''))
  if (k === 'suppliers') return 'ledger' // פרטי הספקים אוחדו לתוך דף הספקים
  if (k === 'expenses') return 'receipts' // ההוצאות הכלליות אוחדו לתוך קליטת תעודות
  return isPage(k) ? k : 'orders'
}

export default function App() {
  const { loading, user } = useAuth()
  const [active, setActive] = useState(pageFromHash)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [focus, setFocus] = useState(null) // { module, id } — רשומה לפתוח לעריכה אחרי מעבר מודול

  useEffect(() => {
    const want = '#/' + active
    const h = window.location.hash
    // לא דורסים hash של Supabase Auth (קישור איפוס סיסמה / אימות), רק hash ריק או שלנו
    if (h !== want && (h === '' || h.startsWith('#/'))) window.history.pushState(null, '', want)
  }, [active])

  useEffect(() => {
    const onPop = () => { setFocus(null); setActive(pageFromHash()) }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  if (loading) return <div className="loading">טוען...</div>
  if (!user) return <Login />

  const openRecord = (module, id) => { if (!module || !id) return; setFocus({ module, id }); setActive(module) }
  const select = key => { setFocus(null); setActive(key) }

  return (
    <MfaGate>
    <SettingsLoader>
    <NavProvider value={{ openRecord }}>
    <div className="layout">
      <Sidebar
        active={active}
        onSelect={select}
        mobileOpen={mobileOpen}
        onClose={() => setMobileOpen(false)}
      />
      <main>
        <button className="mobile-menu-btn" onClick={() => setMobileOpen(true)}>☰ תפריט</button>
        <Bell onOpenPage={select} />
        <JobAlert />
        {active === 'settings' ? <Settings />
          : active === 'dashboard' ? <Dashboard />
          : active === 'monthly' ? <MonthlySummary />
          : active === 'bundles' ? <Bundles />
          : active === 'receipts' ? <Receipts focusId={focus?.module === 'receipts' ? focus.id : null} />
          : active === 'ledger' ? <Ledger />
          : active === 'inventory' ? <Inventory />
          : active === 'restock' ? <Restock />
          : active === 'competitors' ? <Competitors />
          : active === 'notifications' ? <Notifications />
          : active === 'calculator' ? <ProfitCalc />
          : active === 'swap' ? <SwapCalc />
          : active === 'shipments' ? <Shipments />
          : <GenericModule key={active} config={MODULES[active]} focusId={focus?.module === active ? focus.id : null} />}
      </main>
    </div>
    </NavProvider>
    </SettingsLoader>
    </MfaGate>
  )
}
