-- עריכת מחיר המכירה ברישום סיטונאות: הרשאת עדכון לעמודת המחיר בלבד (ה-RLS הקיים חל גם על עדכון). לא משנה נתונים קיימים.
grant update (unit_price) on public.stock_writeoffs to authenticated;
notify pgrst, 'reload schema';
-- חזרה: revoke update (unit_price) on public.stock_writeoffs from authenticated;
