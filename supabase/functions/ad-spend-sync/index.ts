// Edge Function: ad-spend-sync
// מושך את הוצאות הפרסום היומיות של לפרינטו (גוגל אדס ומטא) מהפורטל של טומנה ושומר ב-ad_spend_daily.
// החיבורים לגוגל ולמטא נשארים בטומנה. כאן מתקבלים רק תאריך, פלטפורמה וסכום, לפי מה שהפלטפורמה דיווחה (בלי תוספת מע״מ).
// כל ריצה מושכת הכול מתחילת המעקב: כמות קטנה, וכך תיקונים בדיעבד וימים שהושלמו מאוחר נכנסים לבד.
//
// הפעלה: pg_cron בלבד, כל יום ב-10:00 (call_edge עם x-cron-secret).
// פריסה: supabase functions deploy ad-spend-sync --no-verify-jwt
// סודות: AD_SPEND_URL (הכתובת בטומנה), AD_SPEND_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
const respond = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })

const JOB = 'ad_spend'
const START = '2026-10-01' // FINANCE_START ב-src/lib/format.js
const israelDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date())

type Row = { date: string; platform: string; spend: number; currency: string | null }

async function pull(): Promise<Row[]> {
  const base = Deno.env.get('AD_SPEND_URL'), key = Deno.env.get('AD_SPEND_KEY')
  if (!base || !key) throw new Error('חסרה הגדרת חיבור לטומנה (AD_SPEND_URL / AD_SPEND_KEY)')
  const u = new URL(base)
  u.searchParams.set('from', START)
  u.searchParams.set('to', israelDay())
  const r = await fetch(u, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(20000) })
  if (!r.ok) { await r.body?.cancel(); throw new Error('הפורטל של טומנה החזיר שגיאה ' + r.status) }
  const { rows } = await r.json()
  if (!Array.isArray(rows)) throw new Error('תשובה לא תקינה מהפורטל של טומנה')
  for (const x of rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(x?.date) || !['google', 'meta'].includes(x?.platform) || typeof x?.spend !== 'number' || !(x.spend >= 0)) throw new Error('שורה לא תקינה מהפורטל של טומנה')
    // סכום במטבע אחר לא נספר כשקלים
    if (x.currency && x.currency !== 'ILS') throw new Error(`מטבע לא נתמך: ${String(x.currency).slice(0, 8)} (${x.platform})`)
  }
  return rows
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405)
  const secret = req.headers.get('x-cron-secret')
  const { data: ok } = secret ? await admin.rpc('verify_cron_secret', { p: secret }) : { data: false }
  if (ok !== true) return respond({ error: 'Unauthorized' }, 401)

  const { data: run, error: runErr } = await admin.from('job_runs').insert({ job_type: JOB, trigger: 'cron', status: 'running' }).select('id').single()
  if (runErr) return respond({ error: runErr.code === '23505' ? 'כבר רץ' : runErr.message }, runErr.code === '23505' ? 409 : 500)
  const finish = (patch: Record<string, unknown>) => admin.from('job_runs').update({ finished_at: new Date().toISOString(), ...patch }).eq('id', run.id)
  try {
    const rows = await pull()
    const now = new Date().toISOString()
    if (rows.length) {
      const { error } = await admin.from('ad_spend_daily').upsert(rows.map(x => ({ date: x.date, platform: x.platform, spend: x.spend, updated_at: now })), { onConflict: 'date,platform' })
      if (error) throw new Error('שמירה: ' + error.message)
    }
    await finish({ status: 'success', records_total: rows.length, success_count: rows.length })
    return respond({ ok: true, rows: rows.length })
  } catch (e) {
    const msg = String(e instanceof Error ? e.message : e).slice(0, 300)
    await finish({ status: 'failed', failure_count: 1, errors: [{ error: msg }] })
    return respond({ error: msg }, 500)
  }
})
