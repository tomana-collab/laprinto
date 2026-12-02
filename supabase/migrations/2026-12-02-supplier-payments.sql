-- תשלומים לספקים. כל תשלום הוא שורה ב-supplier_payments, וה"שיוך" שלו לתעודות / הוצאות ב-supplier_payment_allocations.
-- תשלום יכול לכסות כמה תעודות, תעודה יכולה להיות משולמת בכמה תשלומים, ומה שלא שויך הוא יתרת זכות אצל הספק.
-- מצב התשלום שבתעודה (payment_status / paid_amount) ממשיך להתעדכן, דרך הפונקציות כאן. לא משנה נתונים קיימים.

create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete restrict,
  amount numeric not null check (amount > 0),          -- כולל מע״מ, כפי ששולם
  paid_at date not null,
  method text, ref text, paid_by text,
  notes text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists public.supplier_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.supplier_payments(id) on delete cascade,
  receipt_id uuid references public.stock_receipts(id) on delete cascade,
  expense_id uuid references public.expenses(id) on delete cascade,
  amount numeric not null check (amount > 0),
  check (num_nonnulls(receipt_id, expense_id) = 1)
);
create index if not exists supplier_payments_supplier_idx on public.supplier_payments(supplier_id);
create index if not exists supplier_payment_alloc_payment_idx on public.supplier_payment_allocations(payment_id);
create index if not exists supplier_payment_alloc_receipt_idx on public.supplier_payment_allocations(receipt_id);
create index if not exists supplier_payment_alloc_expense_idx on public.supplier_payment_allocations(expense_id);

-- הרשאות: כמו stock_receipts. כתיבה רק דרך הפונקציות (הן security definer ובודקות בעצמן את אותם תנאים)
do $$ declare t text; begin
  foreach t in array array['supplier_payments', 'supplier_payment_allocations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "authenticated read" on public.%I', t);
    execute format('create policy "authenticated read" on public.%I for select to authenticated using (true)', t);
    execute format('drop policy if exists "mfa required" on public.%I', t);
    execute format('create policy "mfa required" on public.%I as restrictive for all to authenticated using ((select mfa_ok())) with check ((select mfa_ok()))', t);
    execute format('drop policy if exists "session max 7 days" on public.%I', t);
    execute format('create policy "session max 7 days" on public.%I as restrictive for all to authenticated using ((select session_is_fresh())) with check ((select session_is_fresh()))', t);
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- סה״כ תעודה כולל מע״מ, כמו receiptGross ב-src/lib/receipts.js
create or replace function public.receipt_gross(p_id uuid) returns numeric language sql stable set search_path = public as $$
  select coalesce(round(sum(quantity * coalesce(unit_cost, 0) * (1 - coalesce(discount_percent, 0) / 100)) * 1.18, 2), 0)
  from stock_receipt_items where receipt_id = p_id
$$;

