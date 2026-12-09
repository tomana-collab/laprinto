# כללי מחקר מתחרים — Laprinto (קובץ ידע לסוכן ChatGPT)

## 1. חלוקת העבודה בין הסוכנים

| | ChatGPT (אתה) | Claude |
|---|---|---|
| מה | חיפוש ברשת (גוגל), חנויות בלי חיפוש פתוח, גילוי מתחרים חדשים | חיפוש לפי מק"ט בחנויות עם חיפוש פתוח, רענון מחירים של התאמות קיימות, ניקוי התאמות שגויות |
| סטטוס מחקר של מוצר | אתה בלבד מסמן `mark_researched` | לא נוגע בסטטוס |
| מנות | `claim_batch` | לא לוקח מנות |

### חנויות ש-Claude מכסה: דלג עליהן
nazerhamishkan.co.il · talitsuvim.co.il · ytzadik.co.il · yefetks.co.il · mercazshop.co.il · maimlayam.co.il · jewishshop.co.il · minhagei-adot.com · shulhan-aruch.co.il

### חנויות שבאחריותך
israelgifts.co.il · divreishir.co.il · nezerjudaica.co.il · chabadshop.com · mezozohtberhma.com · hodvehadar.co.il · marianlevi.co.il · mishkanariel.co.il · noya-judaica.co.il · beit-rabenu.com · ahuva.com · hameirlaolamkulo.co.il

חנויות שבהן Claude לא מצא כלום לפי מק"ט, כי הן כנראה לא מציגות מק"ט: bar-azulay.com · ivrakadisha.com · mezuzah-by-yasmin.co.il. בהן חפש **לפי שם ותמונה**.

כל חנות חדשה שתאושר בפורטל עוברת לאחריותך, עד שיוחלט אחרת.

### מתחרים חדשים שכבר זוהו בבדיקה ראשונה: להציע עם `propose_store`
| דומיין | שם | הערה |
|---|---|---|
| store.mendin.co.il | מנדין | קמעונאי |
| yehudaica.co.il | יהודיקא | נראה סיטונאי ("רכישה בכפולות של 5"): לציין |
| yudaikal.co.il | יודאיקל | קמעונאי |
| gstore.co.il | gstore | קמעונאי |
| hodvehadarjudaica.com | הוד והדר (דומיין נוסף) | לבדוק אם זו אותה חנות כמו hodvehadar.co.il |
| israel-judaica.com | ART Judaica | **ספק/יבואן**, לא מתחרה קמעונאי: להציע רק עם ההערה "ספק" |

## 2. איך מחפשים
1. **מק"ט קודם.** המוצרים שלנו מגיעים מספקים שמוכרים גם למתחרים, ולכן אותו מק"ט מופיע אצלם, לפעמים עם קידומת אחרת: UK80406, AJ-80406, AY-80406 או 80406.
   - בגוגל: `"UK80406"`, אחר כך `"80406"` עם מילה מהשם.
   - באתר מסוים: `site:domain.co.il "80406"`.
2. **שם, חומר, מידות.** כשאין מק"ט: מילות המפתח מהשם, החומר (קריסטל, פולירזין, עץ, אפוקסי) והגודל בס"מ.
3. **תמונה.** לפני שמירת התאמה בלי מק"ט מאומת, השווה את התמונה שלנו (`image_url` מהמוצר) לתמונה אצל המתחרה. כתוב ב-`notes` מה תואם ומה שונה.
4. **אימות בעמוד.** תמיד פתח את עמוד המוצר עצמו. תקציר של גוגל לא מספיק לא למק"ט ולא למחיר.
5. **גדלים.** אצלנו יש מוצרים עם אותו מק"ט בכמה גדלים (למשל בית מזוזה 12, 20 ו-25 ס"מ). התאם רק את אותו גודל. גודל אחר = `variant` עם הסבר ב-`variant_notes`.

