-- סימון "חריטה אישית" למוצר, מסונכרן מהאתר: meta של WooCommerce בשם _tomana_personalization_enabled = 'yes'
-- (התוסף personalization-addon באתר). בוריאציה נלקח הערך ממוצר האב, כמו שהאתר מציג את שדה החריטה.
alter table products add column if not exists engraving_enabled boolean not null default false;
notify pgrst, 'reload schema';
-- חזרה: alter table products drop column engraving_enabled;
