import { useNav } from '../contexts/NavContext'
import { formatDateDots } from '../lib/format'
import { money } from '../lib/receipts'
import { sum } from '../lib/suppliers'

// טבלת תשלומים: של ספק אחד, או של כל הספקים (showSupplier)
// חודשים לבחירה: 18 החודשים האחרונים (כולל הנוכחי), ועוד החודש שנבחר אם הוא מחוץ לטווח
export function monthOptions(extra = '') {
  const out = []
  const d = new Date(); d.setDate(1)
  for (let i = 0; i < 18; i++) { out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() - 1) }
  if (extra && !out.includes(extra)) out.push(extra)
  return out.sort().reverse()
}
const fmtMonth = m => m.split('-').reverse().join('/')

export default function SupplierPaysTable({ pays, showSupplier, onSupplier, onDelete, onAllocate, onMonth }) {
  const { openRecord } = useNav()
  const cols = showSupplier ? 9 : 8
  return (
    <div className="table-wrap"><table className="data-table">
      <thead><tr><th>תאריך</th>{showSupplier && <th>ספק</th>}<th>סכום</th><th title="החודש שהתשלום נספר בו בסיכומים החודשיים">על חודש</th><th>איך שולם</th><th>מי שילם</th><th>על מה</th><th>הערה</th><th></th></tr></thead>
      <tbody>
        {pays.length > 0 && <tr className="totals-row"><td colSpan={showSupplier ? 2 : 1}>סה״כ ({pays.length})</td><td>{money(sum(pays, p => p.amount))}</td><td colSpan={6}></td></tr>}
        {pays.length === 0 && <tr><td className="empty-col" colSpan={cols}>אין תשלומים</td></tr>}
        {pays.map(p => (
          <tr key={p.id} style={{ cursor: 'default' }}>
            <td>{formatDateDots(p.date)}</td>
            {showSupplier && <td><a href="#" onClick={e => { e.preventDefault(); onSupplier(p.supplier.id) }}>{p.supplier.name}</a></td>}
            <td><b className="pos">{money(p.amount)}</b>{p.credit > 0.005 && <div className="cmp-sub">{money(p.credit)} עוד לא שויכו</div>}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{p.source === 'payment' && onMonth
              ? <select value={p.forMonth} title="החודש שהתשלום נספר בו בסיכומים. לשינוי: בחר חודש אחר" onChange={e => onMonth(p, e.target.value)}>{monthOptions(p.forMonth).map(m => <option key={m} value={m}>{fmtMonth(m)}{m === p.date.slice(0, 7) ? '' : ' ◂'}</option>)}</select>
              : fmtMonth(p.forMonth)}</td>
            <td>{p.method || '—'}{p.ref && <div className="cmp-sub">{p.ref}</div>}</td>
            <td>{p.payer || '—'}</td>
            <td style={{ maxWidth: 320 }}>{p.docs.length ? p.docs.map((d, i) => <span key={d.id}>{i > 0 && ', '}<a href="#" title={`${d.label} · ${money(d.gross)}`} onClick={e => { e.preventDefault(); openRecord('receipts', d.id) }}>{d.name}</a></span>) : '—'}</td>
            <td>{p.notes || (p.source === 'marked' ? <span className="cmp-sub" title="סומן כשולם ישר בתעודה. אפשר לשנות בקליטת תעודות">סומן בתעודה</span> : '—')}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{p.source === 'payment' && <>
              {p.credit > 0.005 && p.supplier.openDocs.length > 0 && <button type="button" className="cmp-tool" title="משייך את מה שנשאר לתעודות הפתוחות, מהישנה לחדשה" onClick={() => onAllocate(p)}>שיוך לתעודות</button>}{' '}
              <button type="button" className="cmp-tool" title="ביטול התשלום: התעודות חוזרות להיות פתוחות" onClick={() => onDelete(p)}>🗑</button></>}</td>
          </tr>
        ))}
      </tbody>
    </table></div>
  )
}
