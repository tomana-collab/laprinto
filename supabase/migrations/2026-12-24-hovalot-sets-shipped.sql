-- בחירת חברת המשלוחים "הובלות" בהזמנה מעדכנת את סטטוס הטיפול ל"יצא למשלוח".
-- רק ברגע שהחברה משתנה להובלות (אפשר לשנות את הסטטוס ידנית אחר כך), ובלי להחזיר לאחור הזמנה שכבר "הגיע ללקוח".
-- בהוספה: רק הזמנה ידנית חדשה בלי סטטוס. לא משנה נתונים קיימים.
create or replace function public.orders_hovalot_sets_shipped() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.shipping_company = 'הובלות' then
    if tg_op = 'UPDATE' then
      if new.shipping_company is distinct from old.shipping_company
         and coalesce(btrim(new.handling_status), '') <> 'הגיע ללקוח' then
        new.handling_status := 'יצא למשלוח';
      end if;
    elsif new.wc_order_id is null and coalesce(btrim(new.handling_status), '') = '' then
      new.handling_status := 'יצא למשלוח';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.orders_hovalot_sets_shipped() from public, anon, authenticated;
drop trigger if exists trg_orders_hovalot_shipped on public.orders;
create trigger trg_orders_hovalot_shipped before insert or update on public.orders
  for each row execute function public.orders_hovalot_sets_shipped();
-- חזרה: drop trigger trg_orders_hovalot_shipped on orders; drop function orders_hovalot_sets_shipped();
