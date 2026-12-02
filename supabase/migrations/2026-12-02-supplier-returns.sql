-- החזרות לספק: סחורה שהוחזרה ומגיע עליה זיכוי. סוג נוסף ב-stock_writeoffs, ולכן יורד מהמלאי דרך product_stock כמו שאר הסוגים.
-- supplier_id = הספק, unit_price = הזיכוי ליחידה ללא מע״מ, sold_date = יום ההחזרה (קובע את החודש), unit_cost = העלות ברגע הרישום.
-- credited_at / credit_doc = מתי התקבלה תעודת הזיכוי ומה המספר שלה (ריק = ממתין לזיכוי). לא משנה נתונים קיימים.
alter table public.stock_writeoffs add column if not exists supplier_id uuid references public.suppliers(id) on delete restrict;
alter table public.stock_writeoffs add column if not exists credited_at date;
alter table public.stock_writeoffs add column if not exists credit_doc text;
create index if not exists stock_writeoffs_supplier_idx on public.stock_writeoffs(supplier_id) where supplier_id is not null;
alter table public.stock_writeoffs drop constraint if exists stock_writeoffs_kind_check;
alter table public.stock_writeoffs add constraint stock_writeoffs_kind_check
  check (kind in ('פחת', 'נלקח בעלות', 'נמכר לסיטונאות', 'קד״מ', 'הוחזר לספק'));
alter table public.stock_writeoffs drop constraint if exists stock_writeoffs_return_check;
alter table public.stock_writeoffs add constraint stock_writeoffs_return_check
  check (kind <> 'הוחזר לספק' or (supplier_id is not null and sold_date is not null and unit_price is not null and unit_price > 0));
grant update (credited_at, credit_doc) on public.stock_writeoffs to authenticated;
notify pgrst, 'reload schema';
-- חזרה: למחוק רישומי 'הוחזר לספק', להחזיר את stock_writeoffs_kind_check לארבעת הסוגים, להוריד את stock_writeoffs_return_check
--   ואת העמודות supplier_id, credited_at, credit_doc
