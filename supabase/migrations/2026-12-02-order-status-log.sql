-- לוג סטטוסים להזמנות: מתי השתנה סטטוס טיפול, מתי סומן מוכן / נחרט, מתי הוחלפה חברת משלוחים או תאריך מסירה.
-- נרשם בטריגר על orders, כך שזה עובד גם לשינוי מהאתר / מ-Make. הזמנה = wc_order_id (או הזמנה ממוזגת), הזמנה ידנית = id.
-- חזרה: drop trigger order_status_log_trg on orders; drop table order_status_log; alter table orders drop column delivery_date;
alter table public.orders add column if not exists delivery_date date; -- תאריך מסירה ידני (ב-CRM בלבד)

create table if not exists public.order_status_log (
  id uuid primary key default gen_random_uuid(),
  order_key text not null,
  kind text not null,          -- טיפול / מוכן / משלוח / מסירה
  text text not null,
  changed_by text not null default '',
  changed_at timestamptz not null default now()
);
create index if not exists order_status_log_key_idx on public.order_status_log(order_key, changed_at desc);
alter table public.order_status_log enable row level security;
revoke all on public.order_status_log from anon, authenticated;
grant select on public.order_status_log to authenticated;
drop policy if exists "authenticated read" on public.order_status_log;
create policy "authenticated read" on public.order_status_log for select to authenticated using (true);
drop policy if exists "mfa required" on public.order_status_log;
create policy "mfa required" on public.order_status_log as restrictive for all to authenticated using ((select mfa_ok())) with check ((select mfa_ok()));
drop policy if exists "session max 7 days" on public.order_status_log;
create policy "session max 7 days" on public.order_status_log as restrictive for all to authenticated using ((select session_is_fresh())) with check ((select session_is_fresh()));
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'order_status_log') then
    alter publication supabase_realtime add table public.order_status_log;
  end if;
end $$;

create or replace function public.order_status_log_fn() returns trigger language plpgsql security definer set search_path = public as $$
declare k text := coalesce(new.merged_into_wc_order_id, new.wc_order_id)::text; who text; i record;
begin
  k := coalesce(k, new.id::text);
  who := coalesce(nullif(auth.jwt() ->> 'email', ''), 'מערכת');
  for i in
    select * from (values
      ('טיפול', case when new.handling_status is distinct from old.handling_status then coalesce(nullif(new.handling_status, ''), 'סטטוס טיפול נוקה') end),
      ('מוכן',  case when new.ready_at is distinct from old.ready_at then
                   case when new.ready_at is not null then 'סומן מוכן: ' else 'בוטל סימון מוכן: ' end || coalesce(new.product_name, 'מוצר') end),
      ('משלוח', case when new.shipping_company is distinct from old.shipping_company then 'חברת משלוחים: ' || coalesce(nullif(new.shipping_company, ''), 'לא נבחרה') end),
      ('מסירה', case when new.delivery_date is distinct from old.delivery_date then 'תאריך מסירה: ' || coalesce(to_char(new.delivery_date, 'DD.MM.YYYY'), 'נוקה') end)
    ) as v(kind, text) where text is not null
  loop
    -- שינוי על כמה שורות של אותה הזמנה בבת אחת נרשם פעם אחת
    if not exists (select 1 from order_status_log where order_key = k and kind = i.kind and text = i.text and changed_at > now() - interval '15 seconds') then
      insert into order_status_log (order_key, kind, text, changed_by) values (k, i.kind, i.text, who);
    end if;
  end loop;
  return new;
end $$;
revoke all on function public.order_status_log_fn() from public, anon, authenticated;
drop trigger if exists order_status_log_trg on public.orders;
create trigger order_status_log_trg after update on public.orders for each row execute function public.order_status_log_fn();
