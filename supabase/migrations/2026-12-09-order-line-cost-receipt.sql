-- שיוך שורת הזמנה לתעודת קליטה ספציפית: המחיר מהתעודה הזו הופך לעלות (cost_at_sale) של השורה.
-- חזרה: alter table orders drop column cost_receipt_id; (והפונקציה orders_set_cost_at_sale מהמיגרציה 2026-11-26)
alter table public.orders add column if not exists cost_receipt_id uuid references public.stock_receipts(id) on delete set null;

create or replace function public.orders_set_cost_at_sale() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if new.product_id is null then
    if tg_op = 'UPDATE' and old.product_id is not null then new.cost_at_sale := null; new.cost_receipt_id := null; end if;
    return new;
  end if;
  if new.cost_at_sale is null or (tg_op = 'UPDATE' and new.product_id is distinct from old.product_id) then
    select nullif(p.cost_with_vat, 0) into new.cost_at_sale from products p where p.id = new.product_id;
    if tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then new.cost_receipt_id := null; end if;
  end if;
  return new;
end $$;
