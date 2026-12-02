import { useState } from 'react'
import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { money } from '../lib/receipts'
import { statement, sum, r2, NONE } from '../lib/suppliers'
import ExportButtons from './ExportButtons'
import LedgerCheck from './LedgerCheck'
import SupplierPaysTable from './SupplierPaysTable'
import SupplierReturns from './SupplierReturns'

// ספק אחד: פרטים, כמה אנחנו עומדים איתו, כרטסת עם יתרה רצה, תעודות והוצאות, תשלומים והחזרות
export default function SupplierCard({ s, month, months, monthLabel, setMonth, onBack, onEdit, onPay, onCheck, onDelete, onAllocate, onMonth, onChanged }) {
  const { openRecord } = useNav()
  const [tab, setTab] = useState('statement')
  const [sel, setSel] = useState(() => new Set())
  const inMonth = x => !month || x.date.slice(0, 7) === month
  const docs = s.docs.filter(inMonth).reverse(), pays = s.pays.filter(inMonth).reverse()
  const returns = s.returns.filter(inMonth), waitingCredit = s.returns.filter(x => !x.credited)
  const st = statement(s, month)
  const retText = x => `${x.name} × ${x.qty} · ${x.credited ? `הזיכוי התקבל${x.creditDoc ? `, תעודה ${x.creditDoc}` : ''}` : 'ממתין לזיכוי'}`
  const picked = docs.filter(d => sel.has(d.id))
  const toPay = picked.filter(d => d.open > 0.005), toCheck = picked.filter(d => d.kind === 'goods' && !d.row.ledger_checked_at)
  const toggle = id => setSel(p => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n })
  const real = s.id !== NONE
  const period = month ? monthLabel(month) : 'כל התקופה'
  const bal = b => b < -0.005 ? `זכות ${money(-b)}` : money(Math.max(0, b))
  const waiting = s.docs.filter(d => d.waiting)
  const details = [s.contact_person && `👤 ${s.contact_person}`, s.products_supplied && `📦 ${s.products_supplied}`, s.terms && `📝 ${s.terms}`].filter(Boolean)
  const TABS = [['statement', `כרטסת (${st.rows.length})`], ['docs', `תעודות והוצאות (${docs.length})`], ['pays', `תשלומים (${pays.length})`], ...(real ? [['returns', `החזרות (${returns.length})`]] : [])]
  return (
    <div>
      <button type="button" className="link-btn" style={{ marginBottom: 8 }} onClick={onBack}>→ לכל הספקים</button>
      <div className="module-head">
        <h2>🏢 {s.name}</h2>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="head-select" value={month} onChange={e => setMonth(e.target.value)}><option value="">כל התקופה</option>{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select>
          <ExportButtons name="karteset" title={`כרטסת ${s.name} · ${period}`} getData={() => ({
            headers: ['תאריך', 'תנועה', 'פירוט', 'חובה (תעודות)', 'זכות (תשלומים והחזרות)', 'יתרה לתשלום'],
            rows: [...(month ? [['', 'יתרת פתיחה', '', '', '', st.opening]] : []),
              ...st.rows.map(m => [formatDateDots(m.date), m.text, m.pay ? [m.pay.method, m.pay.ref, m.pay.payer, m.pay.docs.map(d => d.name).join(', ')].filter(Boolean).join(' · ') : m.ret ? retText(m.ret) : '', m.debit || '', m.credit || '', m.balance])],
          })} />
          {real && <button className="btn-add" onClick={onEdit}>✏️ פרטי הספק</button>}
          {real && <button className="btn-add" onClick={() => onPay([])}>💳 רישום תשלום</button>}
        </div>
      </div>
      {(details.length > 0 || s.phone || s.email) && <div className="cmp-sub" style={{ margin: '-4px 0 12px', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        {s.phone && <a href={`tel:${s.phone}`}>📞 <bdi dir="ltr">{s.phone}</bdi></a>}{s.email && <a href={`mailto:${s.email}`}>✉️ {s.email}</a>}{details.map(d => <span key={d}>{d}</span>)}
      </div>}

      <div className="summary-row wide">
        <div className="summary-card"><span>{s.balance < -0.005 ? 'יתרת זכות שלנו אצל הספק, נכון לעכשיו' : 'חייבים לספק, נכון לעכשיו'}</span><b className={s.balance > 0.005 ? 'neg' : 'pos'}>{money(Math.abs(s.balance))}</b></div>
        <div className="summary-card"><span>תעודות והוצאות · {period} · לפני מע״מ {money(sum(docs, d => d.net))}</span><b>{money(sum(docs, d => d.gross))}</b></div>
        <div className="summary-card"><span>שילמנו · {period}</span><b className="pos">{money(sum(pays, p => p.amount))}</b></div>
        {s.returns.length > 0 && <div className="summary-card"><span>הוחזר לספק · {period}{waitingCredit.length ? ` · ממתין לזיכוי ${money(sum(waitingCredit, x => x.gross))}` : ''}</span><b className="pos">{money(sum(returns, x => x.gross))}</b></div>}
        <div className="summary-card"><span>תעודות פתוחות{waiting.length ? ` · ${waiting.length} בהמתנה לאספקה` : ''}</span><b>{s.openDocs.length}</b></div>
      </div>

      <div className="status-filter">{TABS.map(([k, l]) => <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === 'statement' && <div className="table-wrap"><table className="data-table">
        <thead><tr><th>תאריך</th><th>תנועה</th><th>פירוט</th><th>חובה (תעודות)</th><th>זכות (תשלומים והחזרות)</th><th>יתרה לתשלום</th></tr></thead>
        <tbody>
          {month && <tr className="totals-row"><td colSpan={5}>יתרת פתיחה</td><td>{bal(st.opening)}</td></tr>}
          {st.rows.length === 0 && <tr><td className="empty-col" colSpan={6}>אין תנועות{month ? ` ב${period}` : ''}</td></tr>}
          {st.rows.map(m => (
            <tr key={m.key} style={{ cursor: 'default' }}>
              <td>{formatDateDots(m.date)}</td>
              <td>{m.doc ? <a href="#" onClick={e => { e.preventDefault(); openRecord('receipts', m.doc.id) }}>{m.text}</a> : <b>{m.text}</b>}</td>
              <td className="cmp-sub" style={{ maxWidth: 360 }}>{m.pay ? [m.pay.method, m.pay.ref, m.pay.payer, m.pay.docs.length ? `${m.pay.docs.length === 1 ? 'על' : `על ${m.pay.docs.length} מסמכים:`} ${m.pay.docs.map(d => d.name).join(', ')}` : 'עוד לא שויך לתעודות'].filter(Boolean).join(' · ') : m.ret ? retText(m.ret) : m.doc.waiting ? 'בהמתנה לאספקה' : ''}</td>
              <td>{m.debit ? money(m.debit) : ''}</td>
              <td className="pos">{m.credit ? money(m.credit) : ''}</td>
              <td><b className={m.balance > 0.005 ? 'neg' : 'pos'}>{bal(m.balance)}</b></td>
            </tr>
          ))}
          {st.rows.length > 0 && <tr className="totals-row"><td colSpan={3}>{month ? `סוף ${period}` : 'סה״כ'}</td><td>{money(sum(st.rows, m => m.debit))}</td><td>{money(sum(st.rows, m => m.credit))}</td><td>{bal(st.closing)}</td></tr>}
        </tbody>
      </table></div>}

      {tab === 'docs' && <>
        {picked.length > 0 && <div className="bulk-bar">
          <b>נבחרו {picked.length} · פתוח {money(r2(sum(picked, d => d.open)))}</b>
          {real && toPay.length > 0 && <button className="btn-add" onClick={() => { onPay(toPay.map(d => d.id)); setSel(new Set()) }}>💳 תשלום על הנבחרות</button>}
          {toCheck.length > 0 && <button className="btn-add" onClick={() => { onCheck(toCheck.map(d => d.id), true); setSel(new Set()) }}>✓ נבדקו מול כרטסת</button>}
          <button className="btn-add" onClick={() => setSel(new Set())}>ביטול בחירה</button>
        </div>}
        <div className="table-wrap"><table className="data-table">
          <thead><tr>
            <th style={{ width: 32 }}><input type="checkbox" aria-label="בחירת הכול" checked={docs.length > 0 && picked.length === docs.length} onChange={() => setSel(picked.length === docs.length ? new Set() : new Set(docs.map(d => d.id)))} /></th>
            <th>תאריך</th><th>מסמך</th><th>אספקה</th><th>לפני מע״מ</th><th>כולל מע״מ</th><th>שולם</th><th>פתוח</th><th>נבדק מול כרטסת</th></tr></thead>
          <tbody>
            {docs.length > 0 && <tr className="totals-row"><td></td><td colSpan={3}>סה״כ ({docs.length})</td><td>{money(sum(docs, d => d.net))}</td><td>{money(sum(docs, d => d.gross))}</td><td>{money(sum(docs, d => d.paid))}</td><td>{money(sum(docs, d => d.open))}</td><td>{docs.filter(d => d.row.ledger_checked_at).length} מתוך {docs.filter(d => d.kind === 'goods').length}</td></tr>}
            {docs.length === 0 && <tr><td className="empty-col" colSpan={9}>אין תעודות{month ? ` ב${period}` : ''}</td></tr>}
            {docs.map(d => (
              <tr key={d.id} style={{ cursor: 'default' }}>
                <td><input type="checkbox" aria-label={`בחירת ${d.label}`} checked={sel.has(d.id)} onChange={() => toggle(d.id)} /></td>
                <td>{formatDateDots(d.date)}</td>
                <td><a href="#" onClick={e => { e.preventDefault(); openRecord('receipts', d.id) }}>{d.name}</a><div className="cmp-sub">{d.kind === 'goods' ? 'סחורה' : 'הוצאה כללית'}</div></td>
                <td>{d.kind === 'goods' ? <span className={d.waiting ? 'neg' : 'pos'}>{d.waiting ? 'בהמתנה' : 'נקלט'}</span> : '—'}</td>
                <td>{money(d.net)}</td><td><b>{money(d.gross)}</b></td>
                <td className={d.paid ? 'pos' : ''}>{d.paid ? money(d.paid) : '—'}</td>
                <td>{d.returned > 0.005 && <div className="cmp-sub">קוזז מהחזרות {money(d.returned)}</div>}{d.open > 0.005 ? <b className="neg">{money(d.open)}</b> : d.open < -0.005 ? <span className="pos">זכות {money(-d.open)}</span> : '✓'}</td>
                <td>{d.kind === 'goods' ? <LedgerCheck receipt={d.row} onToggle={on => onCheck([d.id], on)} /> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </>}

      {tab === 'returns' && <SupplierReturns supplierId={s.id} month={month} onChanged={onChanged} />}
      {tab === 'pays' && <SupplierPaysTable pays={pays} onDelete={onDelete} onAllocate={onAllocate} onMonth={onMonth} />}
    </div>
  )
}
