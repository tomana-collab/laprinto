-- מלאי לתצוגה במסך ההזמנות: כמה יחידות עומדות לרשות כל שורת הזמנה, בלי להוריד את ההזמנה עצמה.
-- כל עוד ההזמנה לא סופקה היא לא יורדת מהמספר שמוצג בה; רק הזמנות שנכנסו לפניה (ועוד לא סופקו) יורדות.
-- דוגמה: יחידה אחת במחסן ושתי הזמנות פתוחות: הראשונה רואה 1, השנייה רואה 0.
-- סופק = "יצא למשלוח" / "הגיע ללקוח" / הושלם. "נקלט ובטיפול" עדיין על המדף ולכן לא יורד.
-- לתצוגה בלבד: לא משנה את product_stock, את עמוד המלאי או את ההזמנות מהספק. קישור שורה למוצר זהה ל-product_stock.
create or replace view order_line_stock with (security_invoker = true) as
with ord0 as (
  select
    o.id,
    coalesce(o.merged_into_wc_order_id::text, o.wc_order_id::text, o.id::text) as okey, -- כמו orderKey במסך ההזמנות
    case
      when o.product_id is not null and coalesce(o.sku, '') <> ''
        and exists (select 1 from products px where px.id = o.product_id and px.sku = o.sku) then o.product_id
      else coalesce((
        select p2.id from products p2
        where coalesce(o.sku, '') <> '' and p2.sku = o.sku
        order by (exists (select 1 from products c where c.wc_parent_id = p2.wc_product_id)), (p2.wc_removed_at is not null), p2.id
        limit 1), o.product_id)
    end as pid,
    coalesce(o.quantity, 0) as quantity,
    coalesce(o.order_date, o.created_at) as order_date
  from orders o
  where (o.wc_status is null or o.wc_status = 'processing')
    and not o.not_supplied
    and coalesce(btrim(o.handling_status), '') not in ('יצא למשלוח', 'הגיע ללקוח')
), pending as (
  select o0.id, o0.okey, coalesce(m.into_product_id, o0.pid) as pid, o0.quantity, o0.order_date
  from ord0 o0
  left join product_merges m on m.from_product_id = o0.pid
), counted as ( -- רק הזמנות שנספרות ב-product_stock
  select x.* from pending x join products p on p.id = x.pid
  where x.order_date >= coalesce(p.stock_from, '-infinity'::timestamptz)
), per_order as (
  select pid, okey, sum(quantity) as needed, min(order_date) as odate from counted group by pid, okey
), queued as (
  select pid, okey, needed,
    sum(needed) over (partition by pid) as total,
    coalesce(sum(needed) over (partition by pid order by odate, okey rows between unbounded preceding and 1 preceding), 0) as ahead
  from per_order
)
select c.id as line_id, c.pid as product_id, q.needed, q.ahead, s.stock + q.total - q.ahead as available
from counted c
join queued q on q.pid = c.pid and q.okey = c.okey
join product_stock s on s.product_id = c.pid;

revoke all on order_line_stock from anon;
grant select on order_line_stock to authenticated;
notify pgrst, 'reload schema';
-- חזרה: drop view order_line_stock;
