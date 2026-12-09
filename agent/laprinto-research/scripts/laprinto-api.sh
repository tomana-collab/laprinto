#!/usr/bin/env bash
# קריאה ל-API של מחקר המתחרים בפורטל Laprinto.
# שימוש: laprinto-api.sh '{"action":"progress"}'
#    או: echo '{"action":"list_stores"}' | laprinto-api.sh
# המפתח נקרא מ-LAPRINTO_RESEARCH_KEY, או מהקובץ ~/.config/laprinto/research-key.
# המפתח נשלח בכותרת מתוך קובץ זמני ולא בשורת הפקודה, כדי שלא יופיע ברשימת התהליכים.
set -euo pipefail

URL="${LAPRINTO_RESEARCH_URL:-https://oicyoddiruiryktaupem.supabase.co/functions/v1/competitor-research-api}"
KEY_FILE="${LAPRINTO_RESEARCH_KEY_FILE:-$HOME/.config/laprinto/research-key}"

KEY="${LAPRINTO_RESEARCH_KEY:-}"
if [ -z "$KEY" ] && [ -f "$KEY_FILE" ]; then
  KEY="$(tr -d ' \r\n' < "$KEY_FILE")"
fi
if [ -z "$KEY" ]; then
  echo '{"error":"חסר מפתח מחקר. יש לשמור אותו ב-~/.config/laprinto/research-key (ראו agent/README.md)"}'
  exit 2
fi

if [ $# -ge 1 ]; then BODY="$1"; else BODY="$(cat)"; fi
if [ -z "$BODY" ]; then
  echo '{"error":"חסר גוף בקשה, למשל {\"action\":\"progress\"}"}'
  exit 2
fi

HDR="$(mktemp)"
trap 'rm -f "$HDR"' EXIT
chmod 600 "$HDR"
printf 'x-research-key: %s\n' "$KEY" > "$HDR"

# 429 = הגבלת קצב (120 קריאות לדקה): ממתינים ומנסים שוב פעם אחת
for attempt in 1 2; do
  OUT="$(curl -sS --max-time 60 -w '\n%{http_code}' -X POST "$URL" \
    -H @"$HDR" -H 'content-type: application/json; charset=utf-8' \
    --data-binary "$BODY")"
  CODE="${OUT##*$'\n'}"
  RESP="${OUT%$'\n'*}"
  if [ "$CODE" = "429" ] && [ "$attempt" = "1" ]; then sleep 30; continue; fi
  break
done

echo "$RESP"
[ "$CODE" = "200" ] || { echo "HTTP $CODE" >&2; exit 1; }
