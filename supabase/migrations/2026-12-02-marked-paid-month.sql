-- "על חודש" גם לתעודה / הוצאה שסומנה "שולם" ישר, בלי תשלום רשום. ריק = חודש תאריך התשלום.
-- חזרה: alter table stock_receipts drop column paid_for_month; alter table expenses drop column paid_for_month;
alter table public.stock_receipts add column if not exists paid_for_month text check (paid_for_month is null or paid_for_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
alter table public.expenses add column if not exists paid_for_month text check (paid_for_month is null or paid_for_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
