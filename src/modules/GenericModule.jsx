import { inCategory, categoryOptions } from '../lib/category'
import { Fragment, useEffect, useMemo, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '../supabaseClient'
import { useAuth } from '../contexts/AuthContext'
import { calcProduct, FREE_SHIP_OVER, calcOrder, receiptsTotalNoVat, replacedLineIds, giveawayLineIds, noVat, expenseNoVat, expensesInRange, SUPPLIER_RETURN, returnsInRange, returnNet, WHOLESALE, calcWholesale, wholesaleDay } from '../lib/pricing'
import ExportButtons from '../components/ExportButtons'
import { printPackingSlip } from '../lib/exportPdf'
import ProductImg from '../components/ProductImg'
import ReplacedTag from '../components/ReplacedTag'
import { lineStockMap, lineStockTip, groupOrders, engravingText, variationText } from '../lib/orders'
import ProductStock from '../components/ProductStock'
import BundleModal from '../components/BundleModal'
import ReadyButton from '../components/ReadyButton'
import OrderLog from '../components/OrderLog'
import LineCostPicker from '../components/LineCostPicker'
import { periodFinance } from '../lib/finance'
import { periodChoices, rangeOf, periodName, currentMonthKey } from '../lib/periods'
import { isCountedOrder, ORDER_STATUS_LABELS, FINANCE_START, formatDate, formatDateDots } from '../lib/format'
import { useNav } from '../contexts/NavContext'
import { useLiveReload } from '../lib/useLive'
import { wpOrderEditUrl, wpProductEditUrl } from '../lib/site'

// שדות manualOnly (מסונכרנים מהאתר) לא ניתנים לעריכה בהזמנת אתר
const editableFields = (config, rec) => config.fields.filter(f => !(f.manualOnly && rec?.wc_order_id))

export function emptyForm(config) {
  const f = {}
  config.fields.forEach(fld => { f[fld.key] = fld.default || '' })
  return f
}

// שמירת רשומה (חדשה או קיימת) לפי הגדרות המודול. מחזיר הודעת שגיאה או null. משמש גם את ההוצאות שבקליטת תעודות
export async function saveRecord(config, editing, form, email) {
  const payload = { ...form }
  const fields = editableFields(config, editing)
  fields.forEach(fld => {
    if (fld.type === 'number') payload[fld.key] = payload[fld.key] === '' ? 0 : Number(payload[fld.key])
    if (fld.type === 'date' && payload[fld.key] === '') payload[fld.key] = null
    if (fld.type === 'file' && payload[fld.key] === '') payload[fld.key] = null
    if (fld.type === 'checkbox') payload[fld.key] = !!payload[fld.key]
    if (fld.type === 'relation' && payload[fld.key] === '') payload[fld.key] = null
  })

  for (const fld of fields) {
    if (fld.type === 'file' && payload[fld.key] instanceof File) {
      const file = payload[fld.key]
      // ל-Storage מותרים רק תווי ASCII ב-key, אז שם הקובץ המקורי (שיכול לכלול עברית) לא
      // נכנס לנתיב — רק הסיומת שלו, כדי למנוע "Invalid key" בהעלאות עם שם עברי/מיוחד
      const extMatch = file.name.match(/\.([a-zA-Z0-9]+)$/)
      const ext = extMatch ? `.${extMatch[1]}` : ''
      const path = `${config.table}/${fld.key}/${crypto.randomUUID()}${ext}`
      const { error: upErr } = await supabase.storage.from('attachments').upload(path, file)
      if (upErr) return upErr.message
      payload[fld.key] = path
    }
  }

  if (editing?.id) {
    // הזמנה מאוחדת: העדכון חל על כל שורות הפריט שלה
    const { error } = await supabase.from(config.table).update(payload).in('id', editing.line_ids || [editing.id])
    return error?.message || null
  }
  payload.created_by = email || ''
  if (config.beforeInsert) {
    const msg = await config.beforeInsert(payload)
    if (msg) return msg
  }
  if (config.statusField && !payload[config.statusField]) payload[config.statusField] = config.statusOptions[0]
  const { error } = await supabase.from(config.table).insert(payload)
  return error?.message || null
}

export default function GenericModule({ config, focusId = null }) {
  const { user } = useAuth()
  const nav = useNav()
  const [rows, setRows] = useState(null)
  const [extra, setExtra] = useState(null) // נתוני עזר לעמודות (config.extraLoad), למשל מלאי להזמנות
  const [error, setError] = useState('')
  const [editing, setEditing] = useState(null) // row being edited, or {} for new, or null for closed
  const [statusFilter, setStatusFilter] = useState('הכל')
  const [search, setSearch] = useState('')
  const [filterValues, setFilterValues] = useState({})
  const [syncing, setSyncing] = useState(false)
  const [syncMsg, setSyncMsg] = useState('')
  const [selected, setSelected] = useState(() => new Set()) // מזהי שורות מסומנות לפעולה בכמות
  const [expanded, setExpanded] = useState(() => new Set()) // שורות פתוחות לפירוט (config.expandRender), למשל הזמנה עם כמה מוצרים
  const toggleExpand = id => setExpanded(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  // מיון בלחיצה על כותרת: ראשונה מהגדול לקטן, שנייה מהקטן לגדול, שלישית מבטלת
  const [sort, setSort] = useState({ key: null, dir: 'desc' })
  const toggleSort = key => setSort(s => s.key !== key ? { key, dir: 'desc' } : s.dir === 'desc' ? { key, dir: 'asc' } : { key: null, dir: 'desc' })

  function setFilter(key, val) { setFilterValues(v => ({ ...v, [key]: val })) }

  async function load() {
    setError('')
    const { data, error } = await supabase
      .from(config.table)
      .select(config.selectQuery || '*')
      .order(config.orderBy || 'created_at', { ascending: false })
    if (error) setError(error.message)
    else setRows(data)
    if (config.extraLoad) setExtra(await config.extraLoad(supabase))
  }

  useEffect(() => { load() }, [config.table])
  // מסך הזמנות: המלאי ליד כל מוצר מתעדכן מיד כשנקלטת תעודה או מגיעה הזמנה (config.liveTables)
  useLiveReload(load, config.liveTables || [])

  // אחרי הוספה/מחיקה של שורת פריט בתוך חלון ההזמנה: טוען מחדש ומשאיר את החלון פתוח על ההזמנה המעודכנת
  async function reloadOpenOrder() {
    const { data, error } = await supabase.from(config.table).select(config.selectQuery || '*').order(config.orderBy || 'created_at', { ascending: false })
    if (error) { setError(error.message); return }
    setRows(data)
    if (config.extraLoad) setExtra(await config.extraLoad(supabase))
    const base = config.rowFilter ? data.filter(config.rowFilter) : data
    const fresh = groupOrders(base).find(g => editing?.wc_order_id ? g.wc_order_id === editing.wc_order_id : g.id === editing?.id)
    if (fresh) setEditing(fresh)
  }

  // מעבר ממודול אחר (למשל הזמנה → מוצר): פותח את הרשומה לעריכה ברגע שהנתונים נטענו
  useEffect(() => {
    if (!focusId || !rows) return
    // בהזמנה עם כמה מוצרים: גם מזהה של שורה אחרת בהזמנה פותח את ההזמנה
    const row = rows.find(r => r.id === focusId || r.line_ids?.includes(focusId))
    if (row) setEditing(row)
  }, [focusId, rows === null])

  async function handleSave(form) {
    const msg = await saveRecord(config, editing, form, user?.email)
    if (msg) { setError(msg); return }
    setEditing(null)
    load()
  }

  async function handleSync() {
    setSyncing(true)
    setSyncMsg('')
    setError('')
    const { data, error } = await supabase.functions.invoke(config.syncFunction, { body: config.syncBody || {} })
    setSyncing(false)
    if (error) {
      let msg = error.message
      if (error instanceof FunctionsHttpError) {
        const body = await error.context.json().catch(() => null)
        if (body?.error) msg = body.error
      }
      setError(msg)
      return
    }
    const r = data?.[config.syncBody?.target || 'products'] || {}
    setSyncMsg(`סונכרנו ${r.total ?? 0} ${config.syncNoun || 'רשומות'} מהאתר: ${r.inserted ?? 0} חדשות, ${r.updated ?? 0} עודכנו${r.errors?.length ? `, ${r.errors.length} שגיאות (${r.errors[0]})` : ''}`)
    load()
  }

  async function handleDelete(id) {
    const ids = editing?.line_ids || [id]
    const { error } = await supabase.from(config.table).delete().in('id', ids)
    if (error) { setError(error.message); return }
    setEditing(null)
    load()
  }

  async function handleStatusChange(id, status) {
    const { error } = await supabase.from(config.table).update({ [config.statusField]: status }).eq('id', id)
    if (error) { setError(error.message); return }
    load()
  }

  const idsOf = row => row.line_ids || [row.id]
  async function bulkDelete(list) {
    const n = list.length
    if (!window.confirm(`למחוק ${n} ${config.bulkNoun || 'רשומות'}? אי אפשר לבטל.${config.bulkSyncNote ? `\n${config.bulkSyncNote}` : ''}`)) return
    const { error } = await supabase.from(config.table).delete().in('id', list.flatMap(idsOf))
    if (error) { setError(error.message); return }
    setSelected(new Set()); load()
  }
  const bulkStatuses = [].concat(config.bulkStatus || [])
  async function bulkSetStatus(list, status, bs) {
    if (!status) return
    const label = bs.labels?.[status] || status
    if (!window.confirm(`לעדכן ${list.length} ${config.bulkNoun || 'רשומות'} לסטטוס "${label}"?${config.bulkSyncNote ? `\n${config.bulkSyncNote}` : ''}`)) return
    const { error } = await supabase.from(config.table).update({ [bs.field]: status === 'true' ? true : status === 'false' ? false : status }).in('id', list.flatMap(idsOf))
    if (error) { setError(error.message); return }
    setSelected(new Set()); load()
  }

  // איחוד הזמנות ב-CRM בלבד (לא באתר): השורות של ההזמנות האחרות מצטרפות להזמנה הראשונה (הישנה ביותר) מהאתר
  async function mergeOrders(list) {
    const site = list.filter(o => o.wc_order_id).sort((a, b) => String(a.order_date || '').localeCompare(String(b.order_date || '')))
    if (!site.length) { window.alert('אפשר לאחד רק כשלפחות אחת ההזמנות שנבחרו היא הזמנה מהאתר.'); return }
    const main = site[0]
    const names = list.map(o => o.order_number ? `#${o.order_number}` : 'ידנית').join(' + ')
    if (!window.confirm(`לאחד את ההזמנות ${names} להזמנה אחת (#${main.order_number})?\nהאיחוד רק ב-CRM, באתר ההזמנות נשארות נפרדות. אפשר לבטל את האיחוד מתוך ההזמנה.`)) return
    const ids = list.filter(o => o !== main).flatMap(idsOf)
    const { error } = await supabase.from(config.table).update({ merged_into_wc_order_id: main.wc_order_id }).in('id', ids)
    if (error) { setError(error.message); return }
    setSelected(new Set()); load()
  }

  if (rows === null && error) return <div className="err-inline">שגיאה בטעינת {config.label}: {error}</div>
  if (rows === null) return <div className="loading">טוען {config.label}...</div>

  // הזמנות: שורות פריט מאותה הזמנת אתר מאוחדות להזמנה אחת
  const baseRows = config.rowFilter ? rows.filter(config.rowFilter) : rows
  const viewRows = config.groupOrders ? groupOrders(baseRows) : baseRows

  let filtered = (config.statusField && statusFilter !== 'הכל')
    ? viewRows.filter(r => r[config.statusField] === statusFilter)
    : viewRows

  if (config.searchField && search.trim()) {
    const q = search.trim().toLowerCase()
    const searchFields = [].concat(config.searchField)
    filtered = filtered.filter(r => searchFields.some(f => String(r[f] || '').toLowerCase().includes(q)))
  }

  for (const f of config.filters || []) {
    if (f.type === 'preset') {
      const opt = f.options.find(o => o.value === (filterValues[f.key] ?? f.options[0].value))
      // הסינון מקבל גם את נתוני העזר (extra), למשל מלאי למוצרים
      if (opt?.test) filtered = filtered.filter(r => opt.test(r, extra))
      continue
    }
    const val = filterValues[f.key]
    if (!val) continue
    if (f.type === 'category') filtered = filtered.filter(r => inCategory(r, val)) // קטגוריה או תת קטגוריה
    else if (f.type === 'month') filtered = filtered.filter(r => (r[f.key] || '').startsWith(val))
    else if (val === '__none') filtered = filtered.filter(r => !r[f.key])
    else filtered = filtered.filter(r => r[f.key] === val)
  }

  if (config.sortable && sort.key) {
    const col = config.columns.find(c => c.key === sort.key)
    const get = col?.sortValue || (r => r[sort.key])
    const norm = v => (v === '' || v === undefined ? null : typeof v === 'string' && v.trim() !== '' && !isNaN(v) ? Number(v) : v)
    const sign = sort.dir === 'desc' ? -1 : 1
    filtered = [...filtered].sort((a, b) => {
      const x = norm(get(a, extra)), y = norm(get(b, extra))
      if (x === null && y === null) return 0
      if (x === null) return 1 // ריקים תמיד בסוף
      if (y === null) return -1
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign
      return String(x).localeCompare(String(y), 'he') * sign
    })
  }

  // חילוק לקבוצות (למשל מוצרים לפי קטגוריה): קבוצות ממוינות לפי שם, "ללא קטגוריה" בסוף
  let groups = [{ title: null, rows: filtered }]
  if (config.groupBy) {
    const { key, empty } = config.groupBy
    const byKey = new Map()
    for (const r of filtered) {
      const k = r[key] || empty
      if (!byKey.has(k)) byKey.set(k, [])
      byKey.get(k).push(r)
    }
    groups = [...byKey.entries()]
      .sort(([a], [b]) => (a === empty) - (b === empty) || a.localeCompare(b, 'he'))
      .map(([title, rs]) => ({ title, rows: rs }))
  }

  const bulk = !!config.bulk
  const selectedRows = bulk ? filtered.filter(r => selected.has(r.id)) : []
  const allChecked = bulk && filtered.length > 0 && filtered.every(r => selected.has(r.id))
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(filtered.map(r => r.id)))
  const toggleOne = id => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  // מיקום ההזמנה הפתוחה ברשימה המוצגת (לדפדוף להזמנה הקודמת / הבאה)
  const editIdx = config.isOrder && editing?.id ? filtered.findIndex(r => r.id === editing.id) : -1
  const colCount = config.columns.length + (config.statusField ? 1 : 0) + (bulk ? 1 : 0)

  return (
    <div>
      <div className="module-head">
        <h2>{config.icon} {config.label}</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {/* בחירת חודש: למעלה, ליד כפתור הייצוא */}
          {(config.filters || []).filter(f => f.type === 'month').map(f => (
            <span key={f.key} className="head-month">
              <input type="month" title={f.label} value={filterValues[f.key] || ''} onChange={e => setFilter(f.key, e.target.value)} />
              {filterValues[f.key] && <button type="button" className="link-btn" onClick={() => setFilter(f.key, '')}>{f.label}</button>}
            </span>
          ))}
          {config.isOrder && <ExportButtons sets={[
            { name: 'horaot', title: 'הזמנות', label: 'כל ההזמנות המוצגות', getData: () => ({
            headers: ['מס׳ הזמנה', 'תאריך כניסה', 'לקוח', 'טלפון', 'מוצר', 'מק״ט', 'כמות', 'מחיר ליחידה', 'סה״כ שורה', 'סטטוס הזמנה', 'סטטוס טיפול', 'לא לספק', 'כתובת משלוח', 'הערות'],
            rows: filtered.flatMap(o => (o.lines || [o]).map(l => [
              o.order_number || '', formatDateDots(o.order_date), o.customer_name || '', o.customer_phone || '',
              l.products?.name || l.product_name || '', l.sku || '', Number(l.quantity) || 0, Number(l.price) || 0, Number(l.total_amount) || 0,
              ORDER_STATUS_LABELS[o.wc_status] || o.wc_status || 'ידנית', o.handling_status || '', l.not_supplied ? 'לא לספק' : '', o.shipping_address || '', l.notes || o.notes || '',
            ])),
          }) },
            { name: 'harita', title: 'עבודת חריטה', label: '✒️ עבודת חריטה (רק שורות עם חריטה)', getData: () => ({
            headers: ['מס׳ הזמנה', 'תאריך כניסה', 'לקוח', 'מוצר', 'מק״ט', 'כמות', 'בחירת וריאציה', 'חריטה אישית (מה לחרוט)', 'סטטוס טיפול', 'הערות'],
            rows: filtered.flatMap(o => (o.lines || [o]).filter(l => l.has_engraving && !l.not_supplied).map(l => [
              o.order_number || '', formatDateDots(o.order_date), o.customer_name || '', l.products?.name || l.product_name || '', l.sku || '',
              Number(l.quantity) || 0, variationText(l.personalization), engravingText(l.engraving), o.handling_status || '', l.notes || o.notes || '',
            ])),
          }) },
          ]} />}
          {config.syncFunction && (
            <button className="btn-add" onClick={handleSync} disabled={syncing}>
              {syncing ? 'מסנכרן...' : (config.syncButtonLabel || '↻ סנכרן מהאתר')}
            </button>
          )}
          <button className="btn-add" onClick={() => setEditing(emptyForm(config))}>+ חדש</button>
        </div>
      </div>

      {syncMsg && <div className="summary-row" style={{ padding: '8px 12px' }}>{syncMsg}</div>}

      {error && <div className="err-inline">{error}</div>}

      {config.isProduct && <ProductsSummary rows={viewRows} />}
      {config.isOrder && <OrdersSummary rows={viewRows} />}
      {config.isOrder && <OrderStatusChips rows={viewRows} config={config} filterValues={filterValues} setFilter={setFilter} />}

      {config.statusField && (
        <div className="status-filter">
          {['הכל', ...config.statusOptions].map(s => (
            <button
              key={s}
              className={statusFilter === s ? 'active' : ''}
              onClick={() => setStatusFilter(s)}
            >{s}</button>
          ))}
        </div>
      )}

      {(config.searchField || config.filters) && (
        <div className="filter-bar">
          {config.searchField && (
            <input
              type="text"
              className="search-input"
              placeholder={config.searchLabel || 'חיפוש'}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          )}
          {(config.filters || []).map(f => (
            f.type === 'preset' ? (
              <select key={f.key} value={filterValues[f.key] ?? f.options[0].value} onChange={e => setFilter(f.key, e.target.value)}>
                {f.options.map(o => <option key={o.value} value={o.value}>{o.label}{o.test ? ` (${viewRows.filter(r => o.test(r, extra)).length})` : ''}</option>)}
              </select>
            ) : f.type === 'relation' ? (
              <RelationField
                key={f.key}
                value={filterValues[f.key] || ''}
                onChange={v => setFilter(f.key, v)}
                relation={f.relation}
                placeholder={f.label}
              />
            ) : f.type === 'category' ? (
              <select key={f.key} value={filterValues[f.key] || ''} onChange={e => setFilter(f.key, e.target.value)}>
                <option value="">{f.label}</option>
                {(() => { const { roots, subs } = categoryOptions(viewRows); return <>
                  <optgroup label="קטגוריות">{roots.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
                  <optgroup label="תתי קטגוריות">{subs.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>
                </> })()}
              </select>
            ) : f.type === 'values' ? (
              <select
                key={f.key}
                value={filterValues[f.key] || ''}
                onChange={e => setFilter(f.key, e.target.value)}
              >
                <option value="">{f.label}</option>
                {[...new Set(viewRows.map(r => r[f.key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'he')).map(v => (
                  <option key={v} value={v}>{f.labels?.[v] || v}</option>
                ))}
              </select>
            ) : null
          ))}
        </div>
      )}

      {bulk && selectedRows.length > 0 && (
        <div className="bulk-bar">
          <b>נבחרו {selectedRows.length}</b>
          {bulkStatuses.map(bs => (
            <select key={bs.field} value="" onChange={e => bulkSetStatus(selectedRows, e.target.value, bs)}>
              <option value="">{bs.prompt || 'עדכון סטטוס ל...'}</option>
              {Object.entries(bs.labels).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          ))}
          {config.isOrder && selectedRows.length > 1 && <button className="btn-add" onClick={() => mergeOrders(selectedRows)} title="איחוד ב-CRM בלבד, לא באתר">🔗 איחוד הזמנות</button>}
          <button className="btn-add" onClick={() => bulkDelete(selectedRows)}>מחיקה</button>
          <button className="btn-add" onClick={() => setSelected(new Set())}>ביטול בחירה</button>
        </div>
      )}

      <div className={`table-wrap${config.isOrder ? ' fit-table' : ''}`}>
        <table className="data-table">
          <thead>
            <tr>
              {bulk && <th style={{ width: 32 }}><input type="checkbox" checked={allChecked} onChange={toggleAll} /></th>}
              {config.columns.map(c => (config.sortable && !c.noSort)
                ? <th key={c.key} className="th-sort" onClick={() => toggleSort(c.key)} title="לחיצה למיון">
                    {c.label}<span className="sort-ind">{sort.key === c.key ? (sort.dir === 'desc' ? ' ▼' : ' ▲') : ' ↕'}</span>
                  </th>
                : <th key={c.key}>{c.label}</th>)}
              {config.statusField && <th>סטטוס</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && (
              <tr><td className="empty-col" colSpan={colCount}>אין רשומות עדיין</td></tr>
            )}
            {groups.map(g => (
              <Fragment key={g.title ?? 'all'}>
                {g.title !== null && (
                  <tr className="group-row">
                    <td colSpan={colCount}>
                      <b>{g.title}</b> <span style={{ opacity: 0.6 }}>({g.rows.length})</span>
                    </td>
                  </tr>
                )}
                {g.rows.map(row => (
                  <Fragment key={row.id}>
                  <tr className={config.rowClass?.(row) || undefined} onClick={() => setEditing(row)}>
                    {bulk && <td onClick={e => e.stopPropagation()}><input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleOne(row.id)} /></td>}
                    {config.columns.map(c => <td key={c.key} className={c.cellClass?.(row) || undefined}>{c.render ? c.render(row, nav, extra, { expanded: expanded.has(row.id), toggle: () => toggleExpand(row.id), reload: load, setError }) : (row[c.key] ?? '—')}</td>)}
                    {config.statusField && (
                      <td onClick={e => e.stopPropagation()}>
                        <select value={row[config.statusField]} onChange={e => handleStatusChange(row.id, e.target.value)}>
                          {config.statusOptions.map(s => <option key={s} value={s}>{s}</option>)}
                        </select>
                      </td>
                    )}
                  </tr>
                  {config.expandRender && expanded.has(row.id) && (
                    <tr className="expand-row">
                      <td colSpan={colCount}>{config.expandRender(row, nav, extra, { open: () => setEditing(row), close: () => toggleExpand(row.id), reload: load })}</td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {editing && config.isProduct && editing.bundle_parts?.parts?.length ? (
        // באנדל מהאתר: חלון עם כרטיס לכל רכיב וסיכום משותף
        <BundleModal key={editing.id} bundle={editing} onClose={() => setEditing(null)} onSaved={load} />
      ) : editing && (
        <EditModal
          config={config}
          key={editing.id || 'new'}
          initial={editing}
          onPrev={editIdx > 0 ? () => setEditing(filtered[editIdx - 1]) : null}
          onNext={editIdx >= 0 && editIdx < filtered.length - 1 ? () => setEditing(filtered[editIdx + 1]) : null}
          onCancel={() => setEditing(null)}
          onSave={handleSave}
          onOrderChanged={reloadOpenOrder}
          onStockChanged={load}
          onDelete={editing.id ? () => handleDelete(editing.id) : null}
        />
      )}
    </div>
  )
}

function ProductsSummary({ rows }) {
  const totalCost = rows.reduce((a, r) => a + (r.cost_after_discount ?? r.cost ?? 0) + (r.extra_expenses || 0), 0)
  const totalRevenue = rows.reduce((a, r) => a + noVat(r.price), 0)
  const totalProfit = rows.reduce((a, r) => a + (r.profit || 0), 0)
  return (
    <div className="summary-row">
      <div className="summary-card"><span>סה"כ עלויות ליחידה (ללא מע״מ)</span><b>₪{totalCost.toFixed(0)}</b></div>
      <div className="summary-card"><span>סה"כ מחירי מכירה (ללא מע״מ)</span><b>₪{totalRevenue.toFixed(0)}</b></div>
      <div className="summary-card"><span>סה"כ רווח פוטנציאלי</span><b className={totalProfit >= 0 ? 'pos' : 'neg'}>₪{totalProfit.toFixed(0)} <small>ללא מע״מ</small></b></div>
    </div>
  )
}

function OrdersSummary({ rows: allRows }) {
  // כל הסיכומים לפי התקופה שנבחרה (ברירת מחדל: החודש הנוכחי), באותם כללים של הדשבורד והסיכומים החודשיים (src/lib/finance.js)
  const [data, setData] = useState(null)
  const [period, setPeriod] = useState(currentMonthKey)
  const [custom, setCustom] = useState({ from: '', to: '' })
  const { months, quarters } = periodChoices()
  useEffect(() => {
    Promise.all([
      supabase.from('stock_receipts').select('doc_date, created_at, stock_receipt_items(quantity, unit_cost, discount_percent)'),
      supabase.from('expenses').select('amount, includes_vat, expense_date, created_at'), // לעובד שאינו אדמין חוזר ריק
      supabase.from('stock_writeoffs').select('kind, quantity, unit_cost, unit_price, sold_date, created_at, products(cost_with_vat)'),
    ]).then(([r, x, w]) => setData({ receipts: r.data || [], expenses: x.data || [], writeoffs: w.data || [] }))
  }, [])
  const orders = useMemo(() => allRows.flatMap(g => g.lines || [g]), [allRows])
  const [from, to] = rangeOf(period, custom)
  const f = useMemo(() => data ? periodFinance({ orders, ...data }, from, to) : null, [data, orders, from, to])

  const idx = months.findIndex(m => m.key === period)
  const step = d => { const m = months[idx + d]; if (m) setPeriod(m.key) } // months: מהחדש לישן
  const money = n => `₪${Math.round(n).toLocaleString('he-IL')}`
  const profitAll = f ? f.grossProfit + f.wholesaleProfit + f.takenProfit : 0
  return (
    <>
      <div className="period-bar">
        <button type="button" className="cmp-tool" disabled={idx < 0 || idx >= months.length - 1} onClick={() => step(1)} title="החודש הקודם">→ חודש קודם</button>
        <select value={period} onChange={e => setPeriod(e.target.value)} aria-label="תקופת הסיכום">
          <optgroup label="חודשים">{months.map(m => <option key={m.key} value={m.key}>{m.label}</option>)}</optgroup>
          <optgroup label="רבעונים">{quarters.map(q => <option key={q.key} value={q.key}>{q.label}</option>)}</optgroup>
          <optgroup label="אחר"><option value="all">כל התקופה (מ-{formatDate(FINANCE_START)})</option><option value="custom">מותאם אישית</option></optgroup>
        </select>
        <button type="button" className="cmp-tool" disabled={idx <= 0} onClick={() => step(-1)} title="החודש הבא">חודש הבא ←</button>
        {period === 'custom' && <>
          <label>מתאריך <input type="date" value={custom.from} onChange={e => setCustom({ ...custom, from: e.target.value })} /></label>
          <label>עד תאריך <input type="date" value={custom.to} onChange={e => setCustom({ ...custom, to: e.target.value })} /></label>
        </>}
        <span className="cmp-sub">הסיכומים שלמטה נכונים לתקופה: <b>{periodName(period, custom) || '—'}</b>. הטבלה למטה מוצגת לפי הסינון שלה.</span>
      </div>
      <div className="summary-row">
        <div className="summary-card"><span>סה"כ הזמנות בתקופה</span><b>{f ? f.orders : '...'}</b></div>
        <div className="summary-card"><span>סה"כ יחידות</span><b>{f ? f.units : '...'}</b></div>
        <div className="summary-card"><span>ממוצע לעסקה, כולל משלוח{f?.orders ? ` · כולל מע״מ ${money(f.ordersIncomeVat / f.orders)}` : ''}</span><b>{f ? money(f.orders ? f.ordersIncome / f.orders : 0) : '...'} <small>ללא מע״מ</small></b></div>
        <div className="summary-card"><span>סה"כ הכנסות ללא מע״מ (אחרי קופונים, כולל משלוח ששולם{f?.wholesaleSales ? ` + סיטונאות ${money(f.wholesaleSales)}` : ''}{f?.takenPaid ? ` + נלקח בעלות ${money(f.takenPaid)}` : ''})</span><b className="pos">{f ? money(f.periodIncome) : '...'}</b></div>
        <div className="summary-card"><span>הוצאות ללא מע״מ (קליטת תעודות{f?.returned ? ' פחות החזרות לספקים' : ''} + הוצאות כלליות)</span><b className="neg">{f ? money(f.paid) : '...'}</b></div>
        <div className="summary-card"><span>הכנסות פחות הוצאות</span><b className={!f || f.balance >= 0 ? 'pos' : 'neg'}>{f ? <>{money(f.balance)} <small>ללא מע״מ</small></> : '...'}</b></div>
        {f?.discount > 0 && <div className="summary-card"><span>הנחות קופונים</span><b className="neg">−{money(f.discount)}</b></div>}
        <div className="summary-card">
          <span>רווח ממכירות{f?.unknownCount > 0 ? ` (${f.unknownCount} הזמנות בלי עלות)` : ''}{f?.estimatedShip > 0 ? ` · ${f.estimatedShip} הזמנות עם משלוח לפי ממוצע (לא נבחרה חברת שליחויות)` : ''} · הזמנות {f ? money(f.grossProfit) : '...'}{f?.wholesaleUnits ? ` + סיטונאות ${money(f.wholesaleProfit)}` : ''}{f?.takenUnits ? ` + נלקח בעלות ${money(f.takenProfit)}` : ''}</span>
          <b className={profitAll >= 0 ? 'pos' : 'neg'}>{f ? money(profitAll) : '...'} <small>ללא מע״מ</small></b>
        </div>
        <div className="summary-card">
          <span>ממוצע רווח להזמנה{f?.unknownCount > 0 ? ' (בלי הזמנות שחסרה בהן עלות)' : ''}</span>
          <b className={!f || f.avgOrderProfit >= 0 ? 'pos' : 'neg'}>{f ? money(f.avgOrderProfit) : '...'} <small>ללא מע״מ</small></b>
        </div>
      </div>
    </>
  )
}

function FileField({ value, onChange }) {
  const [busy, setBusy] = useState(false)
  const isExisting = typeof value === 'string' && value
  const isPending = value instanceof File

  async function handleView() {
    setBusy(true)
    const { data, error } = await supabase.storage.from('attachments').createSignedUrl(value, 120)
    setBusy(false)
    if (!error && data) window.open(data.signedUrl, '_blank')
  }

  return (
    <div className="file-field">
      {isExisting && (
        <div className="file-current">
          <button type="button" onClick={handleView} disabled={busy}>{busy ? 'טוען...' : '📎 צפייה בקובץ הקיים'}</button>
          <button type="button" className="file-remove" onClick={() => onChange(null)}>הסרה</button>
        </div>
      )}
      {isPending && <div className="file-current"><span>📎 {value.name} (חדש)</span></div>}
      {!isExisting && (
        <input type="file" accept="image/*,application/pdf" onChange={e => onChange(e.target.files[0] || null)} />
      )}
    </div>
  )
}

export function RelationField({ value, onChange, relation, placeholder = '— ללא —' }) {
  const [options, setOptions] = useState(null)

  useEffect(() => {
    supabase.from(relation.table).select(`id, ${relation.labelField}`).order(relation.labelField)
      .then(({ data }) => setOptions(data || []))
  }, [relation.table, relation.labelField])

  if (options === null) return <div className="loading">טוען...</div>

  return (
    <select value={value || ''} onChange={e => onChange(e.target.value || null)}>
      <option value="">{placeholder}</option>
      {options.map(o => <option key={o.id} value={o.id}>{o[relation.labelField]}</option>)}
    </select>
  )
}

function SetPasswordAction({ email }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  async function handleSet() {
    setMsg(null)
    if (!email) { setMsg({ type: 'err', text: 'יש למלא קודם מייל' }); return }
    if (password.length < 6) { setMsg({ type: 'err', text: 'סיסמה חייבת להכיל לפחות 6 תווים' }); return }
    setBusy(true)
    const { data, error } = await supabase.functions.invoke('set-team-member-password', {
      body: { email, password },
    })
    setBusy(false)
    if (error) {
      let text = error.message
      if (error instanceof FunctionsHttpError) {
        const body = await error.context.json().catch(() => null)
        if (body?.error) text = body.error
      }
      setMsg({ type: 'err', text })
      return
    }
    setMsg({ type: 'ok', text: data?.action === 'created' ? 'נוצר חשבון התחברות חדש' : 'הסיסמה עודכנה' })
    setPassword('')
  }

  return (
    <div className="field">
      <label>סיסמת התחברות (יוצר/מאפס login בפועל למייל שלמעלה)</label>
      <div className="password-action-row">
        <input type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="סיסמה חדשה" />
        <button type="button" className="btn btn-ghost" onClick={handleSet} disabled={busy}>{busy ? '...' : 'הגדר סיסמה'}</button>
      </div>
      {msg && <div className={`settings-msg ${msg.type}`}>{msg.text}</div>}
    </div>
  )
}

function OrderPanel({ order, onChanged }) {
  // דף ליקוט למחסן (PDF): פרטי לקוח, כתובת, טלפון ומה יש בהזמנה, בלי מחירים
  function printSlip() {
    if (printPackingSlip(order, { engravingText, variationText }) === 'blocked') window.alert('הדפדפן חסם את חלון ההדפסה. אפשר חלונות קופצים לאתר ונסה שוב.')
  }
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
        <button type="button" className="cmp-tool" onClick={printSlip} title="מדפיס דף למחסן: פרטי לקוח, כתובת, טלפון ומה יש בהזמנה, בלי מחירים">🖨 הדפסה למחסן (PDF)</button>
      </div>
      {order.merged_orders && <MergedBanner order={order} onChanged={onChanged} />}
      {order.wc_order_id && <OrderDetails order={order} />}
      <OrderLines order={order} onChanged={onChanged} />
      <OrderBreakdown order={order} onChanged={onChanged} />
    </>
  )
}

// הזמנה שאוחדה ב-CRM: מאילו הזמנות, וביטול האיחוד (כל הזמנה חוזרת להיות נפרדת)
function MergedBanner({ order, onChanged }) {
  const [busy, setBusy] = useState(false)
  async function unmerge() {
    if (!window.confirm('לבטל את האיחוד? כל הזמנה תחזור להופיע בנפרד.')) return
    setBusy(true)
    const { error } = await supabase.from('orders').update({ merged_into_wc_order_id: null }).in('id', order.line_ids || [order.id])
    setBusy(false)
    if (error) { window.alert(error.message); return }
    onChanged?.()
  }
  return (
    <div className="merge-banner">
      <span>🔗 הזמנה מאוחדת (ב-CRM בלבד): <b>{order.merged_orders.join(' + ')}</b> · דמי המשלוח וסה״כ באתר מסוכמים מכל ההזמנות</span>
      <button type="button" className="cmp-tool" disabled={busy} onClick={unmerge}>ביטול איחוד</button>
    </div>
  )
}

// כל הפריטים בהזמנה (מוצר ב-CRM, מק"ט באתר, כמות, מכירה, עלות ורווח לכל פריט)
function OrderLines({ order, onChanged }) {
  const nav = useNav()
  const lines = order.lines || [order]
  const [engEdit, setEngEdit] = useState(null) // { id, text }
  const [replacing, setReplacing] = useState([]) // מזהי שורות שמחליפים להן את המוצר: אפשר כמה יחד, כל אחת בחלון משלה
  // מלאי לכל שורה: כל עוד ההזמנה לא סופקה היא עצמה לא יורדת, רק הזמנות שנכנסו לפניה (order_line_stock). הזמנה שסופקה: המלאי הפנוי כעת (product_stock). מוצר שאוחד מציג את המלאי של המוצר שאליו אוחד
  const [stockMap, setStockMap] = useState(null) // product_id → { stock, reserved }
  const [lineStock, setLineStock] = useState(new Map()) // line_id → { available, needed, ahead }
  const lineIdsKey = lines.map(l => `${l.id}:${l.product_id}:${l.quantity}:${l.not_supplied}:${l.handling_status || ''}:${l.wc_status || ''}`).join(",")
  useEffect(() => {
    const ids = [...new Set(lines.map(l => l.product_id).filter(Boolean))]
    if (!ids.length) { setStockMap(new Map()); return }
    let alive = true
    Promise.all([
      supabase.from('product_merges').select('from_product_id, into_product_id').in('from_product_id', ids),
      supabase.from('order_line_stock').select('line_id, available, needed, ahead').in('line_id', lines.map(l => l.id)),
    ]).then(([{ data: mg }, { data: queue }]) => {
      const into = new Map((mg || []).map(x => [x.from_product_id, x.into_product_id]))
      const target = id => into.get(id) || id
      supabase.from('product_stock').select('product_id, stock, reserved').in('product_id', [...new Set(ids.map(target))]).then(({ data }) => {
        if (!alive) return
        const byId = new Map((data || []).map(x => [x.product_id, { stock: Number(x.stock) || 0, reserved: Number(x.reserved) || 0 }]))
        setLineStock(lineStockMap(queue))
        setStockMap(new Map(ids.map(id => [id, byId.get(target(id)) || { stock: 0, reserved: 0 }])))
      })
    })
    return () => { alive = false }
  }, [lineIdsKey])
  const stockCell = l => {
    if (l.not_supplied || !l.product_id) return '—'
    if (stockMap === null) return <span className="cmp-sub">…</span>
    const q = lineStock.get(l.id)
    if (q) return <b className={q.available < q.needed ? 'neg' : 'pos'} title={lineStockTip(q)}>{q.available}</b>
    const v = stockMap.get(l.product_id)
    if (!v) return '—'
    return <b className={v.stock < 0 ? 'neg' : v.stock === 0 ? 'cmp-missing' : 'pos'} title="המלאי הפנוי כעת">{v.stock}</b>
  }
  const replaced = replacedLineIds(lines)
  const giveIds = giveawayLineIds(lines)
  // עריכת הנחת קופון לשורה (בש"ח או באחוזים). מחיר המכירה לפני ההנחה והעלות לא נערכים: הם נמשכים מההזמנה ומהמוצר.
  // מחיר ליחידה בשורה הוא אחרי קופון, ולכן הוא מחושב מחדש: (לפני הנחה − הנחה) / כמות. לא נדרס בסנכרון מהאתר (manual_fields ב-DB)
  const [lineEdit, setLineEdit] = useState(null) // { id, mode: 'ils' | 'pct', value }
  const storedBefore = l => Math.round(((Number(l.price) || 0) * (Number(l.quantity) || 0) + (Number(l.discount_amount) || 0)) * 100) / 100
  // במוצר מחליף אפשר לשנות גם את המחיר ליחידה לפני הנחה (e.unitBefore)
  const beforeOf = (l, e) => e?.unitBefore !== undefined ? Math.round((Number(e.unitBefore) || 0) * (Number(l.quantity) || 0) * 100) / 100 : storedBefore(l)
  const couponOf = (l, e) => {
    const v = Number(e.value) || 0
    return Math.round((e.mode === 'pct' ? beforeOf(l, e) * v / 100 : v) * 100) / 100
  }
  async function saveLine(l) {
    const before = beforeOf(l, lineEdit), coupon = couponOf(l, lineEdit), qty = Number(l.quantity) || 1
    if (coupon < 0 || coupon > before) { window.alert('ההנחה חייבת להיות בין 0 למחיר לפני ההנחה'); return }
    const { error } = await supabase.from('orders').update({ discount_amount: coupon, price: Math.round((before - coupon) / qty * 100) / 100 }).eq('id', l.id)
    if (error) { window.alert('השמירה נכשלה: ' + error.message); return }
    setLineEdit(null); onChanged?.()
  }
  async function saveEngraving(l, text) {
    const t = String(text || '').trim()
    const { error } = await supabase.from('orders').update({ engraving: t, has_engraving: t !== '' }).eq('id', l.id)
    if (error) { window.alert('העדכון נכשל: ' + error.message); return }
    setEngEdit(null); onChanged?.()
  }
  const engSource = l => lines.find(x => x.id !== l.id && x.has_engraving)
  // "לא לספק": השורה נשארת בהזמנה (באדום), הכסף לא משתנה, והיא לא יורדת מהמלאי ולא נספרת כחוסר
  async function toggleSupplied(l) {
    const { error } = await supabase.from('orders').update({ not_supplied: !l.not_supplied }).eq('id', l.id)
    if (error) { window.alert('העדכון נכשל: ' + error.message); return }
    onChanged?.()
  }
  // החזרת מוצר שהוחלף: המוצר המחליף נמחק (חוזר למלאי), המקורי חוזר להיות פעיל, והמכירה חוזרת אליו.
  // מוצר מחליף שהוחלף בעצמו מוחזר קודם (מהאחרון אחורה)
  const canRestore = l => !lines.some(x => x.replaces_line_id === l.id && replaced.has(x.id))
  async function restoreOriginal(l) {
    const subs = lines.filter(x => x.replaces_line_id === l.id)
    const name = l.products?.name || l.product_name
    const subNames = subs.map(x => x.products?.name || x.product_name).join(', ')
    if (!window.confirm(`להחזיר את "${name}" להזמנה? המוצר המחליף (${subNames}) יימחק מההזמנה, והמכירה וההנחה יחזרו למוצר המקורי.`)) return
    const del = await supabase.from('orders').delete().in('id', subs.map(x => x.id)).eq('manual_line', true)
    if (del.error) { window.alert('מחיקת המוצר המחליף נכשלה: ' + del.error.message); return }
    const { error } = await supabase.from('orders').update({ not_supplied: false }).eq('id', l.id)
    if (error) { window.alert('החזרת המוצר נכשלה: ' + error.message); onChanged?.(); return }
    onChanged?.()
  }
  async function removeFree(l) {
    if (!window.confirm(`להסיר את "${l.products?.name || l.product_name}" מההזמנה? זה יחזיר אותו למלאי.`)) return
    const { error } = await supabase.from('orders').delete().eq('id', l.id).eq('manual_line', true)
    if (error) { window.alert('ההסרה נכשלה: ' + error.message); return }
    onChanged?.()
  }
  // מוצר שהוחלף או סומן "לא לספק" עובר לטבלה נפרדת מתחת (תיעוד בלבד)
  const active = lines.filter(l => !l.not_supplied)
  const inactive = lines.filter(l => l.not_supplied)
  // שורת מוצר אחת בטבלה (משמשת גם לטבלת המוצרים שהוחלפו / לא סופקו)
  const renderLine = l => {
            const name = l.products?.name || l.product_name || '—'
            const c = calcOrder({ lines: [l] }, replaced, { giveIds })
            // מוצר שהוחלף / לא מסופק: הנתונים המקוריים נשארים לתצוגה (באפור וקו חוצה), אבל לא נספרים במכירה, בעלות ובמלאי
            const give = giveIds.has(l.id) && !l.not_supplied // מתנה / קד"מ: העלות מוצגת באפור, נספרת בפחת וקד"מ ולא ברווח
            const o = l.not_supplied || give ? calcOrder({ lines: [{ ...l, not_supplied: false }] }, new Set(), { raw: true }) : c
            const oProfit = o.cost === null ? null : Math.round((o.saleNoVat - o.cost) * 100) / 100
            const tip = give ? 'מתנה / קד״מ: לא נספר ברווח ההזמנה. העלות נספרת בפחת וקד״מ בדשבורד'
              : replaced.has(l.id) ? 'הנתונים לפני ההחלפה. לא נספרים: המכירה עברה למוצר המחליף' : 'לא מסופק: היחידות חזרו למלאי והעלות לא נספרת. מה ששולם נשאר ברווח'
            const old = (counted, orig, text) => counted === orig ? null : <span className="ns-val" title={tip}>{text}</span>
            const href = wpProductEditUrl(l.products?.wc_product_id)
            return (
              <Fragment key={l.id}>
              <tr style={{ cursor: 'default' }}>
                <td className={l.has_engraving && !l.not_supplied ? 'eng-cell' : undefined}><div className="line-cell"><ProductImg small src={l.products?.image_url} /><div style={{ flex: 1 }}><ReplacedTag lines={[l]} />{l.product_id
                  ? <a href="#" className={l.not_supplied ? 'ns-name' : ''} onClick={e => { e.preventDefault(); nav.openRecord('products', l.product_id) }}>{name}</a>
                  : <span className={l.not_supplied ? 'ns-name' : ''}>{name}</span>}{l.not_supplied && <span className="sup-stock sup-out_of_stock" style={{ marginInlineStart: 8 }} title={replaced.has(l.id) ? 'הוחלף במוצר אחר: המכירה עברה למוצר המחליף' : undefined}>{replaced.has(l.id) ? 'הוחלף' : 'לא לספק'}</span>}{l.manual_line && (l.replaces_line_id
                    ? <span className="sup-stock" style={{ marginInlineStart: 8 }} title="מחליף מוצר אחר בהזמנה: מחיר המכירה נמשך מהמוצר שהוחלף">מוצר מחליף</span>
                    : <span className="sup-stock" style={{ marginInlineStart: 8 }} title={giveIds.has(l.id) ? 'נוסף ידנית ללא חיוב' : 'נוסף במקום מוצר שלא סופק: העלות שלו יורדת מרווח ההזמנה'}>{giveIds.has(l.id) ? 'ללא חיוב' : 'במקום מוצר שלא סופק'}</span>)}<div style={{ fontSize: 12.5, marginTop: 2 }}>
                  {engEdit?.id === l.id ? (
                    <div>
                      <textarea rows={2} style={{ width: '100%' }} autoFocus placeholder="מה לחרוט על המוצר" value={engEdit.text} onChange={e => setEngEdit({ id: l.id, text: e.target.value })} />
                      <button type="button" className="cmp-tool" onClick={() => saveEngraving(l, engEdit.text)}>שמירה</button>{' '}
                      <button type="button" className="cmp-tool" onClick={() => setEngEdit(null)}>ביטול</button>
                    </div>
                  ) : (
                    <>
                      {variationText(l.personalization) && <div style={{ whiteSpace: 'pre-wrap' }}>{variationText(l.personalization)}</div>}
                      {l.has_engraving && <span>✒️ <b>חריטה אישית:</b> {engravingText(l.engraving)} </span>}
                      <button type="button" className="link-btn" onClick={() => setEngEdit({ id: l.id, text: engravingText(l.engraving) })}>{l.has_engraving ? 'ערוך חריטה' : '✒️ הוסף חריטה'}</button>
                      {!l.has_engraving && engSource(l) && <> · <button type="button" className="link-btn" title="מעתיק את החריטה מהמוצר האחר בהזמנה" onClick={() => saveEngraving(l, engravingText(engSource(l).engraving))}>העתק חריטה מ-{engSource(l).products?.name || engSource(l).product_name}</button></>}
                    </>
                  )}
                </div></div></div></td>
                <td>{l.sku && href ? <a href={href} target="_blank" rel="noreferrer">{l.sku}</a> : (l.sku || '—')}</td>
                <td>{l.quantity}</td>
                <td>{stockCell(l)}</td>
                <td>₪{Math.round(storedBefore(l) / (Number(l.quantity) || 1) * 100) / 100}</td>
                <td>{Number(l.discount_amount) > 0 ? <span className="neg">−₪{l.discount_amount}</span> : '—'}</td>
                <td>{old(c.sale, o.sale, `₪${o.sale}`) || `₪${c.sale}`}</td>
                <td>{old(c.cost, o.cost, o.cost === null ? '—' : `₪${o.cost}`) || (c.cost === null ? <span title="המוצר לא מקושר או שלא הוזנה לו עלות">—</span> : `₪${c.cost}`)}
                  {!l.not_supplied && !replaced.has(l.id) && !give && <LineCostPicker line={l} onChanged={onChanged} />}</td>
                <td>{replaced.has(l.id) || give
                  ? <span className="ns-val" title={tip}>{oProfit === null ? '—' : `₪${oProfit}`}</span>
                  : c.cost === null ? '—' : <span className={c.saleNoVat - c.cost >= 0 ? 'pos' : 'neg'}>₪{Math.round((c.saleNoVat - c.cost) * 100) / 100}</span>}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {!l.not_supplied && <ReadyButton line={l} onChanged={onChanged} />}
                  {replaced.has(l.id)
                    ? canRestore(l) && <button type="button" className="cmp-tool" style={{ marginInlineStart: 6 }} title="מוחק את המוצר המחליף ומחזיר את המוצר הזה להזמנה, עם המכירה וההנחה" onClick={() => restoreOriginal(l)}>↩ החזר להזמנה</button>
                    : <button type="button" className="cmp-tool" style={{ marginInlineStart: 6 }} title={l.not_supplied ? 'להחזיר לסטטוס רגיל: המוצר יסופק' : 'לא לספק את המוצר הזה: חוזר למלאי, העלות שלו יורדת מהחישוב, ומה ששולם נשאר ברווח'} onClick={() => toggleSupplied(l)}>{l.not_supplied ? '↺ יסופק' : '✕ לא לספק'}</button>}
                  {order.wc_order_id && !l.not_supplied && <button type="button" className="cmp-tool" style={{ marginInlineStart: 6 }} title="מחליף את המוצר באחר: המחיר ששולם, הקופון והחריטה עוברים מהמוצר הזה, והעלות מהמוצר החדש. המוצר הזה מסומן 'הוחלף'" onClick={() => setReplacing(ids => ids.includes(l.id) ? ids : [...ids, l.id])}>🔁 החלף מוצר</button>}
                  {!replaced.has(l.id) && (storedBefore(l) > 0 || l.replaces_line_id) && <button type="button" className="cmp-tool" style={{ marginInlineStart: 6 }} title="עדכון הנחת קופון לשורה, בש״ח או באחוזים. המחיר והעלות נמשכים לבד" onClick={() => setLineEdit(lineEdit?.id === l.id ? null : { id: l.id, mode: 'ils', value: Number(l.discount_amount) || 0,
                    ...(l.replaces_line_id ? { unitBefore: Math.round(storedBefore(l) / (Number(l.quantity) || 1) * 100) / 100 } : {}) })}>{l.replaces_line_id ? '✏️ מחיר והנחה' : '✏️ הנחת קופון'}</button>}
                  {l.manual_line && l.replaces_line_id && lines.some(x => x.id === l.replaces_line_id) && !l.not_supplied
                    && <button type="button" className="cmp-tool" style={{ marginInlineStart: 6 }} title="מוחק את המוצר המחליף ומחזיר את המוצר המקורי להזמנה" onClick={() => restoreOriginal(lines.find(x => x.id === l.replaces_line_id))}>↩ החזר את המקורי</button>}
                  {l.manual_line && !l.replaces_line_id && <button type="button" className="cmp-tool" style={{ marginInlineStart: 6 }} title="הסר מוצר ללא חיוב" onClick={() => removeFree(l)}>🗑 הסר</button>}
                </td>
              </tr>
              {lineEdit?.id === l.id && (() => {
                const before = beforeOf(l, lineEdit), coupon = couponOf(l, lineEdit)
                return (
                <tr style={{ cursor: 'default' }}><td colSpan={10}>
                  <div className="line-edit">
                    {lineEdit.unitBefore !== undefined && <label>מחיר באתר ליחידה (₪)<input type="number" min="0" step="0.01" value={lineEdit.unitBefore} onChange={e => setLineEdit({ ...lineEdit, unitBefore: e.target.value })} /></label>}
                    <label>הנחת קופון
                      <span style={{ display: 'flex', gap: 6 }}>
                        <input type="number" min="0" step="0.01" autoFocus value={lineEdit.value} onChange={e => setLineEdit({ ...lineEdit, value: e.target.value })} />
                        <select value={lineEdit.mode} onChange={e => setLineEdit({ ...lineEdit, mode: e.target.value, value: 0 })}>
                          <option value="ils">₪</option>
                          <option value="pct">%</option>
                        </select>
                      </span>
                    </label>
                    <div className="wide cmp-sub">מחיר באתר: ₪{before} · הנחת קופון: ₪{coupon} · מחיר מכירה: <b>₪{Math.round((before - coupon) * 100) / 100}</b>. העלות נמשכת מהמוצר.</div>
                    <div className="wide">
                      <button type="button" className="btn-add" onClick={() => saveLine(l)}>שמירה</button>{' '}
                      <button type="button" className="cmp-tool" onClick={() => setLineEdit(null)}>ביטול</button>
                    </div>
                  </div>
                </td></tr>
                )
              })()}
              </Fragment>
            )
  }
  return (
    <>
    <div className="table-wrap" style={{ margin: '12px 0' }}>
      <table className="data-table">
        <thead>
          <tr><th>מוצר</th><th>מק"ט</th><th>כמות</th><th title="המלאי אצלנו בלי להוריד את ההזמנה הזו. הזמנות פתוחות שנכנסו לפניה כבר ירדו">מלאי קיים</th><th title="מחיר ליחידה באתר, לפני הנחת קופון, כולל מע״מ">מחיר באתר</th><th>הנחת קופון</th><th title="מה ששולם בפועל: מחיר באתר × כמות פחות הקופון">מחיר מכירה</th><th title="מחיר קנייה ביום המכירה, ללא מע״מ">עלות (ללא מע״מ)</th><th title="מחיר מכירה ללא מע״מ פחות העלות ללא מע״מ. בלי משלוח ועמלת סליקה">רווח ללא מע״מ (לפני משלוח ועמלה)</th><th></th></tr>
        </thead>
        <tbody>
          {active.map(renderLine)}
          {active.length === 0 && <tr><td className="empty-col" colSpan={10}>אין מוצרים לספק בהזמנה</td></tr>}
        </tbody>
      </table>
    </div>
    {inactive.length > 0 && (
      <>
        <b style={{ display: 'block', marginTop: 4 }}>מוצרים שהוזמנו והוחלפו / לא סופקו</b>
        <div className="cmp-sub">לא יורדים מהמלאי ואין להם עלות. מוצר שלא סופק: מה ששולם עליו נשאר ברווח. מוצר שהוחלף: המכירה עברה למוצר המחליף</div>
        <div className="table-wrap ns-table" style={{ margin: '6px 0 12px' }}>
          <table className="data-table">
        <thead>
          <tr><th>מוצר</th><th>מק"ט</th><th>כמות</th><th title="המלאי אצלנו בלי להוריד את ההזמנה הזו. הזמנות פתוחות שנכנסו לפניה כבר ירדו">מלאי קיים</th><th title="מחיר ליחידה באתר, לפני הנחת קופון, כולל מע״מ">מחיר באתר</th><th>הנחת קופון</th><th title="מה ששולם בפועל: מחיר באתר × כמות פחות הקופון">מחיר מכירה</th><th title="מחיר קנייה ביום המכירה, ללא מע״מ">עלות (ללא מע״מ)</th><th title="מחיר מכירה ללא מע״מ פחות העלות ללא מע״מ. בלי משלוח ועמלת סליקה">רווח ללא מע״מ (לפני משלוח ועמלה)</th><th></th></tr>
        </thead>
            <tbody>{inactive.map(renderLine)}</tbody>
          </table>
        </div>
      </>
    )}
    {order.wc_order_id && lines.filter(l => replacing.includes(l.id) && !l.not_supplied).map(l => (
      <AddFreeProduct key={l.id} order={order} replace={l} onDone={() => setReplacing(ids => ids.filter(id => id !== l.id))} onChanged={onChanged} />
    ))}
    {order.wc_order_id && replacing.length === 0 && <AddFreeProduct order={order} onChanged={onChanged} />}
    </>
  )
}

// הוספת מוצר ללא חיוב (מתנה) להזמנת אתר. נשמר כשורת פריט נוספת באותה הזמנה, במחיר 0, ויורד מהמלאי יחד עם ההזמנה.
// סנכרון ההזמנות מהאתר לא נוגע בשורה הזו (אין לה wc_line_item_id).
// replace = החלפת מוצר: הכמות, החריטה והווריאציה נמשכים מהשורה הקודמת (ניתנים לשינוי), והשורה הקודמת מסומנת "לא לספק".
// הכסף נשאר על השורה הקודמת (כפי ששולם באתר), והעלות נספרת רק למוצר החדש.
function AddFreeProduct({ order, onChanged, replace, onDone }) {
  const { user } = useAuth()
  const [openState, setOpen] = useState(false)
  const open = !!replace || openState
  const [products, setProducts] = useState(null) // [{ id, name, sku, stock }]
  // בהחלפה: מחפשים מראש לפי שם הדגם (בלי הצבע / הווריאציה שאחרי המקף)
  const [q, setQ] = useState(() => replace ? String(replace.products?.name || replace.product_name || '').split(/\s[–-]\s/)[0] : '')
  const [picked, setPicked] = useState(null)
  const [qty, setQty] = useState(replace ? Number(replace.quantity) || 1 : 1)
  const [engText, setEngText] = useState(replace?.has_engraving ? engravingText(replace.engraving) : '')
  // הווריאציה לא מועתקת: למוצר החדש יש צבע / וריאציה משלו (אפשר לכתוב ידנית)
  const [varText, setVarText] = useState('')
  // בהחלפה: הכסף (מחיר לפני קופון והנחת הקופון) הוא מה שהלקוח שילם בפועל באתר על המוצר שהוחלף, ולא מוקלד ידנית,
  // כדי שסכומי ההזמנה יישארו זהים לאתר. העלות נמשכת מהמוצר החדש
  const r2 = n => Math.round(n * 100) / 100
  const nQty = Number(qty) || 0
  const coupon = replace ? r2(Number(replace.discount_amount) || 0) : 0
  const lineSale = replace ? r2((Number(replace.price) || 0) * (Number(replace.quantity) || 0)) : 0
  const lineBefore = r2(lineSale + coupon)
  const lineCostNew = picked && !picked.custom && picked.cost !== null ? r2(picked.cost * nQty) : null
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [copyEng, setCopyEng] = useState(true)
  // שורת חריטה להעתקה למוצר החדש: מוצר שסומן "לא לספק" קודם (בדרך כלל זה המוצר שהוחלף), אחרת הראשונה עם חריטה
  const engLines = (order.lines || [order]).filter(l => l.has_engraving)
  const engSrc = engLines.find(l => l.not_supplied) || engLines[0]

  useEffect(() => {
    if (!open || products) return
    Promise.all([
      supabase.from('products').select('id, name, sku, wc_product_id, wc_parent_id, cost_with_vat, extra_expenses, price').eq('status', 'פעיל').is('wc_removed_at', null).order('name'),
      supabase.from('product_stock').select('product_id, stock'),
      supabase.from('product_merges').select('from_product_id'),
    ]).then(([p, st, mg]) => {
      if (p.error) { setErr(p.error.message); setProducts([]); return }
      const stock = new Map((st.data || []).map(x => [x.product_id, Number(x.stock) || 0]))
      const parents = new Set(p.data.map(x => x.wc_parent_id).filter(Boolean)) // מוצר ראשי שפוצל לוריאציות לא נבחר, רק הוריאציות
      const merged = new Set((mg.data || []).map(x => x.from_product_id)) // מוצר שאוחד למוצר אחר לא נבחר
      setProducts(p.data.filter(x => !parents.has(x.wc_product_id) && !merged.has(x.id)).map(x => ({ id: x.id, name: x.name, sku: x.sku || '', stock: stock.get(x.id) ?? 0, price: Number(x.price) || 0,
        // עלות ליחידה מהפורטל (ללא מע״מ, כולל הוצאות נלוות), כמו בחישוב הרווח
        cost: Number(x.cost_with_vat) > 0 ? noVat(x.cost_with_vat) + (Number(x.extra_expenses) || 0) : null })))
    })
  }, [open])

  const needle = q.trim().toLowerCase()
  const matches = needle && products ? products.filter(x => x.name.toLowerCase().includes(needle) || x.sku.toLowerCase().includes(needle)).slice(0, 8) : []
  const first = order.lines?.[0] || order

  async function add() {
    if (!picked) return
    const custom = picked.custom
    if (custom && !picked.name.trim()) { setErr('כתוב מה להוסיף להזמנה'); return }
    const n = Number(qty)
    if (!(n > 0)) { setErr('כמות חייבת להיות גדולה מ-0'); return }
    setBusy(true); setErr('')
    const t = (order.lines || [order]).find(l => !l.manual_line) || first
    const { error } = await supabase.from('orders').insert({
      // "אחר": טקסט חופשי, בלי מוצר מקושר. לא נוגע במלאי ואין לו עלות
      product_id: custom ? null : picked.id, product_name: picked.name.trim(), sku: custom ? '' : picked.sku, quantity: n, manual_line: true,
      // בהחלפה: מחיר המכירה וההנחה נמשכים מהמוצר שהוחלף (המכירה של השורה הקודמת כבר לא נספרת). אחרת: ללא חיוב
      ...(replace
        ? { replaces_line_id: replace.id, discount_amount: coupon, price: r2(lineSale / n) }
        : { price: 0, discount_amount: 0 }),
      created_by: user?.email || '',
      // פרטי ההזמנה והסטטוס מועתקים מהשורה הקיימת, כדי שהשורה תתנהג כחלק מההזמנה
      wc_order_id: t.wc_order_id, wc_line_item_id: null, order_number: t.order_number, order_date: t.order_date, wc_status: t.wc_status,
      handling_status: t.handling_status, received_by: t.received_by, delivered_notified_at: t.delivered_notified_at,
      customer_name: t.customer_name, customer_phone: t.customer_phone, customer_email: t.customer_email,
      shipping_address: t.shipping_address, shipping_city: t.shipping_city || '', shipping_company: t.shipping_company || '', shipping_method: t.shipping_method, payment_method: t.payment_method,
      customer_note: t.customer_note, coupons: t.coupons, shipping_total: t.shipping_total, order_total: t.order_total,
      ...(replace
        ? { engraving: engText.trim(), has_engraving: engText.trim() !== '', personalization: varText.trim() || null }
        : engSrc && copyEng ? { engraving: engSrc.engraving, has_engraving: true } : {}),
    })
    if (!error && replace) {
      const r = await supabase.from('orders').update({ not_supplied: true }).eq('id', replace.id)
      if (r.error) { setBusy(false); setErr('המוצר החדש נוסף, אבל סימון "לא לספק" על הקודם נכשל: ' + r.error.message); onChanged?.(); return }
    }
    setBusy(false)
    if (error) { setErr(error.message); return }
    setPicked(null); setQ(''); setQty(1); setOpen(false)
    onDone?.()
    onChanged?.()
  }
  const cancel = () => { setOpen(false); setPicked(null); setQ(''); onDone?.() }

  if (!open) return <button type="button" className="cmp-tool" onClick={() => setOpen(true)}>➕ הוסף מוצר ללא חיוב</button>
  return (
    <div className="free-add">
      <b>{replace ? `החלפת "${replace.products?.name || replace.product_name}" במוצר אחר` : 'הוספת מוצר ללא חיוב'}</b>
      {picked?.custom ? (
        <label className="free-field">אחר: מה להוסיף להזמנה (טקסט חופשי)
          <input autoFocus value={picked.name} placeholder="לדוגמה: כרטיס ברכה, אריזת מתנה" onChange={e => setPicked({ ...picked, name: e.target.value })} />
          <button type="button" className="link-btn" style={{ alignSelf: 'flex-start' }} onClick={() => setPicked(null)}>חזרה לבחירה מהרשימה</button>
        </label>
      ) : picked ? (
        <div className="free-picked">
          <span>{picked.name}{picked.sku ? ` · ${picked.sku}` : ''} <span className="cmp-sub">(מלאי כעת: {picked.stock})</span></span>
          <button type="button" className="link-btn" onClick={() => setPicked(null)}>החלף</button>
        </div>
      ) : (
        <>
          <input autoFocus placeholder="חפש מוצר לפי שם או מק״ט" value={q} onChange={e => setQ(e.target.value)} />
          {products === null && <div className="cmp-sub">טוען מוצרים…</div>}
          {matches.map(m => (
            <button key={m.id} type="button" className="free-option" onClick={() => setPicked(m)}>
              {m.name} <span className="cmp-sub">{m.sku} · מלאי {m.stock}</span>
            </button>
          ))}
          {needle && products && matches.length === 0 && <div className="cmp-sub">לא נמצא מוצר</div>}
          <button type="button" className="free-option" onClick={() => setPicked({ custom: true, name: q.trim() })}>
            ✍️ אחר: לכתוב בטקסט חופשי <span className="cmp-sub">לא מהרשימה, בלי מלאי ובלי עלות</span>
          </button>
        </>
      )}
      {replace && (
        <>
          <label className="free-field">✒️ חריטה אישית (ריק = בלי חריטה)
            <textarea rows={2} value={engText} onChange={e => setEngText(e.target.value)} placeholder="מה לחרוט על המוצר" />
          </label>
          <label className="free-field">וריאציה / פרטים נוספים
            <textarea rows={2} value={varText} onChange={e => setVarText(e.target.value)} placeholder="לדוגמה: צבע: שקוף רוזגולד" />
          </label>
          <div className="cmp-sub">
            מחיר מכירה, כפי ששולם באתר: <b>₪{lineSale}</b>{coupon > 0 && <> (לפני קופון ₪{lineBefore}, הנחת קופון ₪{coupon})</>}{picked && !picked.custom && nQty > 0 && r2(picked.price * nQty) !== lineBefore && <> · המחיר של המוצר החדש באתר היום: ₪{picked.price} (לידיעה בלבד, לא נספר)</>}
            {' · '}עלות מהפורטל (ללא מע״מ): {picked?.custom ? '₪0 (טקסט חופשי)' : !picked ? 'בחר מוצר' : lineCostNew === null ? 'לא הוזנה עלות למוצר' : `₪${lineCostNew}`}
            {lineCostNew !== null && picked && !picked.custom && <> · רווח לפני משלוח ועמלה: <b className={noVat(lineSale) - lineCostNew >= 0 ? 'pos' : 'neg'}>₪{r2(noVat(lineSale) - lineCostNew)} ללא מע״מ</b></>}
          </div>
        </>
      )}
      {!replace && engSrc && (
        <label className="cmp-check" title="החריטה לא עוברת לבד כשמחליפים מוצר">
          <input type="checkbox" checked={copyEng} onChange={e => setCopyEng(e.target.checked)} />
          ✒️ להעתיק את החריטה מ"{engSrc.products?.name || engSrc.product_name}" למוצר החדש
        </label>
      )}
      <div className="free-row">
        <label>כמות <input type="number" min="1" style={{ width: 80 }} value={qty} onChange={e => setQty(e.target.value)} /></label>
        <button type="button" className="btn-add" disabled={!picked || busy} onClick={add}>{busy ? 'שומר…' : replace ? 'החלף מוצר' : 'הוסף להזמנה'}</button>
        <button type="button" className="cmp-tool" onClick={cancel}>ביטול</button>
      </div>
      <div className="cmp-sub">
        {replace ? 'המוצר הקודם מסומן "לא לספק" (לא יורד מהמלאי ואין לו עלות), והחדש נוסף במקומו. המחיר והקופון מועתקים ממה שהלקוח שילם בפועל על המוצר הקודם, כדי שהסכומים יישארו כמו באתר. העלות נמשכת מהמוצר החדש. הכמות והחריטה מועתקים מהמוצר הקודם.' : <>המוצר נוסף בלי חיוב (מחיר 0), עלותו נספרת ברווח ההזמנה, והוא מוחזק במלאי יחד עם ההזמנה (יורד מהמלאי מיד).</>}
      </div>
      {err && <div className="err-inline">{err}</div>}
    </div>
  )
}

// חישוב הרווח שלב אחר שלב, כולל הנחת הקופון שהלקוח קיבל
function OrderBreakdown({ order, onChanged }) {
  const c = calcOrder(order)
  // מוצרים מחליפים שהסכום שלהם שונה ממה ששולם באתר על המוצר שהוחלף
  const lines = order.lines || [order]
  const wrong = lines.map(l => ({ l, orig: l.replaces_line_id && lines.find(x => x.id === l.replaces_line_id) }))
    .filter(x => x.orig && (Math.abs(Number(x.l.total_amount) - Number(x.orig.total_amount)) > 0.05 || Math.abs((Number(x.l.discount_amount) || 0) - (Number(x.orig.discount_amount) || 0)) > 0.05))
  async function fixReplacements() {
    if (!window.confirm(wrong.map(x => `${x.l.products?.name || x.l.product_name}: ₪${x.l.total_amount} ← ₪${x.orig.total_amount}`).join('\n') + '\n\nלעדכן לפי מה ששולם באתר?')) return
    for (const { l, orig } of wrong) {
      const { error } = await supabase.from('orders').update({ price: Math.round(Number(orig.total_amount) / (Number(l.quantity) || 1) * 100) / 100, discount_amount: Number(orig.discount_amount) || 0 }).eq('id', l.id)
      if (error) { window.alert('העדכון נכשל: ' + error.message); break }
    }
    onChanged?.()
  }
  // בדיקה שהסכומים זהים לאתר: מוצרים + משלוח = סה"כ ההזמנה באתר
  const siteTotal = order.wc_order_id && order.order_total != null ? Number(order.order_total) : null
  const mismatch = siteTotal !== null && Math.abs(siteTotal - c.paid) > 0.05
  const row = (label, value, cls, bold) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0', fontWeight: bold ? 700 : 400 }}>
      <span>{label}</span><b className={cls}>{value}</b>
    </div>
  )
  const hr = <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '6px 0' }} />
  return (
    <div className="summary-card" style={{ display: 'block', margin: '12px 0', maxWidth: 560 }}>
      {mismatch && <div className="err-inline" style={{ marginBottom: 8 }}>⚠️ הסכומים לא תואמים לאתר: מוצרים ₪{c.sale} + משלוח ₪{c.shipping} = ₪{c.paid}, ובאתר שולם ₪{siteTotal}. בדוק את המחיר וההנחה בשורות.
        {wrong.length > 0 && <div style={{ marginTop: 6 }}><button type="button" className="btn-add" onClick={fixReplacements}>תיקון המוצר המחליף לפי מה ששולם באתר</button></div>}</div>}
      {row(`סכום ששולם${c.shipping > 0 ? ` (כולל משלוח ₪${c.shipping})` : ''}`, `₪${c.paid}`, '', true)}
      {hr}
      {row('מוצרים (לפני הנחה)', `₪${c.before}`)}
      {c.discount > 0 && row(`הנחת קופון${order.coupons ? ` (${order.coupons})` : ''}`, `−₪${c.discount}`, 'neg')}
      {row('תשלום בפועל על המוצרים (אחרי קופון, בלי משלוח)', `₪${c.sale}`)}
      {c.unsuppliedPaid > 0 && <div className="cmp-sub">מתוכם ₪{c.unsuppliedPaid} על מוצרים שלא סופקו: נשאר ברווח, בלי עלות (המוצרים חזרו למלאי)</div>}
      {hr}
      <div className="cmp-sub" style={{ margin: '2px 0 4px' }}>חישוב הרווח — הכל ללא מע״מ:</div>
      {row('מחיר המכירה ללא מע״מ', `₪${c.saleNoVat}`)}
      {row('מחיר הקנייה ללא מע״מ של מה שסופק (ביום המכירה)', c.cost === null ? `חסרה עלות: ${c.missing.join(', ')}` : `−₪${c.cost}`, c.cost === null ? '' : 'neg')}
      {c.cost !== null && row('הפרש (מכירה פחות קנייה)', `₪${Math.round((c.saleNoVat - c.cost) * 100) / 100}`, '', true)}
      {row('הלקוח שילם על משלוח, ללא מע״מ', c.shippingNoVat ? `+₪${c.shippingNoVat}` : '₪0', c.shippingNoVat ? 'pos' : '')}
      {row(order.shipping_company ? `עלות המשלוח שלנו ללא מע״מ (${order.shipping_company})` : c.shipEstimated ? `עלות המשלוח שלנו ללא מע״מ — ממוצע (לא נבחרה חברת שליחויות)` : 'עלות המשלוח שלנו (אין משלוח)', c.shipCost ? `−₪${c.shipCost}` : '₪0', c.shipCost ? 'neg' : '')}
      {row(`עמלת סליקה ללא מע״מ (0.75% מ-₪${c.paid})`, `−₪${c.fee}`, 'neg')}
      {hr}
      {row('רווח', c.promoOnly ? '🎁 קד״מ: לא נספר ברווח' : c.profit === null ? '—' : `₪${c.profit} ללא מע״מ${c.shipEstimated ? ' (משלוח לפי ממוצע)' : ''}`, c.promoOnly || c.profit === null ? '' : (c.profit >= 0 ? 'pos' : 'neg'), true)}
      {c.giveCost > 0 && <div className="cmp-sub" style={{ marginTop: 4 }}>🎁 מתנה / קד״מ בהזמנה: עלות ₪{c.giveCost} ללא מע״מ. לא נכלל ברווח ההזמנה, ונספר בדשבורד ב"עלות מוצרים בפחת וקד״מ".</div>}
    </div>
  )
}

// כפתור "העתק" קטן: מעתיק את הטקסט ללוח ומראה "✓ הועתק" לשנייה וחצי
function CopyButton({ text }) {
  const [done, setDone] = useState(false)
  async function copy(e) {
    e.preventDefault(); e.stopPropagation()
    try { await navigator.clipboard.writeText(String(text || '').trim()) }
    catch { window.prompt('העתק את המספר:', String(text || '').trim()); return }
    setDone(true); setTimeout(() => setDone(false), 1500)
  }
  return <button type="button" className="cmp-tool" style={{ padding: '2px 8px', fontSize: 12 }} title="העתק את המספר" onClick={copy}>{done ? '✓ הועתק' : '📋 העתק'}</button>
}

function OrderDetails({ order }) {
  const phoneDigits = (order.customer_phone || '').replace(/\D/g, '')
  // וואטסאפ: מספר ישראלי שמתחיל ב-0 → קידומת 972
  const waNumber = phoneDigits.startsWith('0') ? `972${phoneDigits.slice(1)}` : phoneDigits
  const item = (label, value) => (
    <div style={{ padding: '4px 0' }}>
      <div style={{ fontSize: 12, color: 'var(--ink-soft)', fontWeight: 700 }}>{label}</div>
      <div style={{ whiteSpace: 'pre-wrap' }}>{value || '—'}</div>
    </div>
  )
  return (
    <div className="summary-card" style={{ display: 'block', margin: '12px 0' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <b>פרטי הזמנה #{order.order_number} מהאתר</b>
        <a href={wpOrderEditUrl(order.wc_order_id)} target="_blank" rel="noreferrer">פתח באתר ↗</a>
      </div>
      <div className="fields-grid cols-4" style={{ marginTop: 8 }}>
        {item('שם המזמין', order.customer_name)}
        {item('טלפון', phoneDigits
          ? <span><a href={`tel:${order.customer_phone}`}>{order.customer_phone}</a>{' '}<CopyButton text={order.customer_phone} />{' · '}<a href={`https://wa.me/${waNumber}`} target="_blank" rel="noreferrer">וואטסאפ</a></span>
          : null)}
        {item('אימייל', order.customer_email ? <a href={`mailto:${order.customer_email}`}>{order.customer_email}</a> : null)}
        {item('סטטוס הזמנה', ORDER_STATUS_LABELS[order.wc_status] || order.wc_status)}
        <div className="field full" style={{ margin: 0 }}>{item('כתובת למשלוח', order.shipping_address)}</div>
        {item('שיטת משלוח', order.shipping_method)}
        {item('דמי משלוח', order.shipping_total != null ? `₪${order.shipping_total}` : null)}
        {item('אמצעי תשלום', order.payment_method)}
        {item('סה"כ ההזמנה (כולל משלוח)', order.order_total != null ? `₪${order.order_total}` : null)}
        {order.coupons && item('קופון', order.coupons)}
        {/* החריטה והווריאציה מוצגות לכל מוצר בטבלת המוצרים שמתחת, כמו באתר. כאן רק יש / אין */}
        {item('חריטה אישית', order.has_engraving ? '✒️ יש (פירוט לכל מוצר בטבלה למטה)' : 'אין')}
        <div className="field full" style={{ margin: 0 }}>{item('הערת הלקוח', order.customer_note)}</div>
      </div>
    </div>
  )
}

// שדות שנערכו ידנית ב-CRM ולכן לא מתעדכנים בסנכרון מהאתר (products.manual_fields). אפשר להחזיר אותם לסנכרון
const SITE_FIELD_LABELS = { name: 'שם', sku: 'מק"ט', product_url: 'קישור', image_url: 'תמונה', category: 'קטגוריה', subcategory: 'תת-קטגוריה',
  price: 'מחיר', regular_price: 'מחיר רגיל', sale_price: 'מחיר מבצע', status: 'סטטוס', description: 'תיאור', short_description: 'תיאור קצר' }
function ManualFieldsNote({ product }) {
  const [fields, setFields] = useState(product.manual_fields || [])
  const [err, setErr] = useState('')
  if (!fields.length) return null
  async function release() {
    if (!window.confirm('להחזיר את השדות לסנכרון? בסנכרון הבא הם יתעדכנו לפי האתר.')) return
    const { error } = await supabase.from('products').update({ manual_fields: [] }).eq('id', product.id)
    if (error) { setErr(error.message); return }
    setFields([])
  }
  return (
    <div className="summary-row" style={{ display: 'block', padding: '8px 12px', margin: '10px 0' }}>
      ✋ נערך ידנית ולא מתעדכן מהאתר: <b>{fields.map(f => SITE_FIELD_LABELS[f] || f).join(', ')}</b>
      {' '}<button type="button" className="link-btn" onClick={release}>החזר לסנכרון מהאתר</button>
      {err && <div className="err-inline">{err}</div>}
    </div>
  )
}

// הזמנות של המוצר: מי קנה אותו. לפי המוצר המקושר בשורה או לפי המק"ט. לחיצה על הזמנה פותחת אותה
export function ProductOrders({ product }) {
  const nav = useNav()
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let q = supabase.from('orders')
      .select('id, order_number, order_date, created_at, customer_name, quantity, total_amount, wc_status, handling_status, not_supplied, manual_line, replaces_line_id, sku, product_id')
    const sku = String(product.sku || '').trim()
    q = sku ? q.or(`product_id.eq.${product.id},sku.ilike.${sku.replace(/[,()]/g, '')}`) : q.eq('product_id', product.id)
    q.order('order_date', { ascending: false }).then(({ data, error: e }) => {
      if (e) { setError(e.message); setRows([]); return }
      setRows(data || [])
    })
  }, [product.id])
  if (rows === null) return <div className="cmp-sub" style={{ margin: '12px 0' }}>טוען הזמנות של המוצר…</div>
  const counted = rows.filter(r => !r.not_supplied && isCountedOrder(r))
  const units = counted.reduce((a, r) => a + (Number(r.quantity) || 0), 0)
  return (
    <div className="summary-card" style={{ display: 'block', margin: '12px 0' }}>
      <b>הזמנות של המוצר</b>
      <span className="cmp-sub"> · {counted.length} הזמנות, {units} יח׳ (בלי מבוטלות, לא לספק ומוחלפים)</span>
      {error && <div className="err-inline">{error}</div>}
      {rows.length === 0 ? <div className="cmp-sub" style={{ marginTop: 6 }}>המוצר עוד לא הוזמן</div> : (
        <div className="table-wrap" style={{ marginTop: 8 }}>
          <table className="data-table">
            <thead><tr><th>תאריך</th><th>הזמנה</th><th>מזמין</th><th>כמות</th><th>מחיר מכירה</th><th>סטטוס</th><th>סטטוס טיפול</th></tr></thead>
            <tbody>
              {rows.map(r => {
                const off = r.not_supplied || !isCountedOrder(r)
                return (
                  <tr key={r.id} style={{ cursor: 'pointer', opacity: off ? 0.55 : 1 }} title="פתח את ההזמנה" onClick={() => nav.openRecord('orders', r.id)}>
                    <td>{formatDateDots(r.order_date || r.created_at)}</td>
                    <td><a href="#" onClick={e => e.preventDefault()}>{r.order_number ? `#${r.order_number}` : 'ידנית'}</a></td>
                    <td>{r.customer_name || '—'}</td>
                    <td>{Number(r.quantity)}</td>
                    <td>{r.manual_line && !r.replaces_line_id ? 'ללא חיוב' : `₪${Number(r.total_amount) || 0}`}</td>
                    <td>{r.not_supplied ? <span className="sup-stock sup-out_of_stock">{r.manual_line ? 'לא לספק' : 'הוחלף / לא לספק'}</span> : (ORDER_STATUS_LABELS[r.wc_status] || r.wc_status || 'ידנית')}</td>
                    <td>{r.handling_status || '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ProductBreakdown({ form }) {
  const c = calcProduct(form)
  const row = (label, value, cls) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
      <span>{label}</span><b className={cls}>{value}</b>
    </div>
  )
  return (
    <div className="summary-card" style={{ display: 'block', margin: '12px 0' }}>
      {row('מחיר מכירה ללא מע״מ', `₪${c.priceNoVat}`)}
      {row('מחיר קנייה ללא מע״מ (אחרי הנחת ספק)', `−₪${c.costAfterDiscount}`, 'neg')}
      {row('עמלת סליקה ללא מע״מ (0.75%)', `−₪${c.clearingFee}`, 'neg')}
      {c.shipCost > 0 && row(`הובלה (משלוח חינם מעל ₪${FREE_SHIP_OVER})`, `−₪${c.shipCost}`, 'neg')}
      <div className="cmp-sub">לידיעה: מחיר קנייה כולל מע״מ ₪{c.costWithVat}</div>
      <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '6px 0' }} />
      {row('רווח סופי', `₪${c.profit} ללא מע״מ (${c.margin}%)`, c.profit >= 0 ? 'pos' : 'neg')}
    </div>
  )
}

export function EditModal({ config, initial, onPrev, onNext, onCancel, onSave, onDelete, onOrderChanged, onStockChanged, title, error }) {
  // שדות manualOnly (מסונכרנים מהאתר) לא ניתנים לעריכה בהזמנת אתר
  const fieldsFor = config.fields.filter(f => !(f.manualOnly && initial.wc_order_id))
  const [form, setForm] = useState(() => {
    const f = {}
    fieldsFor.forEach(fld => { f[fld.key] = initial[fld.key] ?? fld.default ?? '' })
    return f
  })

  function set(key, val) { setForm(f => ({ ...f, [key]: val })) }

  return (
    <div className="overlay" onClick={e => { if (e.target === e.currentTarget) onCancel() }}>
      <div className={`modal${config.modalWide ? ' wide' : ''}`}>
        <div className="modal-title-row">
          {(onPrev || onNext) && <button type="button" className="btn btn-ghost" disabled={!onPrev} onClick={onPrev} title="ההזמנה שמעל בטבלה (השינויים שלא נשמרו לא יישמרו)">→ הזמנה קודמת</button>}
          <h2>{title || (initial.id ? (initial.order_number ? `הזמנה #${initial.order_number}` : 'עריכה') : `${config.label.slice(0, -1) || config.label} חדש`)}</h2>
          {(onPrev || onNext) && <button type="button" className="btn btn-ghost" disabled={!onNext} onClick={onNext} title="ההזמנה שמתחת בטבלה (השינויים שלא נשמרו לא יישמרו)">הזמנה הבאה ←</button>}
        </div>
        {error && <div className="err-inline">{error}</div>}

        {config.isOrder && initial.id && <OrderPanel order={initial} onChanged={onOrderChanged} />}

        <div className="fields-grid">
        {fieldsFor.map(fld => (
          <Fragment key={fld.key}>
          <div className={`field${fld.type === 'textarea' || fld.type === 'file' || fld.link ? ' full' : ''}`}>
            <label>{fld.label}</label>
            {fld.type === 'textarea' ? (
              <textarea value={form[fld.key]} onChange={e => set(fld.key, e.target.value)} />
            ) : fld.type === 'select' ? (
              <select value={form[fld.key]} onChange={e => set(fld.key, e.target.value)}>
                {fld.options.map(o => <option key={o} value={o}>{o || '—'}</option>)}
              </select>
            ) : fld.type === 'checkbox' ? (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                <input type="checkbox" checked={!!form[fld.key]} onChange={e => set(fld.key, e.target.checked)} /> כן
              </label>
            ) : fld.type === 'file' ? (
              <FileField value={form[fld.key]} onChange={v => set(fld.key, v)} />
            ) : fld.type === 'relation' ? (
              <RelationField value={form[fld.key]} onChange={v => set(fld.key, v)} relation={fld.relation} />
            ) : fld.link ? (
              <div className="link-input-row">
                <input type="text" dir="ltr" value={form[fld.key]} onChange={e => set(fld.key, e.target.value)} placeholder="https://" />
                {/^https?:\/\//i.test(String(form[fld.key] || '').trim())
                  ? <a className="btn-view-link" href={String(form[fld.key]).trim()} target="_blank" rel="noopener noreferrer">{fld.link} ↗</a>
                  : <span className="btn-view-link disabled" title="אין קישור תקין">{fld.link}</span>}
              </div>
            ) : (
              <input
                type={fld.type === 'number' ? 'number' : fld.type === 'date' ? 'date' : 'text'}
                value={form[fld.key]}
                onChange={e => set(fld.key, e.target.value)}
              />
            )}
          </div>
          {/* המלאי ליד שם המוצר */}
          {config.isProduct && initial.id && fld.key === 'name' && <ProductStock product={initial} onChanged={onStockChanged} />}
          </Fragment>
        ))}
        </div>

        {config.isOrder && initial.id && <OrderLog order={initial} />}

        {config.isProduct && <ProductBreakdown form={form} />}
        {config.isProduct && initial.manual_fields?.length > 0 && <ManualFieldsNote product={initial} />}
        {config.isProduct && initial.id && <ProductOrders product={initial} />}

        {config.hasLoginAction && <SetPasswordAction email={form.email} />}

        <div className="modal-actions">
          {onDelete && <button className="btn btn-danger" onClick={onDelete}>מחיקה</button>}
          <button className="btn btn-ghost" onClick={onCancel}>ביטול</button>
          <button className="btn btn-primary" onClick={() => onSave(form)}>שמירה</button>
        </div>
      </div>
    </div>
  )
}

// קוביות סטטוסים במסך ההזמנות: סטטוס טיפול, חברת משלוחים ותאריך מסירה. לחיצה מסננת את הטבלה, לחיצה נוספת מבטלת
function OrderStatusChips({ rows, config, filterValues, setFilter }) {
  const statuses = config.fields.find(f => f.key === 'handling_status')?.options.filter(Boolean) || []
  const open = rows.filter(r => r.wc_status === 'processing' || !r.wc_status)
  const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toLocaleDateString('sv-SE') }
  const chip = (key, value, label, count, tone) => {
    const on = (filterValues[key] || '') === value
    return <button key={key + value} type="button" className={`status-chip ${on ? 'on' : ''} ${tone || ''}`} onClick={() => setFilter(key, on ? '' : value)}>{label} <b>{count}</b></button>
  }
  const cnt = (key, v) => rows.filter(r => (v === '__none' ? !r[key] : r[key] === v)).length
  const couriers = [...new Set(rows.map(r => r.shipping_company).filter(Boolean))]
  const today = day(0), tomorrow = day(1)
  return (
    <div className="status-chips">
      <div><span className="cmp-sub">סטטוס טיפול:</span>
        {statuses.map(s => chip('handling_status', s, s, cnt('handling_status', s)))}
        {chip('handling_status', '__none', 'בלי סטטוס', cnt('handling_status', '__none'), 'warn')}
      </div>
      <div><span className="cmp-sub">משלוחים:</span>
        {couriers.map(c => chip('shipping_company', c, c, cnt('shipping_company', c)))}
        {chip('delivery_date', today, '📅 מסירה היום', cnt('delivery_date', today))}
        {chip('delivery_date', tomorrow, '📅 מסירה מחר', cnt('delivery_date', tomorrow))}
        <span className="cmp-sub" title="הזמנות בטיפול שלא נבחרה להן חברה">בטיפול בלי חברה: <b>{open.filter(r => !r.shipping_company && !/איסוף/.test(r.shipping_method || '') && r.wc_status).length}</b></span>
      </div>
    </div>
  )
}
