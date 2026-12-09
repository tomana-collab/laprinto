import { FINANCE_START } from './format'
import { monthList } from './finance'

// בחירת תקופה לסיכומים: חודש (ברירת מחדל: הנוכחי), רבעון, כל התקופה או טווח תאריכים מותאם.
// range(key, custom) מחזיר [from, to) כשתאריך 'to' לא כלול ('' = בלי גבול עליון)
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const MONTH_NAMES = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר']
export const monthLabel = key => { const [y, m] = key.split('-'); return `${MONTH_NAMES[Number(m) - 1]} ${y}` }

export const currentMonthKey = () => `m:${new Date().getFullYear()}-${pad(new Date().getMonth() + 1)}`

export function quarterList(now = new Date()) {
  const out = []
  const first = FINANCE_START.slice(0, 7)
  let y = now.getFullYear(), q = Math.floor(now.getMonth() / 3) + 1
  while (`${y}-${pad((q - 1) * 3 + 1)}` >= first.slice(0, 5) + pad(Math.floor((Number(first.slice(5)) - 1) / 3) * 3 + 1)) {
    const nm = q * 3 + 1
    out.push({ key: `q:${y}-Q${q}`, label: `רבעון ${q} ${y}`, from: `${y}-${pad((q - 1) * 3 + 1)}-01`, to: nm > 12 ? `${y + 1}-01-01` : `${y}-${pad(nm)}-01` })
    q--; if (q === 0) { q = 4; y-- }
  }
  return out
}

export function periodChoices() {
  return {
    months: monthList().map(m => ({ key: `m:${m.key}`, label: monthLabel(m.key), from: m.from, to: m.to })),
    quarters: quarterList(),
  }
}

export function rangeOf(key, custom = {}) {
  if (key === 'all') return [FINANCE_START, '']
  if (key === 'custom') return [custom.from || FINANCE_START, custom.to ? ymd(new Date(new Date(custom.to).getTime() + 86400000)) : '']
  const { months, quarters } = periodChoices()
  const p = [...months, ...quarters].find(x => x.key === key)
  return p ? [p.from, p.to] : [FINANCE_START, '']
}
export const periodName = (key, custom = {}) => {
  if (key === 'all') return 'כל התקופה'
  if (key === 'custom') return `${custom.from || ''}–${custom.to || ''}`
  const { months, quarters } = periodChoices()
  return [...months, ...quarters].find(x => x.key === key)?.label || ''
}
