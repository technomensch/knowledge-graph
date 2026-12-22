#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
REPAIR="$REPO_ROOT/core/scripts/repair_chat_history.py"
RUNX="$REPO_ROOT/core/scripts/run_extraction.py"
FIXTURE="$SCRIPT_DIR/fixtures/sample-claude-string-content.jsonl"
PASS=0; FAIL=0
pass() { echo "  PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL+1)); }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
FAKE_HOME="$T/home"; PROJ="$FAKE_HOME/.claude/projects/-Users-test-my-project"; mkdir -p "$PROJ"
cp "$FIXTURE" "$PROJ/session.jsonl"
rep() { local ch="$1"; shift; HOME="$FAKE_HOME" python3 "$REPAIR" "$ch" --kg-name test "$@"; }

# ── Scenario 1: rebuild + two skips ──
CH="$T/chat-history"; mkdir -p "$CH/2026-03" "$CH/2026-02" "$CH/2026-01"
printf '### Message 1: Assistant\n<!-- uuid: str-a1 -->\nASSISTANT-ONE\n' > "$CH/2026-03/2026-03-10-claude.md"   # replies only -> rebuild
printf '### Message 1: Assistant\n<!-- uuid: gone-1 -->\nOLD-ONLY\n' > "$CH/2026-02/2026-02-01-claude.md"        # no source logs -> skip
printf 'legacy content without markers\n' > "$CH/2026-01/2026-01-05-claude.md"                                      # no markers -> skip
cp -R "$CH" "$T/chat-history.orig"
rep "$CH" --project=my-project > "$T/dry.log" 2>&1 || true
diff -rq "$CH" "$T/chat-history.orig" >/dev/null && pass "dry run changes nothing" || fail "dry run modified files"
grep -q 'repair summary: rebuild=1 merge=0 current=0 skip=2' "$T/dry.log" && pass "dry-run summary is rebuild=1 merge=0 current=0 skip=2" || fail "dry-run summary wrong: $(cat "$T/dry.log")"
rep "$CH" --project=my-project --apply > "$T/apply.log" 2>&1 || true
grep -q 'PLAIN-STRING-ONE' "$CH/2026-03/2026-03-10-claude.md" && pass "rebuilt day has the recovered plain prompt" || fail "plain prompt not recovered"
cmp -s "$CH/2026-02/2026-02-01-claude.md" "$T/chat-history.orig/2026-02/2026-02-01-claude.md" && pass "day with no source logs untouched" || fail "no-source day modified"
cmp -s "$CH/2026-01/2026-01-05-claude.md" "$T/chat-history.orig/2026-01/2026-01-05-claude.md" && pass "legacy no-marker day untouched" || fail "legacy day modified"
B=$(ls -d "$CH"/backups/test-* 2>/dev/null | head -1 || true)
[ -n "$B" ] && diff -rq -x backups "$B" "$T/chat-history.orig" >/dev/null && pass "backup is a full copy of the original, inside chat-history/backups" || fail "backup missing or different"
python3 -c "import json,sys; s=json.load(open('$CH/.kmg-extract-state.json')); sys.exit(0 if s.get('refilter_0712_done') is True and s.get('project_filter')=='my-project' else 1)" && pass "state records completion and scope" || fail "state keys missing"
KG_OUTPUT_DIR="$T/o" python3 -c "import sys; sys.path.insert(0,'$REPO_ROOT/core/scripts'); import chat_extractor_base as b; b.write_last_extract_version('$CH','9.9.9')"
python3 -c "import json,sys; s=json.load(open('$CH/.kmg-extract-state.json')); sys.exit(0 if s.get('refilter_0712_done') is True and s.get('last_extract_plugin_version')=='9.9.9' else 1)" && pass "version stamp keeps the other state keys" || fail "version stamp erased other keys"

# ── Scenario 2: merge, with a final message longer than 10 KB (the tail-read overwrite case) ──
CH2="$T/ch2"; mkdir -p "$CH2/2026-03"
{ printf '# Complete Chat Session Export\n\n**Total Messages:** 2\n\n---\n\n'
  printf '### Message 1: Assistant\n\n**Timestamp:** 2026-03-10T09:00:05\n\n<!-- uuid: str-a1 -->\n**Content:**\n\nASSISTANT-ONE\n\n---\n\n'
  printf '### Message 2: Assistant\n\n<!-- uuid: gone-2 -->\n**Content:**\n\n'
  head -c 12000 /dev/zero | tr '\0' 'x'; printf '\n\n---\n\n'; } > "$CH2/2026-03/2026-03-10-claude.md"
rep "$CH2" --project=my-project > "$T/dry2.log" 2>&1 || true
grep -q 'repair summary: rebuild=0 merge=1 current=0 skip=0' "$T/dry2.log" && pass "partly-rotated day is classed merge" || fail "merge summary wrong: $(cat "$T/dry2.log")"
rep "$CH2" --project=my-project --apply > "$T/apply2.log" 2>&1 || true
grep -q 'gone-2' "$CH2/2026-03/2026-03-10-claude.md" && pass "merge keeps the message whose logs are gone (day never shrinks)" || fail "merge dropped the old-only message: $(cat "$T/apply2.log")"
grep -q 'PLAIN-STRING-ONE' "$CH2/2026-03/2026-03-10-claude.md" && pass "merge adds the recovered plain prompt" || fail "merge did not add the prompt"

# ── Scenario 3: history already extracted by a fixed version -> current, stamped silently ──
CH3="$T/ch3"; mkdir -p "$CH3"
HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH3" > /dev/null 2>&1 || true
python3 -c "import json,sys; s=json.load(open('$CH3/.kmg-extract-state.json')); sys.exit(0 if s.get('refilter_0712_done') is True else 1)" && pass "a fresh extraction stamps itself (new installs are never flagged)" || fail "fresh extraction was not stamped"
rep "$CH3" --project=my-project > "$T/dry3.log" 2>&1 || true
grep -q 'current=1 skip=0' "$T/dry3.log" && grep -q 'rebuild=0 merge=0' "$T/dry3.log" && grep -q 'nothing to repair; stamped done' "$T/dry3.log" && pass "already-current history is stamped done, not rebuilt" || fail "current case wrong: $(cat "$T/dry3.log")"

# ── Scenario 4: scope handling ──
CH4="$T/ch4"; mkdir -p "$CH4/2026-03"; cp "$CH/../chat-history.orig/2026-03/2026-03-10-claude.md" "$CH4/2026-03/"
set +e; rep "$CH4" --project=nomatch-xyz > "$T/dry4.log" 2>&1; rc=$?; set -e
[ $rc -ne 0 ] && [ ! -f "$CH4/.kmg-extract-state.json" ] && pass "a scope with no sessions fails and writes no stamp" || fail "empty scope was accepted (rc=$rc)"
rep "$CH3" --project=-Users-test-my-project > "$T/dry5.log" 2>&1 || true
grep -q 'repair summary:' "$T/dry5.log" && pass "scope value starting with '-' is accepted" || fail "leading-dash scope failed: $(cat "$T/dry5.log")"

# ── Scenario 5: --rebuild (the stale-file walk, the walk that can damage copies) never touches chat-history/backups ──
find "$CH"/backups/test-* -type f -exec cksum {} + | sort > "$T/before.txt"
HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH" --date 2026-03-10 --rebuild > /dev/null 2>&1 || true
find "$CH"/backups/test-* -type f -exec cksum {} + | sort > "$T/after.txt"
cmp -s "$T/before.txt" "$T/after.txt" && pass "extractor leaves backups/ untouched" || fail "extractor wrote into backups/"

# ── Scenario 6: nothing repairable but untouched days -> shown, not stamped silently ──
CH5="$T/ch5"; mkdir -p "$CH5/2026-03"; printf 'legacy content without markers\n' > "$CH5/2026-03/2026-03-10-claude.md"
rep "$CH5" --project=my-project > "$T/dry6.log" 2>&1 || true
grep -q 'skip=1' "$T/dry6.log" && [ ! -f "$CH5/.kmg-extract-state.json" ] && pass "all-skip history is shown, not stamped silently" || fail "all-skip history was stamped: $(cat "$T/dry6.log")"

# ── Scenario 7: pruning keeps the newest 5 backups, including the one just made ──
CH6="$T/ch6"; mkdir -p "$CH6/2026-03"; printf '<!-- uuid: a -->\n' > "$CH6/2026-03/2026-03-10-claude.md"
for i in 1 2 3 4 5 6 7; do rep "$CH6" --project=my-project --backup-only > "$T/bk$i.log" 2>&1; sleep 1; done
EXPECT=$(for i in 3 4 5 6 7; do basename "$(sed -n 's/^backup: //p' "$T/bk$i.log")"; done | sort)
GOT=$(ls "$CH6/backups" | sort)
[ "$EXPECT" = "$GOT" ] && pass "pruning keeps exactly the newest 5 backups" || fail "backup pruning kept the wrong ones: got [$GOT] expected [$EXPECT]"

# ── Scenario 8: a day that exists only inside backups/ is created live, not appended to the copy ──
CH7="$T/ch7"; mkdir -p "$CH7/backups/x/2026-03"; cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH7/backups/x/2026-03/"
HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH7" --date 2026-03-10 --incremental > /dev/null 2>&1 || true
[ -f "$CH7/2026-03/2026-03-10-claude.md" ] && ! grep -q 'PLAIN-STRING-ONE' "$CH7/backups/x/2026-03/2026-03-10-claude.md" && pass "get_output_path ignores backups/ (live file created, copy untouched)" || fail "extractor appended to a backup copy"

# ── Scenario 9: a cloud file next to a local day is never counted, rebuilt or deleted ──
CH8="$T/ch8"; mkdir -p "$CH8/2026-03"
cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH8/2026-03/"
printf '### Message 1: User\n<!-- uuid: cloud-1 -->\nCLOUD-ONLY\n' > "$CH8/2026-03/2026-03-10-claude-cloud.md"
cp "$CH8/2026-03/2026-03-10-claude-cloud.md" "$T/cloud.orig"
rep "$CH8" --project=my-project --apply > "$T/apply9.log" 2>&1 || true
cmp -s "$CH8/2026-03/2026-03-10-claude-cloud.md" "$T/cloud.orig" && grep -q 'PLAIN-STRING-ONE' "$CH8/2026-03/2026-03-10-claude.md" && grep -q 'repair summary: rebuild=1 merge=0' "$T/apply9.log" && pass "cloud file is left alone while the local day is repaired" || fail "cloud file touched or local day not repaired"

# ── Scenario 10: a rebuild leaves other sources' parts in the shared split-date folder alone ──
CH9="$T/ch9"; mkdir -p "$CH9/2026-03/2026-03-10"
printf '### Message 1: Assistant\n<!-- uuid: str-a1 -->\nASSISTANT-ONE\n' > "$CH9/2026-03/2026-03-10/2026-03-10-claude-part-01.md"
printf 'GEMINI-PART\n' > "$CH9/2026-03/2026-03-10/2026-03-10-gemini-part-01.md"
printf 'CLOUD-PART\n' > "$CH9/2026-03/2026-03-10/2026-03-10-claude-cloud-part-01.md"
rep "$CH9" --project=my-project --apply > "$T/apply10.log" 2>&1 || true
[ -f "$CH9/2026-03/2026-03-10/2026-03-10-gemini-part-01.md" ] && [ -f "$CH9/2026-03/2026-03-10/2026-03-10-claude-cloud-part-01.md" ] && pass "rebuild keeps Gemini and cloud parts in the shared date folder" || fail "rebuild deleted another source's parts: $(cat "$T/apply10.log")"

# ── Scenario 11: a plain --rebuild takes a verified full backup first ──
CH10="$T/ch10"; mkdir -p "$CH10/2026-03"; cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH10/2026-03/"
cp -R "$CH10" "$T/ch10.snap"
HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH10" --date 2026-03-10 --rebuild > "$T/rb11.log" 2>&1 || true
RB=$(ls -d "$CH10"/backups/rebuild-* 2>/dev/null | head -1 || true)
[ -n "$RB" ] && diff -rq -x backups "$RB" "$T/ch10.snap" >/dev/null && pass "plain --rebuild takes a full backup of the folder first" || fail "no verified backup before --rebuild: $(cat "$T/rb11.log")"

# ── Scenario 12: if the backup cannot be made, --rebuild refuses and changes nothing ──
CH11="$T/ch11"; mkdir -p "$CH11/2026-03"; cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH11/2026-03/"; touch "$CH11/backups"
set +e; HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH11" --date 2026-03-10 --rebuild > "$T/rb12.log" 2>&1; rc=$?; set -e
[ $rc -ne 0 ] && grep -q 'backup failed' "$T/rb12.log" && cmp -s "$CH11/2026-03/2026-03-10-claude.md" "$T/chat-history.orig/2026-03/2026-03-10-claude.md" && pass "--rebuild refuses when the backup cannot be made, and changes nothing" || fail "rebuild ran without a backup (rc=$rc)"

# ── Scenario 13: after a rebuild that loses messages, the check warns and restores nothing ──
CH12="$T/ch12"; mkdir -p "$CH12/2026-03"
printf '### Message 1: Assistant\n<!-- uuid: str-a1 -->\nASSISTANT-ONE\n### Message 2: Assistant\n<!-- uuid: gone-9 -->\nOLD-ONLY\n' > "$CH12/2026-03/2026-03-10-claude.md"
HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH12" --date 2026-03-10 --rebuild > "$T/rb13.log" 2>&1 || true
grep -q "rebuild check: 0 days safe, 1 days lost messages, 0 days can't be verified" "$T/rb13.log" && grep -q '2026-03-10 (-1)' "$T/rb13.log" && ! grep -q 'gone-9' "$CH12/2026-03/2026-03-10-claude.md" && pass "rebuild check warns about lost messages and does not restore by itself" || fail "rebuild check wrong: $(cat "$T/rb13.log")"

# ── Scenario 14: a clean rebuild is reported safe ──
CH13="$T/ch13"; mkdir -p "$CH13/2026-03"; cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH13/2026-03/"
HOME="$FAKE_HOME" python3 "$RUNX" --source claude --project=my-project --output-dir "$CH13" --date 2026-03-10 --rebuild > "$T/rb14.log" 2>&1 || true
grep -q "rebuild check: 1 days safe, 0 days lost messages, 0 days can't be verified" "$T/rb14.log" && grep -q 'backup kept:' "$T/rb14.log" && [ -d "$(ls -d "$CH13"/backups/rebuild-* | head -1)" ] && pass "clean rebuild is reported safe and the backup is kept" || fail "clean rebuild check wrong: $(cat "$T/rb14.log")"

# ── Scenario 15: --restore-day puts a lost day back from the backup ──
BK12=$(ls -d "$CH12"/backups/rebuild-* 2>/dev/null | head -1 || true)
python3 "$REPO_ROOT/core/scripts/check_extraction_health.py" --restore-day 2026-03-10 "$BK12" "$CH12" > "$T/rs15.log" 2>&1 || true
grep -q 'gone-9' "$CH12/2026-03/2026-03-10-claude.md" && grep -q 'restored 2026-03-10' "$T/rs15.log" && pass "--restore-day brings the lost day back" || fail "restore-day failed: $(cat "$T/rs15.log")"

# ── Scenario 16: --restore-day refuses a wrong backup path and swapped arguments ──
CH14="$T/ch14"; mkdir -p "$CH14/2026-03"; cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH14/2026-03/"
cp "$CH14/2026-03/2026-03-10-claude.md" "$T/ch14.orig"
set +e
python3 "$REPO_ROOT/core/scripts/check_extraction_health.py" --restore-day 2026-03-10 "$T/no-such-backup" "$CH14" > "$T/rs16a.log" 2>&1; rc1=$?
python3 "$REPO_ROOT/core/scripts/check_extraction_health.py" --restore-day 2026-03-10 "$CH14" "$CH14" > "$T/rs16b.log" 2>&1; rc2=$?
set -e
[ $rc1 -ne 0 ] && [ $rc2 -ne 0 ] && cmp -s "$CH14/2026-03/2026-03-10-claude.md" "$T/ch14.orig" && pass "--restore-day refuses a missing backup or BACKUP equal to CHAT, and changes nothing" || fail "restore-day was not safe (rc=$rc1/$rc2)"

# ── Scenario 17: a stale --use-backup is replaced by a fresh one; --use-backup needs --apply ──
CH15="$T/ch15"; mkdir -p "$CH15/2026-03"; cp "$T/chat-history.orig/2026-03/2026-03-10-claude.md" "$CH15/2026-03/"
BK15=$(rep "$CH15" --project=my-project --backup-only 2>&1 | sed -n 's/^backup: //p')
printf 'changed after the backup\n' > "$CH15/2026-03/2026-03-11-claude.md"
rep "$CH15" --project=my-project --use-backup "$BK15" --apply > "$T/apply17.log" 2>&1 || true
grep -q 'no longer matches the live folder' "$T/apply17.log" && [ "$(ls -d "$CH15"/backups/test-* | wc -l | tr -d ' ')" = "2" ] && pass "a stale --use-backup is replaced by a fresh backup" || fail "stale backup was reused: $(cat "$T/apply17.log")"
set +e; rep "$CH15" --project=my-project --use-backup "$BK15" > "$T/dry17.log" 2>&1; rc17=$?; set -e
[ $rc17 -ne 0 ] && grep -q 'only makes sense with --apply' "$T/dry17.log" && pass "--use-backup without --apply is refused" || fail "--use-backup without --apply was accepted (rc=$rc17)"

echo "REPAIR-CHAT-HISTORY: $PASS passed, $FAIL failed (total: $((PASS+FAIL)))"
[ $FAIL -eq 0 ]
