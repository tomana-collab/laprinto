import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'

// שמות המשתמשים לפי אימייל, נטען פעם אחת לכל המסך
let names = null
const loadNames = () => names || (names = supabase.from('team_members').select('full_name, email').then(({ data }) => {
  if (!data) names = null
  return new Map((data || []).map(m => [String(m.email || '').toLowerCase(), m.full_name]))
}))

// תגית "הוחלף מוצר ע״י": מי הוסיף את המוצר המחליף (orders.created_by של שורה עם replaces_line_id)
export default function ReplacedTag({ lines }) {
  const emails = [...new Set((lines || []).filter(l => l.replaces_line_id).map(l => l.created_by || ''))]
  const [map, setMap] = useState(null)
  useEffect(() => { if (emails.length) loadNames().then(setMap) }, [emails.length])
  if (!emails.length) return null
  const who = emails.map(e => map?.get(e.toLowerCase()) || e.split('@')[0]).filter(Boolean).join(', ')
  return <div><span className="swap-tag">🔁 הוחלף מוצר{who ? ` ע״י ${who}` : ''}</span></div>
}
