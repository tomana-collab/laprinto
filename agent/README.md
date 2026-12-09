# סוכן מחקר מתחרים — Laprinto

פלאגין ל-Claude Code שמחליף את סוכן ה-ChatGPT הישן. הסוכן לוקח מהפורטל מוצרים שממתינים למחקר, מחפש אותם אצל החנויות המתחרות, ושומר התאמות ומחירים דרך ה-API של הפורטל (`competitor-research-api`). הוא לא רואה הזמנות, לקוחות, עלויות או רווחיות.

## מה יש בפלאגין

| סקיל | פקודה | מה עושה |
|---|---|---|
| research-batch | `/laprinto-research:research-batch` | לוקח מנה של 10–20 מוצרים, חוקר, שומר ומסמן כנחקר |
| research-product | `/laprinto-research:research-product UK80406` | מוצר אחד: התאמות קיימות, התאמות חסרות, רענון מחירים |
| research-status | `/laprinto-research:research-status` | כמה ממתינים, לפי קטגוריה, ואילו מתחרים יש (קריאה בלבד) |

הכללים המשותפים (איך מחפשים, סוגי התאמה, מחירים, מה אסור) נמצאים ב-[references/research-rules.md](laprinto-research/references/research-rules.md). שינוי בכללים = עריכה של הקובץ הזה בלבד.

## הקמה (פעם אחת)

### 1. ביטול המפתח הישן ויצירת מפתח חדש
ב-Supabase → פרויקט laprinto-crm → SQL Editor:

```sql
update research_api_keys set revoked_at = now() where name = 'ChatGPT Pro' and revoked_at is null;
select create_research_api_key('Claude');
```

המפתח החדש (מתחיל ב-`lpr_`) מוצג **פעם אחת בלבד**. העתק אותו.

### 2. שמירת המפתח במחשב
עם המפתח בלוח ההעתקה, בטרמינל:

```bash
mkdir -p ~/.config/laprinto && pbpaste > ~/.config/laprinto/research-key && chmod 600 ~/.config/laprinto/research-key
```

המפתח לא נשמר בריפו ולא נשלח לשום מקום חוץ מה-API של הפורטל.

### 3. התקנת הפלאגין

```bash
claude plugin marketplace add /Users/roipahima/Projects/laprinto-crm/agent
```

```bash
claude plugin install laprinto-research@laprinto
```

אחרי ההתקנה פותחים סשן חדש (הפלאגין נטען בתחילת סשן).

### 4. בדיקה
בסשן חדש: `/laprinto-research:research-status`. אם מופיעים מספרים וחנויות — הכול מחובר.

## שימוש

- **מנה אחת:** `/laprinto-research:research-batch`
- **קטגוריה מסוימת:** `/laprinto-research:research-batch קטגוריה יודאיקה`
- **כמה מנות ברצף:** `/laprinto-research:research-batch 3 מנות`
- **מוצר אחד:** `/laprinto-research:research-product UK80406`

מה קורה בפורטל אחרי מחקר:
- התאמה עם מק"ט זהה שאומת בעמוד → מאושרת אוטומטית ונכנסת לסריקת המחירים השבועית.
- כל התאמה אחרת → ממתינה לאישור בלשונית "אישור התאמות" במסך המתחרים.
- חנות חדשה שהסוכן הציע → ממתינה לאישור במסך המתחרים.

## הרצה קבועה (אופציונלי)
באפליקציית Claude (לשונית Code) → משימות מתוזמנות → משימה חדשה:
- תיקייה: `laprinto-crm`
- תזמון: פעם בשבוע, למשל יום חמישי בבוקר (לפני סריקת המחירים של יום ראשון)
- הוראה: `/laprinto-research:research-batch 3 מנות`

המשימה רצה על המחשב הזה, ולכן היא משתמשת במפתח מ-`~/.config/laprinto/research-key`. המחשב צריך להיות דלוק.

## עדכון הפלאגין
אחרי שינוי בקבצים של התיקייה הזו:

```bash
claude plugin marketplace update laprinto
```

```bash
claude plugin update laprinto-research@laprinto
```

ואז סשן חדש. כדאי להעלות את `version` ב-[plugin.json](laprinto-research/.claude-plugin/plugin.json) בכל שינוי.

## תקלות נפוצות
| הודעה | סיבה | פתרון |
|---|---|---|
| `חסר מפתח מחקר` | אין קובץ מפתח | שלב 2 |
| `Unauthorized` | מפתח שגוי או מבוטל | מפתח חדש, שלבים 1–2 |
| `Rate limit exceeded` | יותר מ-120 קריאות בדקה | הסקריפט ממתין ומנסה שוב לבד |
| `unknown competitor store for this URL` | החנות לא ברשימה | הסוכן מציע אותה (`propose_store`); מאשרים במסך המתחרים |
| התאמות לא מופיעות בהשוואה | ממתינות לאישור, או שהמוצר מחוץ להיקף | לשונית "אישור התאמות" / "⚙️ הגדרות השוואה" |
