-- מוצר שמחירו באתר מעל 555 ₪ מקבל משלוח חינם: עלות ההובלה הממוצעת (app_settings.shipping_cost, לפני מע״מ)
-- יורדת מהרווח ומהמרווח של המוצר. הסף זהה ל-FREE_SHIP_OVER ב-src/lib/pricing.js.
alter table products add column if not exists free_ship_cost numeric not null default 0;

create or replace function lp_free_ship_cost() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.free_ship_cost := case when new.price > 555
    then coalesce((select value from public.app_settings where key = 'shipping_cost'), 0) else 0 end;
  return new;
end $$;
drop trigger if exists lp_free_ship_cost on products;
create trigger lp_free_ship_cost before insert or update on products for each row execute function lp_free_ship_cost();

-- שינוי עלות ההובלה בהגדרות מעדכן את המוצרים היקרים
create or replace function lp_free_ship_refresh() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.products set free_ship_cost = new.value where price > 555;
  return new;
end $$;
drop trigger if exists lp_free_ship_refresh on app_settings;
create trigger lp_free_ship_refresh after update of value on app_settings for each row
  when (new.key = 'shipping_cost' and old.value is distinct from new.value) execute function lp_free_ship_refresh();

update products set free_ship_cost = 0 where price > 555; -- הטריגר ממלא את הערך

alter table products alter column profit set expression as (
  round(price / 1.18 - cost * (1 - supplier_discount_percent / 100) - price * 0.0075 - extra_expenses - free_ship_cost, 2)
);
alter table products alter column margin_percent set expression as (
  case when price > 0 then round(
    (price / 1.18 - cost * (1 - supplier_discount_percent / 100) - price * 0.0075 - extra_expenses - free_ship_cost) / (price / 1.18) * 100,
  1) else 0 end
);
notify pgrst, 'reload schema';
-- חזרה: להחזיר את שתי הנוסחאות מ-2026-11-29-profit-without-vat.sql, למחוק את הטריגרים ואת העמודה free_ship_cost