-- שיוך תשלום קיים לתעודות / הוצאות. p_alloc = [{"kind": "goods" | "expense", "id": uuid, "amount": number}]
create or replace function public.allocate_supplier_payment(p_payment uuid, p_alloc jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare pay supplier_payments; a record; r stock_receipts; e expenses; gross numeric; paid numeric; used numeric;
begin
  if auth.uid() is null or not mfa_ok() or not session_is_fresh() then raise exception 'אין הרשאה'; end if;
  select * into pay from supplier_payments where id = p_payment for update;
  if not found then raise exception 'התשלום לא נמצא'; end if;
  select coalesce(sum(amount), 0) into used from supplier_payment_allocations where payment_id = p_payment;
  perform set_config('app.supplier_payment', '1', true);
  for a in select * from jsonb_to_recordset(coalesce(p_alloc, '[]'::jsonb)) as x(kind text, id uuid, amount numeric) order by x.id loop
    if not coalesce(a.amount > 0, false) then raise exception 'סכום שיוך לא תקין'; end if;
    used := used + a.amount;
    if used > pay.amount + 0.005 then raise exception 'הסכום ששויך לתעודות גדול מהתשלום'; end if;
    if a.kind = 'goods' then
      select * into r from stock_receipts where id = a.id for update;
      if not found or r.supplier_id is distinct from pay.supplier_id then raise exception 'התעודה לא שייכת לספק הזה'; end if;
      gross := receipt_gross(r.id);
      paid := case r.payment_status when 'שולם' then coalesce(r.paid_amount, gross) when 'שולם חלקית' then coalesce(r.paid_amount, 0) else 0 end;
      if paid + a.amount > gross + 0.015 then raise exception 'לתעודה % נשאר לשלם רק %', r.doc_number, gross - paid; end if;
      insert into supplier_payment_allocations (payment_id, receipt_id, amount) values (p_payment, r.id, a.amount);
      update stock_receipts set paid_amount = paid + a.amount,
        payment_status = case when paid + a.amount >= gross - 0.015 then 'שולם' else 'שולם חלקית' end,
        paid_at = pay.paid_at, paid_by = pay.paid_by, payment_method = pay.method, payment_ref = pay.ref
      where id = r.id;
    elsif a.kind = 'expense' then
      if not is_admin() then raise exception 'אין הרשאה להוצאות כלליות'; end if;
      select * into e from expenses where id = a.id for update;
      if not found or e.supplier_id is distinct from pay.supplier_id then raise exception 'ההוצאה לא שייכת לספק הזה'; end if;
      if e.status = 'שולם' then raise exception 'ההוצאה "%" כבר שולמה', e.title; end if;
      if abs(e.amount - a.amount) > 0.005 then raise exception 'הוצאה כללית משולמת במלואה (%)', e.amount; end if;
      insert into supplier_payment_allocations (payment_id, expense_id, amount) values (p_payment, e.id, a.amount);
      update expenses set status = 'שולם', payment_method = coalesce(pay.method, payment_method),
        paid_by = coalesce((select t.id from team_members t where t.full_name || ' שילם' = pay.paid_by limit 1), paid_by)
      where id = e.id;
    else raise exception 'סוג לא מוכר'; end if;
  end loop;
  perform set_config('app.supplier_payment', '', true);
end $$;

-- רישום תשלום + השיוך שלו, בפעולה אחת
create or replace function public.record_supplier_payment(p_supplier uuid, p_amount numeric, p_paid_at date, p_method text, p_ref text, p_paid_by text, p_notes text, p_alloc jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null or not mfa_ok() or not session_is_fresh() then raise exception 'אין הרשאה'; end if;
  if not coalesce(p_amount > 0, false) then raise exception 'סכום התשלום לא תקין'; end if;
  insert into supplier_payments (supplier_id, amount, paid_at, method, ref, paid_by, notes, created_by)
  values (p_supplier, round(p_amount, 2), p_paid_at, nullif(p_method, ''), nullif(btrim(p_ref), ''), nullif(p_paid_by, ''), coalesce(btrim(p_notes), ''), coalesce(auth.jwt() ->> 'email', ''))
  returning id into new_id;
  perform allocate_supplier_payment(new_id, p_alloc);
  return new_id;
end $$;

-- ביטול תשלום: מה ששולם דרכו חוזר להיות פתוח
create or replace function public.delete_supplier_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a record; r stock_receipts; left_paid numeric;
begin
  if auth.uid() is null or not mfa_ok() or not session_is_fresh() then raise exception 'אין הרשאה'; end if;
  perform 1 from supplier_payments where id = p_payment for update;
  if not found then raise exception 'התשלום לא נמצא'; end if;
  if not is_admin() and exists (select 1 from supplier_payment_allocations where payment_id = p_payment and expense_id is not null) then raise exception 'אין הרשאה להוצאות כלליות'; end if;
  perform set_config('app.supplier_payment', '1', true);
  for a in select * from supplier_payment_allocations where payment_id = p_payment loop
    if a.receipt_id is not null then
      select * into r from stock_receipts where id = a.receipt_id for update;
      left_paid := coalesce(r.paid_amount, 0) - a.amount;
      if left_paid > 0.005 then
        update stock_receipts set paid_amount = left_paid, payment_status = 'שולם חלקית' where id = r.id;
      else
        update stock_receipts set paid_amount = null, payment_status = 'לא שולם', paid_at = null, paid_by = null, payment_method = null, payment_ref = null where id = r.id;
      end if;
    else
      update expenses set status = 'ממתין לתשלום' where id = a.expense_id;
    end if;
  end loop;
  delete from supplier_payments where id = p_payment;
  perform set_config('app.supplier_payment', '', true);
end $$;

-- תעודה / הוצאה שיש לה תשלום רשום: מצב התשלום והספק משתנים רק דרך התשלום, כדי שהיתרה תמיד תהיה נכונה
create or replace function public.guard_supplier_payment() returns trigger language plpgsql security definer set search_path = public as $$
declare o jsonb := to_jsonb(old); n jsonb := to_jsonb(new); c text; cols text[];
begin
  if coalesce(current_setting('app.supplier_payment', true), '') = '1' then return new; end if;
  cols := case tg_table_name when 'expenses' then array['status', 'supplier_id', 'amount'] else array['payment_status', 'paid_amount', 'supplier_id'] end;
  foreach c in array cols loop
    if o -> c is distinct from n -> c then
      if exists (select 1 from supplier_payment_allocations where case tg_table_name when 'expenses' then expense_id else receipt_id end = old.id) then
        raise exception 'יש תשלום רשום בדף הספקים. כדי לשנות, צריך קודם לבטל שם את התשלום';
      end if;
      return new;
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists trg_guard_supplier_payment on public.stock_receipts;
create trigger trg_guard_supplier_payment before update on public.stock_receipts for each row execute function public.guard_supplier_payment();
drop trigger if exists trg_guard_supplier_payment on public.expenses;
create trigger trg_guard_supplier_payment before update on public.expenses for each row execute function public.guard_supplier_payment();

revoke all on function public.receipt_gross(uuid), public.allocate_supplier_payment(uuid, jsonb), public.record_supplier_payment(uuid, numeric, date, text, text, text, text, jsonb),
  public.delete_supplier_payment(uuid), public.guard_supplier_payment() from public, anon;
grant execute on function public.allocate_supplier_payment(uuid, jsonb), public.record_supplier_payment(uuid, numeric, date, text, text, text, text, jsonb), public.delete_supplier_payment(uuid) to authenticated;
notify pgrst, 'reload schema';
-- חזרה: drop trigger trg_guard_supplier_payment on stock_receipts; drop trigger trg_guard_supplier_payment on expenses;
--   drop function guard_supplier_payment, delete_supplier_payment, record_supplier_payment, allocate_supplier_payment, receipt_gross; drop table supplier_payment_allocations, supplier_payments;
