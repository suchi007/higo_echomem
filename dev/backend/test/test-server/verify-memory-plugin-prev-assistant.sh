#!/usr/bin/env bash
set -euo pipefail

# Configurable parameters
BASE_URL="${BASE_URL:-http://www.higo.world:31020/v1}"
RESOLVE_ARG="${RESOLVE_ARG:---resolve www.higo.world:31020:127.0.0.1}"
STUB_URL="${STUB_URL:-http://127.0.0.1:31030}"
USERNAME="${USERNAME:-kkk4}"
PASSWORD="${PASSWORD:-kkk123}"
CONTEXT_PATH_ENCODED="%2F"
COOKIE_JAR="${COOKIE_JAR:-/tmp/higo_verify_prev_assistant.cookies}"

WORK_DIR="$(mktemp -d /tmp/higo-verify-prev-assistant.XXXXXX)"
cleanup() {
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT

json_get() {
  local file="$1"
  local expr="$2"
  node -e "const fs=require('fs'); const d=JSON.parse(fs.readFileSync(process.argv[1],'utf8')); const v=(${expr}); if (v===undefined||v===null) process.exit(2); if (typeof v==='object') console.log(JSON.stringify(v)); else console.log(String(v));" "$file"
}

post_json() {
  local url="$1"
  local data="$2"
  local out="$3"
  curl -sS $RESOLVE_ARG -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
    -H 'Content-Type: application/json' \
    -H "X-CSRF-Token: ${CSRF_TOKEN:-}" \
    --data "$data" \
    "$url" >"$out"
}

echo "[1/6] Login..."
curl -sS $RESOLVE_ARG -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -H 'Content-Type: application/json' \
  --data "{\"username\":\"$USERNAME\",\"password\":\"$PASSWORD\"}" \
  "$BASE_URL/auth/login" >"$WORK_DIR/login.json"

CSRF_TOKEN="$(awk '$6=="csrf_token"{print $7}' "$COOKIE_JAR" | tail -n1)"
if [[ -z "$CSRF_TOKEN" ]]; then
  echo "FAIL: csrf_token not found in cookie jar"
  exit 1
fi

echo "[2/6] Create session and enable memory engine..."
post_json "$BASE_URL/sessions" '{"title":"verify no previous assistant in transform"}' "$WORK_DIR/create.json"
SESSION_ID="$(json_get "$WORK_DIR/create.json" 'd.id')"

curl -sS -X POST "$STUB_URL/api/logs/clear" >"$WORK_DIR/clear.json"
post_json "$BASE_URL/sessions/$SESSION_ID/memory-engine/test" '{"endpoint":"http://127.0.0.1:31030/"}' "$WORK_DIR/test.json"

curl -sS -X PUT $RESOLVE_ARG -c "$COOKIE_JAR" -b "$COOKIE_JAR" \
  -H 'Content-Type: application/json' \
  -H "X-CSRF-Token: $CSRF_TOKEN" \
  --data '{"endpoint":"http://127.0.0.1:31030/","enabled":true}' \
  "$BASE_URL/sessions/$SESSION_ID/memory-engine" >"$WORK_DIR/enable.json"

ENABLED="$(json_get "$WORK_DIR/enable.json" 'd.enabled')"
if [[ "$ENABLED" != "true" ]]; then
  echo "FAIL: memory engine was not enabled"
  cat "$WORK_DIR/enable.json"
  exit 1
fi

poll_seq_completed() {
  local target_seq="$1"
  local poll_file="$2"
  local seq=""
  for _ in $(seq 1 800); do
    post_json "$BASE_URL/sessions/$SESSION_ID/context-paths/$CONTEXT_PATH_ENCODED/messages" '{"beforeSeq":"after_tail","limit":1}' "$poll_file"
    local status
    status="$(json_get "$poll_file" 'd.data?.messages?.[0]?.status')" || true
    if [[ "$status" == "completed" ]]; then
      seq="$(json_get "$poll_file" 'd.data.messages[0].seq')" || true
      if [[ -n "$seq" && "$seq" -ge "$target_seq" ]]; then
        echo "$seq"
        return 0
      fi
    fi
  done
  return 1
}

echo "[3/6] Send first user message..."
post_json "$BASE_URL/sessions/$SESSION_ID/context-paths/$CONTEXT_PATH_ENCODED/messages" '{"content":"第一轮：请只输出 AlphaReply","afterSeq":0}' "$WORK_DIR/send1.json"
SEQ1="$(poll_seq_completed 1 "$WORK_DIR/poll1.json")"

echo "[4/6] Send second user message..."
post_json "$BASE_URL/sessions/$SESSION_ID/context-paths/$CONTEXT_PATH_ENCODED/messages" "{\"content\":\"第二轮：请只输出 OK\",\"afterSeq\":$SEQ1}" "$WORK_DIR/send2.json"
SEQ2="$(poll_seq_completed 2 "$WORK_DIR/poll2.json")"

echo "[5/6] Fetch and inspect stub logs..."
curl -sS "$STUB_URL/api/logs" >"$WORK_DIR/stub-logs.json"

CHECK_RESULT="$(node - "$WORK_DIR/stub-logs.json" "$SESSION_ID" <<'NODE'
const fs = require('fs');
const file = process.argv[2];
const sid = process.argv[3];
const payload = JSON.parse(fs.readFileSync(file, 'utf8'));
const logs = Array.isArray(payload.logs) ? payload.logs : [];
const transforms = logs.filter((l) => l?.mode === 'transform' && (l?.request?.session?.sessionId || l?.request?.sessionId) === sid);
const seq2 = transforms.find((l) => Number(l?.request?.round?.seq ?? l?.request?.anchor?.seq) === 2);
if (!seq2) {
  console.log(JSON.stringify({ ok: false, reason: 'seq2 transform not found' }));
  process.exit(0);
}
const messages = Array.isArray(seq2?.request?.request?.messages) ? seq2.request.request.messages : [];
const assistant = messages.find((m) => m?.role === 'assistant' && typeof m?.content === 'string' && m.content.trim());
console.log(JSON.stringify({
  ok: !assistant,
  roles: messages.map((m) => m?.role || 'unknown'),
  assistantPreview: assistant ? assistant.content.slice(0, 120) : '',
  messageCount: messages.length,
}));
NODE
)"

OK="$(node -e "const d=JSON.parse(process.argv[1]); console.log(d.ok ? 'true' : 'false');" "$CHECK_RESULT")"
ROLES="$(node -e "const d=JSON.parse(process.argv[1]); console.log((d.roles||[]).join(','));" "$CHECK_RESULT")"
PREVIEW="$(node -e "const d=JSON.parse(process.argv[1]); console.log(d.assistantPreview||'');" "$CHECK_RESULT")"

echo "[6/6] Result"
echo "sessionId=$SESSION_ID"
echo "seq1=$SEQ1 seq2=$SEQ2"
echo "seq2_roles=$ROLES"
echo "assistant_preview=$PREVIEW"

if [[ "$OK" != "true" ]]; then
  echo "FAIL: second transform request includes previous assistant response"
  exit 1
fi

echo "PASS: second transform request does not include previous assistant response"