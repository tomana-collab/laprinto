-- "נמכר לסיטונאות": מכירה ישירה מהמלאי לסוחר. נרשם באותה טבלה כמו פחת / נלקח בעלות (kind), ולכן יורד מהמלאי
-- בכל המערכת דרך product_stock בלי לשנות את ה-view. sold_to = למי נמכר, unit_price = מחיר ליחידה ללא מע״מ,
-- unit_cost = עלות ליחידה ללא מע״מ ברגע המכירה. לא משנה נתונים קיימים.
alter table public.stock_writeoffs add column if not exists sold_to text;
alter table public.stock_writeoffs drop constraint if exists stock_writeoffs_kind_check;
alter table public.stock_writeoffs add constraint stock_writeoffs_kind_check
  check (kind in ('פחת', 'נלקח בעלות', 'נמכר לסיטונאות'));
alter table public.stock_writeoffs drop constraint if exists stock_writeoffs_wholesale_check;
alter table public.stock_writeoffs add constraint stock_writeoffs_wholesale_check
  check (kind <> 'נמכר לסיטונאות' or (coalesce(btrim(sold_to), '') <> '' and unit_price is not null and unit_price >= 0));
notify pgrst, 'reload schema';
-- חזרה: למחוק רישומי סיטונאות, להחזיר את stock_writeoffs_kind_check לשני הסוגים, ו-drop column sold_to
