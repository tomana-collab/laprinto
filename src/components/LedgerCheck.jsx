import { formatDateDots } from '../lib/format'

// סימון V: התעודה נבדקה מול הכרטסת של הספק. לחיצה מסמנת / מבטלת
export default function LedgerCheck({ receipt, onToggle }) {
  const on = !!receipt.ledger_checked_at
  const tip = on ? `נבדק מול כרטסת ב-${formatDateDots(receipt.ledger_checked_at)}${receipt.ledger_checked_by ? ` ע״י ${receipt.ledger_checked_by}` : ''}. לחיצה מבטלת` : 'סימון שהתעודה נבדקה מול הכרטסת של הספק'
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label="נבדק מול כרטסת" className={`ledger-check${on ? ' on' : ''}`} title={tip}
      onClick={e => { e.stopPropagation(); onToggle(!on) }}>{on ? '✓' : ''}</button>
  )
}