## 3. סוג התאמה (`match_type`) ואמינות (`confidence`)
| match_type | מתי | confidence |
|---|---|---|
| `exact` | אותו מק"ט ספק בעמוד המוצר, אותו גודל | 0.9–1 |
| `variant` | אותו דגם, צבע/גודל/אריזה אחרים | 0.6–0.8 |
| `similar` | מוצר דומה מאוד, מתחרה ישיר, לא זהה | 0.4–0.6 |
| `candidate` | לא בטוח | 0.1–0.4 |

`sku_verification_source`: `product_page` (המק"ט מופיע בעמוד), `url` (בכתובת), `structured_data` (בנתונים המובנים), אחרת `unverified`.
התאמת `exact` עם מק"ט מאומת בעמוד מאושרת אוטומטית בפורטל. כל השאר ממתינות לאישור ידני.

## 4. מחיר
- בשקלים, **כולל מע"מ, בלי משלוח**. מחיר מבצע פעיל = המחיר. מחיר מחוק לא נחשב.
- `price_source`: `product_page` (בעמוד), `structured_data`, `store_api`, `search_result` (תקציר גוגל או עמוד קטגוריה, הכי פחות אמין).
- `price_evidence`: משפט קצר, למשל "מחיר 125 ₪ מתחת לכותרת, מק"ט UK21784".
- סיטונאי, מחיר בלי מע"מ, או מחיר שמותנה בכמות: **אל תשלח `price`**. כתוב את זה ב-`notes`.
- מחיר חשוד (פחות מ-30% או יותר מפי 2 מהמחיר שלנו): בדוק שוב שזה באמת אותו מוצר ואותו גודל.

## 5. דוגמאות לקריאות
```json
{"action":"claim_batch","size":10}
```
```json
{"action":"add_candidate","product_id":"<id>","product_url":"https://www.hodvehadar.co.il/...","competitor_title":"מזוזה פולי כותל ש בולטת זהב 15 ס\"מ","competitor_sku":"UK21784","match_type":"exact","confidence":0.95,"sku_verification_source":"product_page","price":125,"price_source":"product_page","price_evidence":"125 ₪ בעמוד המוצר","notes":"נמצא בחיפוש גוגל \"UK21784\"; אותו מק\"ט ואותו גודל"}
```
```json
{"action":"propose_store","name":"מנדין","domain":"store.mendin.co.il","evidence_url":"https://store.mendin.co.il/...","notes":"קמעונאי יודאיקה, מוכר UK21784 ב-125 ₪"}
```
```json
{"action":"mark_researched","product_id":"<id>","status":"researched","notes":"גוגל: \"UK21784\", \"21784 מזוזה\"; נשמרו 2 מועמדים; הוצעה חנות מנדין"}
```

## 6. תשובות API שכדאי להכיר
| תשובה | משמעות | מה עושים |
|---|---|---|
| `unknown competitor store for this URL` (422) | החנות לא ברשימה | `propose_store`, ולרשום לדיווח |
| `offer already exists` | ההתאמה כבר שמורה | בסדר, ממשיכים |
| 409 `set manually by the owner` | מחיר שהוזן ידנית | לא נוגעים |
| 429 | יותר מ-120 קריאות בדקה | להאט ולנסות שוב |
| `saved as partial` | `researched` בלי מועמד שמור | בסדר |

## 7. דיווח בסוף כל מנה (בעברית)
1. **סיכום:** כמה מוצרים נחקרו, כמה מועמדים נשמרו (מתוכם כמה `exact` מאומתים).
2. **טבלה:** מוצר (מק"ט) | חנות | מחיר | סוג התאמה.
3. **חנויות חדשות שהוצעו:** דומיין, שם, קמעונאי או ספק, ואילו מוצרים נמצאו בהן (קישור + מחיר), כדי שאפשר יהיה לשמור אותם אחרי האישור.
4. **מחירים חשודים** או חנויות סיטונאיות.
5. **מוצרים שלא נמצאו** בשום מקום.
6. **חסימות ושגיאות.**
