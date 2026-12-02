-- קד״מ ישר מהמלאי, בלי הזמנה: סוג נוסף ב-stock_writeoffs (לצד פחת / נלקח בעלות / סיטונאות), ולכן יורד מהמלאי דרך product_stock.
-- sold_to = למי ניתן (לא חובה), unit_cost = עלות ליחידה ללא מע״מ ברגע הרישום. לא משנה נתונים קיימים.
alter table public.stock_writeoffs drop constraint if exists stock_writeoffs_kind_check;
alter table public.stock_writeoffs add constraint stock_writeoffs_kind_check
  check (kind in ('פחת', 'נלקח בעלות', 'נמכר לסיטונאות', 'קד״מ'));
notify pgrst, 'reload schema';
-- חזרה: למחוק רישומי קד״מ ולהחזיר את stock_writeoffs_kind_check לשלושת הסוגים הקודמים
