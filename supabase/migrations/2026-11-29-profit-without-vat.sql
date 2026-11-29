-- רווח ללא מע״מ בכל המערכת.
-- מוצרים: רווח = מחיר באתר ללא מע״מ − מחיר קנייה ללא מע״מ (אחרי הנחת ספק) − עמלת סליקה ללא מע״מ − הוצאות נלוות.
-- מרווח = רווח / מחיר ללא מע״מ. עמלת הסליקה: 0.75% מהמחיר (המע״מ על העמלה מקוזז).
-- עלות משלוח ממוצעת להזמנה שלא נבחרה לה חברת שליחויות: 38 ₪ לפני מע״מ (shipping_cost).
-- (cost_with_vat לא משתנה: נשאר לתצוגה ולשמירת מחיר הקנייה ביום המכירה)
alter table products alter column clearing_fee set expression as (
  round(price * 0.0075, 2)
);
alter table products alter column profit set expression as (
  round(price / 1.18 - cost * (1 - supplier_discount_percent / 100) - price * 0.0075 - extra_expenses, 2)
);
alter table products alter column margin_percent set expression as (
  case when price > 0 then round(
    (price / 1.18 - cost * (1 - supplier_discount_percent / 100) - price * 0.0075 - extra_expenses) / (price / 1.18) * 100,
  1) else 0 end
);
update app_settings set value = 38, updated_at = now(), updated_by = 'migration: ממוצע משלוח לפני מע״מ' where key = 'shipping_cost';
notify pgrst, 'reload schema';
-- חזרה: אותן עמודות עם הנוסחה הקודמת (כולל מע״מ), ראו 2026-11-05-supplier-link-discount.sql
