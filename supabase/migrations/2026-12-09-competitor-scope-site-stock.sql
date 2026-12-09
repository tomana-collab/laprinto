-- היקף השוואת המחירים לפי המלאי באתר (WooCommerce) במקום מלאי המחסן ב-CRM.
-- מלאי המחסן ב-CRM עוד לא מלא (17 מוצרים מול 143 במלאי באתר), ולכן ההיקף הישן סינן כמעט את כל ההתאמות.
-- עכשיו התנאי זהה לתנאי הדילוג של סריקת המחירים (stock_status = outofstock), כך שכל מוצר בהיקף גם נסרק.
-- חל אוטומטית על המסך, על v_competitor_price_targets (סריקה) ועל ה-API של המחקר.
create or replace view v_cmp_scope with (security_invoker = true) as
select p.id
from products p
where p.status = 'פעיל' and p.wc_removed_at is null
  and coalesce(btrim(p.sku), '') <> ''
  and p.stock_status is distinct from 'outofstock'
  and not exists (
    select 1 from cmp_excluded_categories e
    where e.name = p.category or e.name = p.subcategory
       or (jsonb_typeof(p.wc_categories) = 'array' and p.wc_categories ? e.name));
grant select on v_cmp_scope to authenticated;

notify pgrst, 'reload schema';
-- חזרה: להריץ את הגדרת v_cmp_scope מתוך 2026-11-26-competitor-scope.sql
