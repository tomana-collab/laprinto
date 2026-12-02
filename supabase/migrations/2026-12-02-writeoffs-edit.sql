-- עריכת רישום מהמלאי (פחת / קד״מ / נלקח בעלות / סיטונאות / החזרה לספק): אפשר לשנות סוג, כמות, תאריך, למי, מחיר, סיבה וספק.
-- המוצר עצמו לא משתנה (כדי להחליף מוצר מוחקים ורושמים מחדש). לא משנה נתונים קיימים.
grant update (kind, quantity, reason, unit_cost, created_at, taken_by, sold_to, unit_price, sold_date, supplier_id, credited_at, credit_doc) on public.stock_writeoffs to authenticated;
notify pgrst, 'reload schema';
-- חזרה: revoke update על העמודות האלה והשארת unit_price, sold_date, credited_at, credit_doc בלבד
