// Edge Function: מסנכרן מ-WooCommerce (laprinto.co.il) לטבלאות products ו-orders.
// גוף הבקשה: { target: 'products' | 'orders' | 'all' } (ברירת מחדל: products).
//
// מוצרים: מושך את כל המוצרים המפורסמים ומסנכרן לטבלת products. מעדכן רק נתוני אתר (שם, מחירים, קישור, תמונה) — לעולם לא נוגע בעלות,
// הוצאות נלוות, ספק, הערות או סטטוס של מוצר קיים.
//
// מי יכול להפעיל:
//  1. משתמש מחובר ל-CRM (כפתור "סנכרן מהאתר")
//  2. קריאה אוטומטית (pg_cron / Make) עם כותרת x-sync-secret התואמת ל-SYNC_SECRET
//
// Secrets נדרשים: WC_SITE_URL, WC_CONSUMER_KEY, WC_CONSUMER_SECRET (הרשאת Read מספיקה),
// ו-SYNC_SECRET (רק לקריאה אוטומטית).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sync-secret',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const WC_SITE_URL = (Deno.env.get('WC_SITE_URL') || '').replace(/\/$/, '')
const WC_KEY = Deno.env.get('WC_CONSUMER_KEY')
const WC_SECRET = Deno.env.get('WC_CONSUMER_SECRET')
const SYNC_SECRET = Deno.env.get('SYNC_SECRET')

const num = (v: unknown) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v))

// HTML entities בשמות מוצרים מ-WooCommerce (&amp; וכו')
const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')

// אימות דו-שלבי: למשתמש עם גורם אימות מאומת, טוקן של שלב ראשון בלבד (aal1) לא מספיק
function mfaSatisfied(user: any, bearer: string): boolean {
  const hasMfa = (user?.factors || []).some((f: any) => f.status === 'verified')
  if (!hasMfa) return true
  try {
    const payload = JSON.parse(atob(bearer.replace(/^Bearer\s+/i, '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.aal === 'aal2'
  } catch { return false }
}

// קריאה מתוזמנת (pg_cron) מזוהה לפי סוד פנימי שנבדק מול ה-Vault במסד
async function isCron(req: Request): Promise<boolean> {
  const s = req.headers.get('x-cron-secret')
  if (!s) return false
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const { data } = await admin.rpc('verify_cron_secret', { p: s })
  return data === true
}

async function authorized(req: Request): Promise<boolean> {
  const secretHeader = req.headers.get('x-sync-secret')
  if (SYNC_SECRET && secretHeader && secretHeader === SYNC_SECRET) return true

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return false
  const callerClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } })
  const { data: { user } } = await callerClient.auth.getUser()
  if (!user?.email) return false
  if (!mfaSatisfied(user, authHeader)) return false

  // רק מי שרשום ב-team_members (אותה הגבלה כמו ההרשמה ל-CRM)
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)
  const { data: member } = await admin.from('team_members').select('id').ilike('email', user.email).maybeSingle()
  return !!member
}

