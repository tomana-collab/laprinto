-- נמכר לסיטונאות: תאריך מכירה (קובע באיזה חודש המכירה נספרת בדשבורד) ותאריך תשלום (ריק = עוד לא שולם).
-- מכירות קיימות מקבלות את יום הרישום כתאריך מכירה. לא משנה מלאי, מחירים או סוגים אחרים.
alter table public.stock_writeoffs add column if not exists sold_date date;
alter table public.stock_writeoffs add column if not exists paid_date date;
update public.stock_writeoffs set sold_date = (created_at at time zone 'Asia/Jerusalem')::date
  where kind = 'נמכר לסיטונאות' and sold_date is null;
grant update (sold_date, paid_date) on public.stock_writeoffs to authenticated;
notify pgrst, 'reload schema';
-- חזרה: alter table public.stock_writeoffs drop column sold_date, drop column paid_date;
