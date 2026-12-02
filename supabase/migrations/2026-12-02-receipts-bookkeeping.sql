-- הנה״ח: איך שולם לספק (+ אסמכתא), וסימון "נבדק מול כרטסת" (מתי ומי). תעודות קיימות נשארות בלי סימון. לא משנה נתונים קיימים.
alter table public.stock_receipts
  add column if not exists payment_method text,
  add column if not exists payment_ref text,
  add column if not exists ledger_checked_at timestamptz,
  add column if not exists ledger_checked_by text;
notify pgrst, 'reload schema';
-- חזרה: alter table public.stock_receipts drop column payment_method, drop column payment_ref, drop column ledger_checked_at, drop column ledger_checked_by;
