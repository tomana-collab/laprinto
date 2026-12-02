-- מחירי משלוח לפני מע״מ: פרדי 50, הובלות 40, ממוצע להזמנה בלי חברה 45
update app_settings set value = 50, updated_at = now(), updated_by = 'migration: מחירי משלוח' where key = 'ship_cost_freddy';
update app_settings set value = 40, updated_at = now(), updated_by = 'migration: מחירי משלוח' where key = 'ship_cost_hovalot';
update app_settings set value = 45, updated_at = now(), updated_by = 'migration: מחירי משלוח' where key = 'shipping_cost';