async function fetchAllWcProducts() {
  const auth = 'Basic ' + btoa(`${WC_KEY}:${WC_SECRET}`)
  const all: any[] = []
  for (let page = 1; page <= 50; page++) {
    const url = `${WC_SITE_URL}/wp-json/wc/v3/products?per_page=100&page=${page}&status=any`
    const res = await fetch(url, { headers: { Authorization: auth } })
    if (!res.ok) throw new Error(`WooCommerce החזיר ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const batch = await res.json()
    all.push(...batch.filter((p: any) => p.status !== 'draft')) // מוצרי טיוטה לא נמשכים
    const totalPages = Number(res.headers.get('x-wp-totalpages') || 1)
    if (page >= totalPages) break
  }
  return all
}

// וריאציות של מוצר משתנה (variable). רק וריאציות מפורסמות.
async function fetchVariations(parentId: number) {
  const auth = 'Basic ' + btoa(`${WC_KEY}:${WC_SECRET}`)
  const all: any[] = []
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`${WC_SITE_URL}/wp-json/wc/v3/products/${parentId}/variations?per_page=100&page=${page}`, {
      headers: { Authorization: auth },
    })
    if (!res.ok) throw new Error(`WooCommerce (וריאציות ${parentId}) החזיר ${res.status}: ${(await res.text()).slice(0, 200)}`)
    all.push(...(await res.json()))
    if (page >= Number(res.headers.get('x-wp-totalpages') || 1)) break
  }
  return all
}

type WcCat = { id: number; name: string; slug: string; parent: number }

async function fetchAllWcCategories(): Promise<Map<number, WcCat>> {
  const auth = 'Basic ' + btoa(`${WC_KEY}:${WC_SECRET}`)
  const map = new Map<number, WcCat>()
  for (let page = 1; page <= 20; page++) {
    const res = await fetch(`${WC_SITE_URL}/wp-json/wc/v3/products/categories?per_page=100&page=${page}`, {
      headers: { Authorization: auth },
    })
    if (!res.ok) throw new Error(`WooCommerce (קטגוריות) החזיר ${res.status}: ${(await res.text()).slice(0, 200)}`)
    const batch: WcCat[] = await res.json()
    batch.forEach(c => map.set(c.id, c))
    if (page >= Number(res.headers.get('x-wp-totalpages') || 1)) break
  }
  return map
}

// בוחר את הקטגוריה העמוקה ביותר של המוצר ומחזיר אותה + השורש שלה
function resolveCategory(wcCats: any[] | undefined, catMap: Map<number, WcCat>) {
  const depth = (id: number) => {
    let d = 0
    for (let c = catMap.get(id); c && c.parent && d < 10; c = catMap.get(c.parent)) d++
    return d
  }
  const real = (wcCats || []).filter(c => c.slug !== 'uncategorized')
  if (!real.length) return { category: '', subcategory: '' }
  const deepest = real.reduce((a, b) => (depth(b.id) > depth(a.id) ? b : a))
  let root = catMap.get(deepest.id)
  for (let i = 0; root && root.parent && catMap.get(root.parent) && i < 10; i++) root = catMap.get(root.parent)
  const rootName = decode(root?.name || deepest.name)
  const deepName = decode(deepest.name)
  return { category: rootName, subcategory: deepName === rootName ? '' : deepName }
}

// כתובת התמונה הראשית כפי שהיא בחנות (לא מורידים ולא משכפלים).
// וריאציה: התמונה של הווריאציה אם הוגדרה, אחרת התמונה הראשית של מוצר האב.
const imageSrc = (img: any): string | null => (img && typeof img.src === 'string' && img.src.trim()) ? img.src.trim() : null
function mainImage(wc: any, parent: any | null): string | null {
  if (parent) return imageSrc(wc.image) ?? imageSrc(parent.images?.[0])
  return imageSrc(wc.images?.[0])
}

const plainText = (html: unknown) => decode(String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')).trim()
const hasDims = (d: any) => !!d && [d.length, d.width, d.height].some(v => v !== '' && v != null)
// חריטה אישית מופעלת למוצר באתר (תוסף personalization-addon): meta _tomana_personalization_enabled = 'yes'.
// בוריאציה הערך נקבע במוצר האב
const engravingEnabled = (p: any) => (p?.meta_data || []).some((m: any) => m?.key === '_tomana_personalization_enabled' && String(m.value) === 'yes')

type Stats = { total: number; inserted: number; updated: number; errors: string[] }


// Versioned components are private in WordPress. Only an opaque reference travels on WC items.
const refOf = (x:any):string => String((x.meta_data||[]).find((m:any)=>m.key==='_laprinto_bundle_ref')?.value || '')
const skuKey = (s:any) => String(s||'').trim().toUpperCase()
const cents = (n:any) => Math.round((Number(n)+Number.EPSILON)*100)
function validateParts(v:any) {
  const a=v?.parts
  if(![1,2].includes(v?.v) || !Array.isArray(a) || a.length!==2 || a.some((p:any)=>
    !Number.isSafeInteger(p.id) || p.id<0 || typeof p.name!=='string' || !p.name.trim() || !skuKey(p.sku)
  ) || skuKey(a[0].sku)===skuKey(a[1].sku))
    throw new Error('נתוני רכיבי הבאנדל לא תקינים')
  return a.map(({id,name,sku}:any)=>({id,name,sku}))
}
async function getPairs(objects:any[]) {
  const refs=[...new Set(objects.map(refOf).filter(Boolean))]
  const found=new Map<string,any>()
  for(let i=0;i<refs.length;i+=32) {
    const ids=refs.slice(i,i+32).filter(k=>/^[0-9a-f]{40}$/.test(k))
    if(!ids.length)continue
    const res=await fetch(WC_SITE_URL+'/wp-json/wc/v3/laprinto-bundles?refs='+ids.join(','),{
      headers:{Authorization:'Basic '+btoa(WC_KEY+':'+WC_SECRET)},redirect:'error'})
    if(!res.ok)throw new Error('קריאת רכיבי הבאנדל נכשלה ('+res.status+')')
    const data=await res.json()
    if(data?.version!==1) throw new Error('גרסת הבאנדל אינה נתמכת')
    for(const k of ids)if(data.items?.[k])found.set(k,data.items[k])
  }
  return found
}
const catalogFields='id,name,sku,wc_product_id,wc_removed_at,cost,price,notes,created_by,manual_fields,bundle_parts,supplier_discount_percent,supplier_id'
async function pairCatalog(admin:any) {
  const list:any[]=[]
  for(let i=0;;i+=500) {
    const {data,error}=await admin.from('products').select(catalogFields).order('id').range(i,i+499)
    if(error) throw new Error(error.message)
    list.push(...data)
    if(data.length<500)return list
  }
}
async function linkParts(admin:any,catalog:any[],parts:any[],parentId:number) {
  const linked:any[]=[]
  for(const p of parts) {
    if(p.id && Number(p.id)===Number(parentId))throw new Error('קישור עצמי בבאנדל')
    const matches=catalog.filter(x=>p.id ? Number(x.wc_product_id)===p.id : skuKey(x.sku)===skuKey(p.sku))
    if(matches.length>1)throw new Error('מספר התאמות למק״ט '+p.sku)
    let item=matches[0]
    if(!item) {
      // Order-only runs can precede the first full catalogue sync.
      const {data,error}=await admin.from('products').insert({
        name:p.name,sku:p.sku,wc_product_id:p.id||null,
        status:p.id?'פעיל':'לא פעיל',created_by:'Laprinto Bundle',wc_type:p.id?null:'bundle_component'
      }).select(catalogFields).single()
      if(error)throw new Error(error.message)
      item=data
      catalog.push(item)
    }
    if(Number(item.wc_product_id)===Number(parentId) || item.bundle_parts?.parts)throw new Error('קישור באנדל בתוך באנדל')
    linked.push({...p,product_id:item.id})
  }
  if(linked[0].product_id===linked[1].product_id)throw new Error('שני הרכיבים משויכים לאותו מוצר')
  return linked
}
async function syncPairCatalog(admin:any,items:any[],errors:string[]) {
  const catalog=await pairCatalog(admin)
  let defs:Map<string,any>
  try{defs=await getPairs(items.map(({wc})=>wc))}catch(e){errors.push((e as Error).message);return}
  for(const {wc} of items){
    const ref=refOf(wc)
    const parent=catalog.find(p=>Number(p.wc_product_id)===Number(wc.id))
    if(!ref && !parent?.bundle_parts)continue
    try{
      if(!parent)throw new Error('מוצר הבאנדל חסר בקטלוג')
      const old=parent.bundle_parts
      if(!ref) {
        const patch:any={bundle_parts:null}
        if(old.summary && parent.notes===old.summary)patch.notes=''
        const {error}=await admin.from('products').update(patch).eq('id',parent.id)
        if(error)throw new Error(error.message)
        continue
      }
      const parts=await linkParts(admin,catalog,validateParts(defs.get(ref)),wc.id)
      const summary='רכיבי הבאנדל · מחיר המכירה הוא למארז כולו\n'+parts.map(p=>p.sku+' | '+p.name).join('\n')
      const patch:any={bundle_parts:{ref,parts,summary}}
      if((!old && !parent.notes) || (old?.summary && parent.notes===old.summary))patch.notes=summary
      const {error}=await admin.from('products').update(patch).eq('id',parent.id)
      if(error)throw new Error(error.message)
      parent.bundle_parts=patch.bundle_parts
    }catch(e){errors.push('באנדל '+wc.id+': '+(e as Error).message)}
  }
}
function splitPair(base:any,li:any,parts:any[]) {
  const line=Number(li.id),q=Number(li.quantity)
  if(!Number.isSafeInteger(line)||line<=0||!Number.isSafeInteger(q)||q<=0)throw new Error('מזהה שורה או כמות לא תקינים')
  // Allocate cents to the two CRM rows for SUM(price * quantity) only. Never assign component list prices.
  const total=cents(Number(li.total)+Number(li.total_tax||0))
  const full=Math.max(total,cents(Number(li.subtotal??li.total)+Number(li.subtotal_tax??li.total_tax??0)))
  if(!Number.isSafeInteger(total)||total<0||!Number.isSafeInteger(full))throw new Error('סכום שורת באנדל לא תקין')
  const first=Math.ceil(total/2),disc=Math.ceil((full-total)/2)
  return parts.map((p:any,i:number)=>{
    const amount=i?total-first:first
    return {...base,wc_line_item_id:i?-line:line,product_id:p.product_id,sku:p.sku,
      product_name:p.name+' · באנדל '+base.product_name,
      price:amount/(100*q),discount_amount:(i?full-total-disc:disc)/100,
      // orders_set_cost_at_sale resolves the CRM cost by product_id. Never overwrite a previous snapshot.
      bundle_part:{ref:refOf(li),line_id:line,parent_wc_id:li.product_id,parent_name:base.product_name,
        position:i+1,bundle_total:total/100,allocation:"equal",line_total:amount/100},
      ...(i?{personalization:'',engraving:'',has_engraving:false}:{})}
  })
}

async function syncProducts(admin: ReturnType<typeof createClient>): Promise<Stats> {
  const wcProducts = await fetchAllWcProducts()
  const catMap = await fetchAllWcCategories()

  const { data: existing, error: existingErr } = await admin.from('products').select('id, name, wc_product_id, wc_removed_at, created_by, sku, bundle_parts, cost, supplier_id, supplier_url, supplier_discount_percent, extra_expenses, manual_fields')
  if (existingErr) throw new Error(existingErr.message)

  const byWcId = new Map<number, any>()
  const unlinkedByName = new Map<string, any>()
  for (const p of existing || []) {
    if (p.wc_product_id) byWcId.set(Number(p.wc_product_id), p)
    else if(p.created_by!=="Laprinto Bundle") unlinkedByName.set(p.name.trim().toLowerCase(), p)
  }

  const now = new Date().toISOString()
  const toInsert: any[] = []
  const toUpdate: { id: string; data: any }[] = []

  // מוצר משתנה עם וריאציות → כל וריאציה הופכת למוצר נפרד (עם המק"ט שלה), והמוצר הראשי לא נכנס.
  const variableProducts = wcProducts.filter(p => p.type === 'variable' && (p.variations || []).length > 0)
  const variationsByParent = new Map<number, any[]>()
  const errors: string[] = []
  for (let i = 0; i < variableProducts.length; i += 5) {
    const chunk = variableProducts.slice(i, i + 5)
    const results = await Promise.allSettled(chunk.map(p => fetchVariations(p.id)))
    results.forEach((res, idx) => {
      if (res.status === 'fulfilled') variationsByParent.set(chunk[idx].id, res.value)
      else errors.push(String(res.reason?.message || res.reason))
    })
  }

  const items: any[] = []
  for (const wc of wcProducts) {
    const vars = variationsByParent.get(wc.id)
    if (!vars || vars.length === 0) { items.push({ wc, name: decode(String(wc.name || '')).trim(), parent: null }); continue }
    // שורת מוצר האב (אם קיימת מסנכרון ישן) מקבלת רק את התמונה הראשית — שאר השדות שלה לא נוגעים
    const parentRow = byWcId.get(wc.id)
    const parentImg = mainImage(wc, null)
    if (parentRow && parentImg) toUpdate.push({ id: parentRow.id, data: { image_url: parentImg } })
    const parentName = decode(String(wc.name || '')).trim()
    for (const v of vars) {
      const opts = (v.attributes || []).map((a: any) => decode(String(a.option || ''))).filter(Boolean)
      items.push({
        wc: { ...v, categories: wc.categories, permalink: v.permalink || wc.permalink, status: wc.status === 'publish' ? (v.status || 'publish') : wc.status },
        name: opts.length ? `${parentName} – ${opts.join(', ')}` : `${parentName} (${v.sku || v.id})`,
        parent: wc,
      })
    }
  }

  const seenWcIds = new Set<number>(wcProducts.map((p: any) => Number(p.id)))
  for (const { wc, name, parent } of items) {
    if (!name) continue
    const siteData = {
      wc_parent_id: parent ? parent.id : null,
      wc_product_id: wc.id,
      name,
      sku: wc.sku || '',
      product_url: wc.permalink || '',
      image_url: mainImage(wc, parent),
      ...resolveCategory(wc.categories, catMap),
      price: num(wc.price) ?? 0, // המחיר הנוכחי באתר (מבצע אם פעיל), כולל מע"מ
      regular_price: num(wc.regular_price),
      sale_price: num(wc.sale_price),
      synced_at: now,
      status: wc.status === 'publish' ? 'פעיל' : 'לא פעיל', // פעיל = מפורסם באתר
      // פרטים למחקר מתחרים (תיאור, מידות, מאפיינים, תמונות, מלאי באתר)
      description: plainText(wc.description || parent?.description).slice(0, 6000),
      short_description: plainText(wc.short_description || parent?.short_description).slice(0, 2000),
      images: [imageSrc(wc.image), ...((wc.images || parent?.images || []).map(imageSrc))].filter((v, i, a) => v && a.indexOf(v) === i),
      attributes: (wc.attributes || []).map((a: any) => ({ name: decode(String(a.name || '')), value: a.option != null ? decode(String(a.option)) : (a.options || []).map((o: any) => decode(String(o))) })),
      dimensions: hasDims(wc.dimensions) ? wc.dimensions : (hasDims(parent?.dimensions) ? parent.dimensions : null),
      weight: String(wc.weight || parent?.weight || ''),
      engraving_enabled: engravingEnabled(parent || wc),
      stock_status: wc.stock_status || null,
      stock_quantity: num(wc.stock_quantity),
      wc_type: parent ? 'variation' : String(wc.type || ''),
      wc_categories: (wc.categories || []).map((c: any) => decode(String(c.name || ''))).filter(Boolean),
      wc_modified_at: wc.date_modified_gmt ? `${wc.date_modified_gmt}Z` : null,
      wc_removed_at: null,
    }
    seenWcIds.add(Number(wc.id))
    const match = byWcId.get(wc.id) || unlinkedByName.get(name.toLowerCase())
    if (match) {
      // שדות שנערכו ידנית ב-CRM (manual_fields) לא נדרסים
      const data: Record<string, unknown> = { ...siteData }
      for (const f of match.manual_fields || []) delete data[f]
      toUpdate.push({ id: match.id, data })
    }
    else {
      // וריאציה חדשה יורשת עלות/ספק מהמוצר הראשי אם כבר הוזנו שם
      const pr = parent ? byWcId.get(parent.id) : null
      // Keep all new rows uniform. Missing keys in a mixed bulk insert can become NULL.
      const source = pr && Number(pr.cost) > 0 ? pr : null
      toInsert.push({
        ...siteData,
        cost: source?.cost ?? 0,
        supplier_id: source?.supplier_id ?? null,
        supplier_url: source?.supplier_url ?? '',
        supplier_discount_percent: source?.supplier_discount_percent ?? 0,
        extra_expenses: source?.extra_expenses ?? 0,
        created_by: 'WooCommerce Sync',
      })
    }
  }

  let inserted = 0
  let updated = 0

  // Split rejected data batches only. Never replay an ambiguous network failure.
  const insertProducts = async (batch: any[]): Promise<void> => {
    if (!batch.length) return
    const { error } = await admin.from('products').insert(batch, { defaultToNull: false })
    if (!error) { inserted += batch.length; return }
    if (batch.length > 1 && /^(22|23)/.test(error.code || '')) {
      const mid = Math.floor(batch.length / 2)
      await insertProducts(batch.slice(0, mid))
      await insertProducts(batch.slice(mid))
      return
    }
    const key = batch.length === 1 ? (batch[0].sku || batch[0].wc_product_id) : batch.length+' מוצרים'
    errors.push('הוספה ('+key+'): '+error.message)
  }
  await insertProducts(toInsert)

  for (let i = 0; i < toUpdate.length; i += 20) {
    const chunk = toUpdate.slice(i, i + 20)
    const results = await Promise.all(chunk.map(u => admin.from('products').update(u.data).eq('id', u.id)))
    results.forEach((r, idx) => {
      if (r.error) errors.push(`${chunk[idx].data.name || chunk[idx].id}: ${r.error.message}`)
      else if (chunk[idx].data.wc_product_id != null) updated++ // exclude image-only parent refreshes
    })
  }

  // מוצר שכבר לא קיים בחנות: מסומן כהוסר בלבד. לא נמחק, וכל ההיסטוריה וההתאמות שלו נשמרות
  if (wcProducts.length > 0) {
    const gone = (existing || []).filter((p: any) => p.wc_product_id && !seenWcIds.has(Number(p.wc_product_id)) && !p.wc_removed_at).map((p: any) => p.id)
    for (let i = 0; i < gone.length; i += 100) {
      const { error } = await admin.from('products').update({ wc_removed_at: now }).in('id', gone.slice(i, i + 100))
      if (error) errors.push(`סימון מוצרים שהוסרו: ${error.message}`)
    }
  }

  if(items.some(({wc})=>refOf(wc)) || existing?.some((p:any)=>p.bundle_parts))await syncPairCatalog(admin,items,errors)
  return { total: items.length, inserted, updated, errors }
}

async function fetchAllWcOrders(status = 'any') {
  const auth = 'Basic ' + btoa(`${WC_KEY}:${WC_SECRET}`)
  const all: any[] = []
  for (let page = 1; page <= 50; page++) {
    const url = `${WC_SITE_URL}/wp-json/wc/v3/orders?per_page=100&page=${page}&status=${status}&orderby=date&order=desc`
    const res = await fetch(url, { headers: { Authorization: auth } })
    if (!res.ok) throw new Error(`WooCommerce (הזמנות) החזיר ${res.status}: ${(await res.text()).slice(0, 200)}`)
    all.push(...(await res.json()))
    if (page >= Number(res.headers.get('x-wp-totalpages') || 1)) break
  }
  return all
}

// כל שורת פריט בהזמנת אתר הופכת לשורה בטבלת orders (מזהה ייחודי: wc_line_item_id).
// ההזמנה נשמרת עם הסטטוס שלה באתר, כדי שביטולים/החזרים יתעדכנו בסנכרון הבא.
// הערות ו"מי קיבל" שמולאו ידנית ב-CRM לא נדרסים. נשמרים גם פרטי המזמין, כתובת המשלוח,
// אמצעי התשלום, הערת הלקוח וההתאמה האישית (מטא של שורת הפריט).
const stripTags = (v: string) => decode(v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())

// חריטה אישית ושאר שדות שהלקוח מילא נשמרים כ-meta של שורת הפריט (מפתחות שמתחילים ב-_ הם פנימיים).
// שדה ששמו מכיל "חריטה" / "התאמה אישית" (השם הישן) נחשב חריטה אישית ונשמר בנפרד; שאר השדות ב-personalization.
const isEngravingKey = (k: string) => /חריטה|התאמה אישית|engrav|personali[sz]/i.test(k)
const isNoValue = (v: string) => v.trim() === '' || /^(ללא|לא|אין|no|none)(\s|$)/i.test(v.trim()) || /^[-–—]$/.test(v.trim())

function lineItemMeta(li: any): { engraving: string; other: string } {
  const eng: string[] = []
  const other: string[] = []
  for (const m of (li.meta_data || [])) {
    if (String(m.key).startsWith('_')) continue
    const key = stripTags(String(m.display_key ?? m.key))
    const raw = m.display_value ?? m.value
    const val = stripTags(typeof raw === 'string' ? raw : JSON.stringify(raw))
    if (isEngravingKey(key)) { if (!isNoValue(val)) eng.push(val) }
    else other.push(`${key}: ${val}`)
  }
  return { engraving: eng.join('\n'), other: other.join('\n') }
}

function addressText(a: any): string {
  return [a?.address_1, a?.address_2, a?.city, a?.postcode].filter(Boolean).join(', ')
}

async function syncOrders(admin: ReturnType<typeof createClient>): Promise<Stats> {
  // status=any של WooCommerce לא כולל הזמנות שבפח, ולכן הזמנה שנשלחה לפח אחרי שנקלטה נשארה "בטיפול" ב-CRM.
  // מביאים את הפח בנפרד, והסטטוס 'trash' מעדכן את השורות ומסתיר אותן (כמו כל סטטוס שאינו בטיפול/הושלם).
  const wcOrders = [...(await fetchAllWcOrders()), ...(await fetchAllWcOrders('trash'))]

  const { data: products, error: pErr } = await admin.from('products').select('id, wc_product_id').not('wc_product_id', 'is', null)
  if (pErr) throw new Error(pErr.message)
  const productByWcId = new Map<number, string>()
  for (const p of products || []) productByWcId.set(Number(p.wc_product_id), p.id)

  // ב-CRM מוצגות רק הזמנות בטיפול / שהושלמו. אחרות (ממתינה לתשלום, מבוטלת...) לא נשמרות;
  // הזמנה קיימת שהשתנה סטטוס שלה רק מעדכנת את הסטטוס (ומוסתרת מהתצוגה), כדי שלא תישאר "בטיפול" בטעות
  const KEEP = ['processing', 'completed']
  const droppedByStatus = new Map<string, number[]>()
  for (const o of wcOrders) {
    if (KEEP.includes(o.status)) continue
    droppedByStatus.set(o.status, [...(droppedByStatus.get(o.status) || []), o.id])
  }
  for (const [st, ids] of droppedByStatus) {
    for (let i = 0; i < ids.length; i += 100) {
      await admin.from('orders').update({ wc_status: st }).in('wc_order_id', ids.slice(i, i + 100))
    }
  }

  const { data: existingRows } = await admin.from('orders').select('wc_line_item_id').not('wc_line_item_id', 'is', null)
  const existingIds = new Set((existingRows || []).map((r: any) => Number(r.wc_line_item_id)))

  // פרטים ברמת ההזמנה — כתובת משלוח אם קיימת, אחרת כתובת החיוב
  const orderInfo = (o: any) => {
    const ship = o.shipping?.address_1 ? o.shipping : o.billing
    const b = o.billing || {}
    return {
      customer_name: `${b.first_name || ''} ${b.last_name || ''}`.trim() || `${ship?.first_name || ''} ${ship?.last_name || ''}`.trim(),
      customer_phone: b.phone || ship?.phone || '',
      customer_email: b.email || '',
      shipping_address: [
        `${ship?.first_name || ''} ${ship?.last_name || ''}`.trim(),
        addressText(ship),
      ].filter(Boolean).join(' · '),
      shipping_city: String(ship?.city || '').trim(),
      shipping_method: (o.shipping_lines || []).map((l: any) => l.method_title).filter(Boolean).join(', '),
      payment_method: o.payment_method_title || o.payment_method || '',
      customer_note: o.customer_note || '',
      coupons: (o.coupon_lines || []).map((c: any) => c.code).join(', '),
      shipping_total: Math.round((Number(o.shipping_total || 0) + Number(o.shipping_tax || 0)) * 100) / 100,
      order_total: Number(o.total) || 0,
    }
  }

  // Real WC ids are positive. Reserve -id for the second component.
  // Fetch both halves before writing, preserving manual changes and historic costs.
  const pairErrors:string[]=[]
  const pairLines=wcOrders.filter((o:any)=>KEEP.includes(o.status)).flatMap((o:any)=>o.line_items||[]).filter(refOf)
  let defs=new Map<string,any>(), catalog:any[]=[]
  const pairedRows:any[]=[]
  const priorPairs=new Map<number,any>()
  const {data:prior,error:priorError}=await admin.from('orders').select('wc_order_id,wc_line_item_id,bundle_part').not('bundle_part','is',null)
  if(priorError)throw new Error(priorError.message)
  for(const prev of prior||[])priorPairs.set(Math.abs(Number(prev.wc_line_item_id)),prev.bundle_part)
  const activeOrders=new Map<number,Set<number>>()
  for(const o of wcOrders)if(KEEP.includes(o.status) && Array.isArray(o.line_items))activeOrders.set(Number(o.id),new Set(o.line_items.map((l:any)=>Number(l.id))))
  const gone=(prior||[]).filter((p:any)=>activeOrders.get(Number(p.wc_order_id))?.has(Math.abs(Number(p.wc_line_item_id)))===false)
  if(gone.length){
    const {error}=await admin.from('orders').update({wc_status:'cancelled'}).in('wc_line_item_id',gone.map((p:any)=>p.wc_line_item_id))
    if(error)pairErrors.push(error.message)
  }
  if(pairLines.length){
    try{[defs,catalog]=await Promise.all([getPairs(pairLines),pairCatalog(admin)])}
    catch(e){pairErrors.push((e as Error).message)}
  }
  const rows: any[] = []
  for (const o of wcOrders) {
    if (!KEEP.includes(o.status)) continue
    for (const li of o.line_items || []) {
      const qty = Number(li.quantity) || 1
      const base={
        wc_order_id: o.id,
        wc_line_item_id: li.id,
        order_number: String(o.number ?? o.id),
        order_date: o.date_created_gmt ? `${o.date_created_gmt}Z` : o.date_created,
        wc_status: o.status,
        product_name: decode(String(li.name || '')),
        sku: li.sku || '',
        ...orderInfo(o),
        ...(() => { const m = lineItemMeta(li); return { personalization: m.other, engraving: m.engraving, has_engraving: m.engraving !== '' } })(),
        product_id: (li.variation_id ? productByWcId.get(li.variation_id) : undefined) ?? productByWcId.get(li.product_id) ?? null,
        quantity: qty,
        // מחיר ליחידה כולל מע"מ, אחרי הנחות/קופונים (li.total הוא אחרי קופון; li.subtotal לפני)
        price: Math.round(((Number(li.total) + Number(li.total_tax || 0)) / qty) * 100) / 100,
        // הנחת הקופון בש"ח לכל השורה (כולל מע"מ)
        discount_amount: Math.max(0, Math.round(
          ((Number(li.subtotal || li.total) + Number(li.subtotal_tax || li.total_tax || 0))
            - (Number(li.total) + Number(li.total_tax || 0))) * 100) / 100),
        created_by: 'WooCommerce Sync',
      }
      const ref=refOf(li)
      const before=priorPairs.get(Number(li.id))
      if(before && ref!==before.ref){
        pairErrors.push('שינוי לא צפוי ברכיבי שורת הזמנה '+li.id)
        continue
      }
      if(!ref){rows.push(base);continue}
      try{
        const parts=await linkParts(admin,catalog,validateParts(defs.get(ref)),li.product_id)
        pairedRows.push(splitPair(base,li,parts))
      }catch(e){pairErrors.push('באנדל בהזמנה '+o.id+': '+(e as Error).message)}
    }
  }

  // הזמנה שסומנה ב-CRM "הגיע ללקוח" נשארת "הושלם" גם אם באתר היא עדיין בטיפול (לא מחזירים אותה אחורה)
  const { data: deliveredRows } = await admin.from('orders').select('wc_line_item_id').eq('handling_status', 'הגיע ללקוח').not('wc_line_item_id', 'is', null)
  const delivered = new Set((deliveredRows || []).map((r: any) => Number(r.wc_line_item_id)))
  for (const r of rows) if (delivered.has(Number(r.wc_line_item_id))) r.wc_status = 'completed'

  // שדות שנערכו ידנית ב-CRM (manual_fields) לא נדרסים: שורות עם עריכה ידנית מתעדכנות בנפרד, בלי אותם שדות
  const { data: lockedRows } = await admin.from('orders').select('wc_line_item_id, manual_fields')
    .not('wc_line_item_id', 'is', null).neq('manual_fields', '{}')
  const locked = new Map<number, string[]>((lockedRows || []).map((r: any) => [Number(r.wc_line_item_id), r.manual_fields]))
  const bulk = rows.filter(r => !locked.has(Number(r.wc_line_item_id)))
  const errors: string[] = []
  for (let i = 0; i < bulk.length; i += 200) {
    const { error } = await admin.from('orders').upsert(bulk.slice(i, i + 200), { onConflict: 'wc_line_item_id' })
    if (error) errors.push(error.message)
  }
  for (const r of rows) {
    const fields = locked.get(Number(r.wc_line_item_id))
    if (!fields) continue
    const patch: Record<string, unknown> = { ...r }
    for (const f of fields) delete patch[f]
    delete patch.wc_line_item_id
    const { error } = await admin.from('orders').update(patch).eq('wc_line_item_id', r.wc_line_item_id)
    if (error) errors.push(error.message)
  }

  for(const pair of pairedRows){
    try{
      const {data:previous,error:readError}=await admin.from('orders').select('*').in('wc_line_item_id',pair.map((r:any)=>r.wc_line_item_id))
      if(readError)throw new Error(readError.message)
      for(const row of pair){
        const old=(previous||[]).find((r:any)=>Number(r.wc_line_item_id)===row.wc_line_item_id)
        if(!old)continue
        if(Number(old.wc_order_id)!==Number(row.wc_order_id)||old.bundle_part?.ref!==row.bundle_part.ref)throw new Error('התנגשות במזהה שורת הזמנה')
        if(old.handling_status==='הגיע ללקוח')row.wc_status='completed'
        for(const key of old.manual_fields||[])if(Object.hasOwn(row,key))row[key]=old[key]
      }
      const {error}=await admin.from('orders').upsert(pair,{onConflict:'wc_line_item_id'})
      if(error)throw new Error(error.message)
      rows.push(...pair)
    }catch(e){errors.push('באנדל בהזמנה '+pair[0].wc_order_id+': '+(e as Error).message)}
  }
  errors.push(...pairErrors)
  const inserted = rows.filter(r => !existingIds.has(r.wc_line_item_id)).length
  return { total: rows.length, inserted, updated: rows.length - inserted, errors }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const cron = await isCron(req)
  if (!cron && !(await authorized(req))) return json({ error: 'לא מורשה' }, 401)

  if (!WC_SITE_URL || !WC_KEY || !WC_SECRET) {
    return json({ error: 'חסרים WC_SITE_URL / WC_CONSUMER_KEY / WC_CONSUMER_SECRET ב-secrets של הפרויקט' }, 500)
  }

  const body = await req.json().catch(() => ({}))
  const target = body?.target || 'products'
  if (!['products', 'orders', 'all'].includes(target)) return json({ error: 'target לא תקין' }, 400)

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY)

  // תיעוד הריצה ביומן המשימות + מניעת ריצה כפולה (אינדקס ייחודי על ריצה פעילה)
  await admin.from('job_runs').update({ status: 'failed', finished_at: new Date().toISOString(), errors: [{ error: 'נתקעה ולא הסתיימה' }] })
    .eq('job_type', 'wc_sync').eq('status', 'running').lt('started_at', new Date(Date.now() - 20 * 60 * 1000).toISOString())
  const { data: run, error: runErr } = await admin.from('job_runs')
    .insert({ job_type: 'wc_sync', trigger: cron ? 'cron' : 'manual', status: 'running', meta: { target } }).select('id').single()
  if (runErr) {
    if (runErr.code === '23505') return json({ error: 'סנכרון אחר כבר רץ כרגע. נסה שוב בעוד כמה דקות.' }, 409)
    return json({ error: runErr.message }, 500)
  }

  const work = async () => {
    const result: Record<string, Stats> = {}
    let fatal = ''
    try {
      // מוצרים קודם, כדי שהזמנות יקושרו למוצרים חדשים באותה ריצה
      if (target === 'products' || target === 'all') result.products = await syncProducts(admin)
      if (target === 'orders' || target === 'all') result.orders = await syncOrders(admin)
    } catch (e) {
      fatal = (e as Error).message
    }
    const all = Object.values(result)
    const errs = [...all.flatMap(r => r.errors), ...(fatal ? [fatal] : [])]
    const total = all.reduce((a, r) => a + r.total, 0)
    await admin.from('job_runs').update({
      status: fatal ? 'failed' : errs.length ? 'partial' : 'success',
      finished_at: new Date().toISOString(),
      records_total: total,
      success_count: Math.min(total, all.reduce((a, r) => a + r.inserted + r.updated, 0)),
      failure_count: errs.length,
      errors: errs.slice(0, 50).map(e => ({ error: String(e).slice(0, 300) })),
    }).eq('id', run.id)
    return { result, fatal }
  }

  // ריצה מתוזמנת: עונים מיד והעבודה ממשיכה ברקע (ה-cron לא מחכה לתשובה)
  if (cron) {
    const p = work().catch(e => console.error('wc_sync', e))
    // @ts-ignore EdgeRuntime קיים בסביבת Supabase
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(p)
    return json({ ok: true, background: true, run_id: run.id }, 202)
  }

  const { result, fatal } = await work()
  if (fatal) return json({ error: fatal }, 502)
  const ok = Object.values(result).every(r => r.errors.length === 0)
  return json({ ok, ...result })
})
