#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CONV="$REPO_ROOT/core/scripts/extract_claude_cloud.py"
PASS=0; FAIL=0
pass() { echo "  PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL+1)); }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT

# ── Fixture: pages shaped like the real list_events output ──
mkdir -p "$T/pages"
python3 -I - "$T/pages" <<'PYEOF'
import json, sys, os
out = sys.argv[1]
def ev(kind, uuid, ts, catch, created="2026-12-22T01:00:00Z"):
    c = {"timestamp": ts, "session_id": "cse_test", "parent_tool_use_id": None}
    c.update(catch)
    return {"created_at": created, kind: {"uuid": uuid, "internal_anthropic_catchall": c}}
human = lambda u, ts, text: ev("user", u, ts, {"message": {"role": "user", "content": text}, "origin": {"kind": "human"}})
page1 = [
  human("h1", "2026-12-21T18:31:10.779Z", "CLOUD-HUMAN-ONE what changed?"),
  ev("assistant", "a1", "2026-12-21T18:31:20.000Z", {"message": {"role": "assistant", "content": [
        {"type": "thinking", "thinking": "CLOUD-THINK-ONE", "signature": ""}, {"type": "text", "text": "CLOUD-ASSISTANT-ONE"}]}}),
  ev("user", "t1", "2026-12-21T18:31:30.000Z", {"message": {"role": "user", "content": [
        {"type": "tool_result", "tool_use_id": "x", "content": [{"type": "text", "text": "CLOUD-TOOLRESULT"}]}]}, "origin": None}),
  ev("user", "p1", "2026-12-21T18:31:40.000Z", {"isSynthetic": True, "message": {"role": "user", "content": "CLOUD-PEER-BODY"},
        "origin": {"kind": "peer", "handback": True, "body": "CLOUD-PEER-BODY"}}),
  ev("system", "s1", "2026-12-21T18:00:00.000Z", {"subtype": "init", "cwd": ""}),
  {"created_at": "2026-12-22T01:00:00Z", "result": {"uuid": "r1", "internal_anthropic_catchall": {"subtype": "success"}}},
  {"created_at": "2026-12-22T01:00:00Z", "rate_limit_event": {"uuid": "l1", "internal_anthropic_catchall": {"rate_limit_info": {}}}},
  human("w1", "2026-12-21T18:32:00.000Z", "<system-reminder>CLOUD-WRAPPER-DROP</system-reminder>"),
  ev("user", "hl1", "2026-12-21T18:32:30.000Z", {"message": {"role": "user", "content": [{"type": "text", "text": "CLOUD-LIST-TEXT"}, {"type": "image", "source": {}}]}, "origin": {"kind": "human"}}),
  ev("assistant", "a3", "2026-12-21T18:32:40.000Z", {"message": {"role": "assistant", "content": "CLOUD-ASSISTANT-STRING"}}),
  ev("assistant", "a2", "2026-12-21T18:32:10.000Z", {"message": {"role": "assistant", "content": [{"type": "tool_use", "id": "tu", "name": "Bash", "input": {}}]}}),
]
page2 = [
  human("h2", "2026-12-20T21:00:00.000Z", "CLOUD-HUMAN-PREVIOUS-DAY"),
  human("h1", "2026-12-21T18:31:10.779Z", "CLOUD-HUMAN-ONE what changed?"),          # same uuid again (overlapping pages)
  human("dup1", "2026-12-21T18:40:00.000Z", "CLOUD-LOCAL-DUP also saved locally"),
]
wrap = lambda d, more: {"ccr": {"data": d, "has_more": more, "first_id": "x", "last_id": "y"}}
json.dump(wrap(page1, True), open(os.path.join(out, "page1.json"), "w"))
json.dump(wrap(page2, False), open(os.path.join(out, "page2.json"), "w"))
with open(os.path.join(out, "page3.jsonl"), "w") as f:                               # JSONL form, one extra day
    f.write(json.dumps(human("h3", "2026-12-19T10:00:00.000Z", "CLOUD-JSONL-DAY")) + "\n")
# Project-thread events (real shapes, text replaced): no origin, no timestamp; text lives in wake_envelope.messages
thread_user = {"created_at": "2026-12-22T01:00:00Z", "user": {"uuid": "tu1", "internal_anthropic_catchall": {
    "inbound_origin": "hearth_human", "message": {"role": "user", "content": "wrapped"}, "text_not_typed": True,
    "wake_envelope": {"messages": [
        {"from": "human", "person_typed": True, "body": "THREAD-HUMAN-TYPED", "sent_at": "2026-12-17T20:05:46Z", "client_message_id": "cm-1", "id": "cmsg_1"},
        {"from": "human", "person_typed": False, "body": "THREAD-NOT-TYPED", "sent_at": "2026-12-17T20:05:50Z", "client_message_id": "cm-2"},
        {"from": "human", "role": "initiator", "body": "THREAD-OPENING-MSG", "sent_at": "2026-12-17T20:05:40Z", "id": "cmsg_open"},
        {"from": "human", "body": "THREAD-DECISION-PICK", "sent_at": "2026-12-17T20:05:52Z"},
        {"from": "bot", "person_typed": False, "body": "THREAD-OTHER-AUTHOR", "sent_at": "2026-12-17T20:05:55Z", "client_message_id": "cm-3"}]}}}}
thread_reply = ev("assistant", "tr1", "2026-12-17T20:06:00.000Z", {"message": {"role": "assistant", "content": [
    {"type": "tool_use", "id": "tu9", "name": "mcp__hearthbot__post_message", "input": {"text": "THREAD-REPLY-POSTED"}}]}})
json.dump(wrap([thread_user, thread_reply], False), open(os.path.join(out, "page4.json"), "w"))
PYEOF

OUT="$T/out"; mkdir -p "$OUT"
python3 "$CONV" "$T/pages" --output-dir "$OUT" --stamp 20261221140000 > "$T/conv.log" 2>&1 || true
D21="$OUT/2026-12/2026-12-21-claude-cloud-20261221140000.md"; D20="$OUT/2026-12/2026-12-20-claude-cloud-20261221140000.md"; D19="$OUT/2026-12/2026-12-19-claude-cloud-20261221140000.md"
[ -f "$D21" ] && [ -f "$D20" ] && [ -f "$D19" ] && pass "one -claude-cloud.md per message day (timestamp, not created_at)" || fail "day files missing: $(cat "$T/conv.log"; find "$OUT" -type f)"
[ ! -e "$OUT/2026-12/2026-12-22-claude-cloud-20261221140000.md" ] && pass "ingest time (created_at) is never used for the date" || fail "created_at was used for a date"
grep -q 'CLOUD-HUMAN-ONE' "$D21" && pass "typed human prompt is kept" || fail "human prompt missing"
grep -q 'CLOUD-ASSISTANT-ONE' "$D21" && grep -q 'CLOUD-THINK-ONE' "$D21" && pass "assistant text and thinking are kept" || fail "assistant content missing"
grep -q 'CLOUD-JSONL-DAY' "$D19" && pass "JSONL input is accepted" || fail "JSONL input not read"
for m in CLOUD-TOOLRESULT CLOUD-PEER-BODY CLOUD-WRAPPER-DROP; do
  if grep -rq "$m" "$OUT"; then fail "$m leaked into the output"; else pass "$m is skipped"; fi
done
[ "$(grep -c '<!-- uuid: h1 -->' "$D21")" = "1" ] && pass "a message repeated across pages is written once" || fail "duplicate h1 across pages"
grep -q '^\*\*Platform:\*\* Claude Code (cloud)' "$D21" && pass "header says Claude Code (cloud)" || fail "header label wrong"
grep -q 'CLOUD-LIST-TEXT' "$D21" && grep -q 'CLOUD-ASSISTANT-STRING' "$D21" && pass "typed text with attachments and string assistant content are kept" || fail "list/string content dropped"
grep -q 'skipped non-prompt user records:.*tag:system-reminder=1' "$T/conv.log" && pass "skipped prompts are counted, never silent" || fail "skip counts missing: $(cat "$T/conv.log")"
D17="$OUT/2026-12/2026-12-17-claude-cloud-20261221140000.md"
grep -q 'THREAD-HUMAN-TYPED' "$D17" && pass "a message typed in a project thread is kept (no origin or timestamp needed)" || fail "thread typed message dropped: $(cat "$T/conv.log")"
grep -q 'THREAD-REPLY-POSTED' "$D17" && pass "a reply posted into a thread (post_message tool) is kept" || fail "thread reply dropped"
grep -q 'THREAD-OPENING-MSG' "$D17" && grep -q 'cmsg_open' "$D17" && pass "a thread's opening message (role initiator, no person_typed, id only) is kept" || fail "opening message dropped"
for m in THREAD-NOT-TYPED THREAD-OTHER-AUTHOR THREAD-DECISION-PICK; do
  if grep -rq "$m" "$OUT"; then fail "$m leaked into the output"; else pass "$m is skipped"; fi
done
grep -q 'thread-non-human=1' "$T/conv.log" && grep -q 'thread-not-typed=2' "$T/conv.log" && pass "skipped thread entries are counted, never silent"
grep -q 'other-event=' "$T/conv.log" && pass "system, result and rate-limit events are counted as other-event" || fail "other-event count missing: $(cat "$T/conv.log")" || fail "thread skip counts missing: $(cat "$T/conv.log")"
python3 "$CONV" "$T/pages" --output-dir "$T/out2" --date 2026-12-20 --stamp 20261221140000 > /dev/null 2>&1 || true
[ -f "$T/out2/2026-12/2026-12-20-claude-cloud-20261221140000.md" ] && [ ! -e "$T/out2/2026-12/2026-12-21-claude-cloud-20261221140000.md" ] && pass "--date limits the export to one day" || fail "--date filter wrong"

# ── Task 10b check: a rebuild moves aside only the local Claude parts ──
FAKE_HOME="$T/home"; PROJ="$FAKE_HOME/.claude/projects/-Users-test-my-project"; mkdir -p "$PROJ"
cp "$SCRIPT_DIR/fixtures/sample-claude-string-content.jsonl" "$PROJ/session.jsonl"
CHR="$T/chr"; mkdir -p "$CHR/2026-03-10"
printf '### Message 1: Assistant\n<!-- uuid: str-a1 -->\nASSISTANT-ONE\n' > "$CHR/2026-03-10/2026-03-10-claude-part-01.md"
printf 'CLOUD-PART\n'  > "$CHR/2026-03-10/2026-03-10-claude-cloud-part-01.md"
printf 'GEMINI-PART\n' > "$CHR/2026-03-10/2026-03-10-gemini-part-01.md"
HOME="$FAKE_HOME" python3 "$REPO_ROOT/core/scripts/run_extraction.py" --source claude --project=my-project --output-dir "$CHR" --date 2026-03-10 --rebuild > "$T/rb10b.log" 2>&1 || true
CHU="$T/chu"; mkdir -p "$CHU/2026-03-10"; printf '### Message 1: Assistant\n<!-- uuid: str-a1 -->\nASSISTANT-ONE\n' > "$CHU/2026-03-10/2026-03-10-claude-part-01.md"
HOME="$FAKE_HOME" python3 "$REPO_ROOT/core/scripts/run_extraction.py" --source claude --project=my-project --output-dir "$CHU" --date 2026-03-10 --rebuild > "$T/rb10u.log" 2>&1 || true
[ ! -d "$CHU/2026-03-10" ] && pass "a split folder holding only Claude parts is still moved aside whole (as before)" || fail "unshared split folder handling changed: $(ls -a "$CHU/2026-03-10" | tr '\n' ' ')"
[ -f "$CHR/2026-03-10/2026-03-10-claude-cloud-part-01.md" ] && [ -f "$CHR/2026-03-10/2026-03-10-gemini-part-01.md" ] && [ ! -e "$CHR/2026-03-10/2026-03-10-claude-part-01.md" ] && pass "--rebuild keeps cloud and Gemini parts in the shared date folder" || fail "rebuild hid another source's parts: $(ls -a "$CHR/2026-03-10" | tr '\n' ' ')"

# ── Task 11 checks: duplicate filter ──
DD="$REPO_ROOT/core/scripts/dedupe_cloud_chat.py"
CH="$T/chat-history"; mkdir -p "$CH/2026-12"; cp -R "$OUT/2026-12/." "$CH/2026-12/" 2>/dev/null || true      # cloud files as the user unzips them
printf '### Message 1: User\n<!-- uuid: dup1 -->\nLOCAL COPY\n' > "$CH/2026-12/2026-12-21-claude.md"
cp "$CH/2026-12/2026-12-21-claude.md" "$T/local21.orig"
python3 "$DD" "$CH" > "$T/dd1.log" 2>&1 || true
C21="$CH/2026-12/2026-12-21-claude-cloud-20261221140000.md"
! grep -q 'CLOUD-LOCAL-DUP' "$C21" && grep -q 'CLOUD-HUMAN-ONE' "$C21" && pass "a cloud message already saved locally is dropped, the rest kept" || fail "dedupe wrong: $(cat "$T/dd1.log")"
[ "$(grep -c '^### Message [0-9]*:' "$C21")" = "4" ] && grep -q 'Total Messages:\*\* 4' "$C21" && ! grep -q '### Message 5:' "$C21" && pass "numbering and the header count are updated" || fail "renumbering wrong"
cmp -s "$CH/2026-12/2026-12-21-claude.md" "$T/local21.orig" && pass "the local day file is never changed" || fail "local day file was modified"
cp "$C21" "$T/c21.snap"; python3 "$DD" "$CH" > /dev/null 2>&1 || true
cmp -s "$C21" "$T/c21.snap" && pass "a second run changes nothing (idempotent)" || fail "dedupe is not idempotent"
python3 "$CONV" "$T/pages" --output-dir "$T/out3" --date 2026-12-21 --stamp 20261221150000 > /dev/null 2>&1 || true
cp "$T/out3/2026-12/2026-12-21-claude-cloud-20261221150000.md" "$CH/2026-12/" 2>/dev/null || true
python3 "$DD" "$CH" > /dev/null 2>&1 || true
[ ! -e "$CH/2026-12/2026-12-21-claude-cloud-20261221150000.md" ] && cmp -s "$C21" "$T/c21.snap" && pass "a repeat export adds nothing and the earlier export is untouched" || fail "repeat export not handled"
printf '# Complete Chat Session Export\n\n**Total Messages:** 1\n\n---\n\n### Message 1: User\n\n<!-- uuid: x1 -->\n**Timestamp:** 2026-12-18T10:00:00\n\n**Content:**\n\nONLY-DUP\n\n---\n\n' > "$CH/2026-12/2026-12-18-claude-cloud-20261218100000.md"
printf '### Message 1: User\n<!-- uuid: x1 -->\nLOCAL\n' > "$CH/2026-12/2026-12-18-claude.md"
python3 "$DD" "$CH" > /dev/null 2>&1 || true
[ ! -e "$CH/2026-12/2026-12-18-claude-cloud-20261218100000.md" ] && [ -n "$(ls -a "$CH/2026-12" | grep '^\.2026-12-18-claude-cloud-20261218100000.md.dedup-bak')" ] && pass "a cloud file with nothing new is removed, with a hidden copy kept" || fail "empty cloud file handling wrong"
FAKE_HOME="$T/home"; PROJ="$FAKE_HOME/.claude/projects/-Users-test-my-project"; mkdir -p "$PROJ"; cp "$SCRIPT_DIR/fixtures/sample-claude-string-content.jsonl" "$PROJ/session.jsonl"
CH2="$T/ch2"; mkdir -p "$CH2/2026-03"
printf '# Complete Chat Session Export\n\n**Total Messages:** 2\n\n---\n\n### Message 1: User\n\n<!-- uuid: str-u1 -->\n**Timestamp:** 2026-03-10T09:00:00\n\n**Content:**\n\nDUP-FROM-CLOUD\n\n---\n\n### Message 2: User\n\n<!-- uuid: c1 -->\n**Timestamp:** 2026-03-10T09:50:00\n\n**Content:**\n\nCLOUD-ONLY-KEEP\n\n---\n\n' > "$CH2/2026-03/2026-03-10-claude-cloud.md"
HOME="$FAKE_HOME" python3 "$REPO_ROOT/core/scripts/run_extraction.py" --source claude --project=my-project --output-dir "$CH2" > /dev/null 2>&1 || true
grep -q 'CLOUD-ONLY-KEEP' "$CH2/2026-03/2026-03-10-claude-cloud.md" && ! grep -q 'DUP-FROM-CLOUD' "$CH2/2026-03/2026-03-10-claude-cloud.md" && grep -q 'PLAIN-STRING-ONE' "$CH2/2026-03/2026-03-10-claude.md" && pass "a normal local run drops cloud duplicates automatically" || fail "local run did not dedupe cloud files"

# ── Task 12 checks: packaging ──
PK="$REPO_ROOT/core/scripts/package_cloud_chat.py"
mkdir -p "$T/stage1/2026-12"; cp "$D19" "$T/stage1/2026-12/" 2>/dev/null || true
python3 "$PK" "$T/stage1" --out-dir "$T/dl1" > /dev/null 2>&1 || true
[ -f "$T/dl1/2026-12-19-claude-cloud-20261221140000.md" ] && [ -z "$(ls "$T/dl1"/*.zip 2>/dev/null)" ] && pass "one file is handed over as-is, no zip" || fail "single-file packaging wrong"
python3 "$PK" "$OUT" --out-dir "$T/dl2" > /dev/null 2>&1 || true
ZIP=$(ls "$T/dl2"/*.zip 2>/dev/null | head -1 || true)
[ -n "$ZIP" ] && pass "several files become one zip" || fail "no zip produced"
unzip -l "$ZIP" > "$T/zl.txt"
grep -q '2026-12/2026-12-21-claude-cloud-20261221140000.md' "$T/zl.txt" && grep -q 'README-claude-cloud-' "$T/zl.txt" && pass "the zip mirrors the chat-history layout and carries a README" || fail "zip contents wrong"
mkdir -p "$T/ch3/2026-12"; printf 'LOCAL\n' > "$T/ch3/2026-12/2026-12-21-claude.md"; unzip -q "$ZIP" -d "$T/ch3"
[ "$(cat "$T/ch3/2026-12/2026-12-21-claude.md")" = "LOCAL" ] && [ -f "$T/ch3/2026-12/2026-12-21-claude-cloud-20261221140000.md" ] && pass "unzipping next to a local day never overwrites it" || fail "unzip overwrote a local day"

echo "EXTRACTION-CLOUD: $PASS passed, $FAIL failed (total: $((PASS+FAIL)))"
[ $FAIL -eq 0 ]
