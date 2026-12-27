-- הוצאות פרסום (מימון) יומיות מגוגל אדס וממטא, דרך הפורטל של טומנה. נכתב רק ע"י ad-spend-sync; קריאה לאדמין בלבד, כמו expenses.
create table if not exists ad_spend_daily (
  date date not null,
  platform text not null check (platform in ('google', 'meta')),
  spend numeric not null default 0 check (spend >= 0),   -- ₪, כפי שהפלטפורמה דיווחה
  updated_at timestamptz not null default now(),
  primary key (date, platform)
);
alter table ad_spend_daily enable row level security;
revoke all on ad_spend_daily from anon, authenticated;
grant select on ad_spend_daily to authenticated;
drop policy if exists "ad_spend admin read" on ad_spend_daily;
create policy "ad_spend admin read" on ad_spend_daily for select to authenticated using ((select is_admin()));
drop policy if exists "mfa required" on ad_spend_daily;
create policy "mfa required" on ad_spend_daily as restrictive for all to authenticated using ((select mfa_ok())) with check ((select mfa_ok()));
drop policy if exists "session max 7 days" on ad_spend_daily;
create policy "session max 7 days" on ad_spend_daily as restrictive for all to authenticated
  using ((select public.session_is_fresh())) with check ((select public.session_is_fresh()));

-- אחוז מע״מ שמתווסף לסכום של כל פלטפורמה בדשבורד (0 = הסכום כפי שדווח)
insert into app_settings (key, value) values ('ads_vat_google', 0), ('ads_vat_meta', 0) on conflict (key) do nothing;

create or replace function public.job_runs_set_next() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.next_run_at := case new.job_type
    when 'price_scan' then public.next_local_weekly_run(8, 0)
    when 'supplier_stock' then public.next_local_run(7)
    when 'wc_sync' then public.next_local_run(6)
    when 'ad_spend' then public.next_local_run(10)
    else public.next_local_run(9) end;
  return new;
end $$;

-- כל יום ב-10:00 שעון ישראל, אחרי הסנכרון של טומנה
select cron.schedule('laprinto-ad-spend', '0 7,8 * * *',
  $$select public.cron_start('ad_spend', 'ad-spend-sync', 10, '{}'::jsonb)$$);
notify pgrst, 'reload schema';
-- חזרה: select cron.unschedule('laprinto-ad-spend'); drop table ad_spend_daily; delete from app_settings where key like 'ads_vat_%';
