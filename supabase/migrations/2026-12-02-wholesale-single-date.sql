-- נמכר לסיטונאות: כל מכירה שנרשמת כבר שולמה, לכן יש תאריך אחד (sold_date) ואין צורך בתאריך תשלום נפרד.
-- העמודה נוספה באותו יום והיא ריקה. אם יש בה ערך, נעצרים ולא מוחקים.
do $$ begin
  if exists (select 1 from public.stock_writeoffs where paid_date is not null) then raise exception 'paid_date לא ריק'; end if;
  alter table public.stock_writeoffs drop column paid_date;
end $$;
notify pgrst, 'reload schema';
-- חזרה: alter table public.stock_writeoffs add column paid_date date; grant update (paid_date) on public.stock_writeoffs to authenticated;
