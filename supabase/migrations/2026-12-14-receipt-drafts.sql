-- טיוטות של תעודות סחורה: תעודה שעוד לא נקלטה (למשל יש בה מק"ט שעוד לא קיים באתר).
-- טבלה נפרדת בכוונה: טיוטה לא נכנסת למלאי, לסכומים, לחובות לספקים או לדוחות. לא משנה נתונים קיימים.
create table if not exists receipt_drafts (
  id uuid primary key default gen_random_uuid(),
  data jsonb not null default '{}'::jsonb, -- שדות החלון כמו שהוקלדו, כולל שורות בלי מוצר מזוהה
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by text not null default ''
);
alter table receipt_drafts enable row level security;
revoke all on receipt_drafts from anon, authenticated;
grant select, insert, update, delete on receipt_drafts to authenticated;
drop policy if exists "receipt_drafts CRM members" on receipt_drafts;
create policy "receipt_drafts CRM members" on receipt_drafts for all to authenticated
  using (exists (select 1 from team_members tm where lower(tm.email) = lower((select auth.jwt() ->> 'email'))))
  with check (exists (select 1 from team_members tm where lower(tm.email) = lower((select auth.jwt() ->> 'email'))));
drop policy if exists "mfa required" on receipt_drafts;
create policy "mfa required" on receipt_drafts as restrictive for all to authenticated using ((select mfa_ok()));
drop policy if exists "session max 7 days" on receipt_drafts;
create policy "session max 7 days" on receipt_drafts as restrictive for all to authenticated
  using ((select public.session_is_fresh())) with check ((select public.session_is_fresh()));

notify pgrst, 'reload schema';
-- חזרה: drop table receipt_drafts;
