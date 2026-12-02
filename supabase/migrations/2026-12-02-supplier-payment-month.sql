-- "על חודש": החודש שהתשלום שייך אליו בסיכומים החודשיים, שיכול להיות שונה מתאריך התשלום
-- (למשל משלמים ב-2.12 על נובמבר). ריק = חודש תאריך התשלום. חזרה: alter table supplier_payments drop column for_month;
alter table public.supplier_payments add column if not exists for_month text check (for_month is null or for_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

drop function if exists public.record_supplier_payment(uuid, numeric, date, text, text, text, text, jsonb);
create or replace function public.record_supplier_payment(p_supplier uuid, p_amount numeric, p_paid_at date, p_method text, p_ref text, p_paid_by text, p_notes text, p_alloc jsonb, p_for_month text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare new_id uuid;
begin
  if auth.uid() is null or not mfa_ok() or not session_is_fresh() then raise exception 'אין הרשאה'; end if;
  if not coalesce(p_amount > 0, false) then raise exception 'סכום התשלום לא תקין'; end if;
  insert into supplier_payments (supplier_id, amount, paid_at, method, ref, paid_by, notes, created_by, for_month)
  values (p_supplier, round(p_amount, 2), p_paid_at, nullif(p_method, ''), nullif(btrim(p_ref), ''), nullif(p_paid_by, ''), coalesce(btrim(p_notes), ''), coalesce(auth.jwt() ->> 'email', ''), nullif(p_for_month, ''))
  returning id into new_id;
  perform allocate_supplier_payment(new_id, p_alloc);
  return new_id;
end $$;
grant execute on function public.record_supplier_payment(uuid, numeric, date, text, text, text, text, jsonb, text) to authenticated;

-- שינוי החודש של תשלום קיים
create or replace function public.set_supplier_payment_month(p_payment uuid, p_month text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not mfa_ok() or not session_is_fresh() then raise exception 'אין הרשאה'; end if;
  update supplier_payments set for_month = nullif(p_month, '') where id = p_payment;
  if not found then raise exception 'התשלום לא נמצא'; end if;
end $$;
grant execute on function public.set_supplier_payment_month(uuid, text) to authenticated;

revoke all on function public.record_supplier_payment(uuid, numeric, date, text, text, text, text, jsonb, text), public.set_supplier_payment_month(uuid, text) from public, anon;
grant execute on function public.record_supplier_payment(uuid, numeric, date, text, text, text, text, jsonb, text), public.set_supplier_payment_month(uuid, text) to authenticated;
