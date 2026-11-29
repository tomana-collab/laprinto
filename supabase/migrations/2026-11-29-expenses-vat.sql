-- הוצאות כלליות: האם הסכום כולל מע״מ מוכר (חשבונית מס מעוסק מורשה). ברירת מחדל: כן.
-- הסכום (amount) נשאר כולל מע״מ; המע״מ (amount × 18/118) מקוזז מהמע״מ לתשלום בדשבורד, וההוצאה נספרת ברווח ללא מע״מ.
-- הוצאה בלי מע״מ (עוסק פטור, חו״ל, ארנונה וכו׳): כל הסכום הוא ההוצאה, ואין מע״מ לקיזוז. לא משנה נתונים קיימים.
alter table expenses add column if not exists includes_vat boolean not null default true;
notify pgrst, 'reload schema';
-- חזרה: alter table expenses drop column includes_vat;
