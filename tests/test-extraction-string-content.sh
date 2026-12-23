#!/bin/bash
# test-extraction-string-content.sh — regression test for issue #270:
# Claude Code stores a typed prompt as a plain string in message.content and
# only uses a list of blocks for turns with images, expanded skill text or
# tool results. extract_claude.py used to iterate the string as characters,
# get empty text, and silently drop every plain prompt. Both forms must now
# reach the output, and a whitespace-only string must still be skipped.
# Fixing that exposed records Claude Code writes itself (system notes, shell
# output, subagent prompts, compaction summaries), which used to be dropped
# only by accident. Those must stay out, with the skips reported.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
EXTRACTION_SCRIPT="$REPO_ROOT/core/scripts/run_extraction.py"
FIXTURE="$SCRIPT_DIR/fixtures/sample-claude-string-content.jsonl"

PASS=0
FAIL=0
pass() { echo "  PASS: $1"; PASS=$((PASS + 1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }

TEST_DIR=$(mktemp -d)
cleanup() { rm -rf "$TEST_DIR"; }
trap cleanup EXIT

FAKE_HOME="$TEST_DIR/fake-home"
PROJECT_DIR="$FAKE_HOME/.claude/projects/-Users-test-my-project"
mkdir -p "$PROJECT_DIR"
cp "$FIXTURE" "$PROJECT_DIR/session.jsonl"

OUTPUT_DIR="$TEST_DIR/output"
mkdir -p "$OUTPUT_DIR"

echo "── String-content user messages (issue #270) ──"
HOME="$FAKE_HOME" python3 "$EXTRACTION_SCRIPT" \
  --source claude \
  --project my-project \
  --output-dir "$OUTPUT_DIR" > "$TEST_DIR/run.log" 2>&1 || true

OUT="$OUTPUT_DIR/2026-03/2026-03-10-claude.md"
if [ ! -f "$OUT" ]; then
  fail "no output file for 2026-03-10 (log: $(head -5 "$TEST_DIR/run.log"))"
  echo ""
  echo "STRING-CONTENT-EXTRACTION: $PASS passed, $FAIL failed (total: $((PASS + FAIL)))"
  exit 1
fi

for marker in PLAIN-STRING-ONE PLAIN-STRING-TWO; do
  if grep -q "$marker" "$OUT"; then
    pass "plain-string user message $marker is extracted"
  else
    fail "plain-string user message $marker was dropped"
  fi
done

if grep -q "LIST-FORM-ONE" "$OUT"; then
  pass "list-form user message is still extracted"
else
  fail "list-form user message was dropped"
fi

for marker in ASSISTANT-ONE ASSISTANT-TWO ASSISTANT-STRING; do
  if grep -q "$marker" "$OUT"; then
    pass "assistant message $marker is extracted"
  else
    fail "assistant message $marker was dropped"
  fi
done

if grep -q '<!-- uuid: str-u4 -->' "$OUT"; then
  fail "whitespace-only user string should be skipped, but str-u4 was written"
else
  pass "whitespace-only user string is skipped"
fi

USER_COUNT=$(grep -c '^### Message [0-9]*: User' "$OUT" || true)
if [ "$USER_COUNT" = "6" ]; then
  pass "exactly 6 user messages written"
else
  fail "expected 6 user messages, got $USER_COUNT"
fi

# Records the user really did: kept. The shell command is shown as "! cmd".
if grep -q "SDKCLI-KEEP" "$OUT"; then
  pass "plain prompt from an sdk-cli record is kept"
else
  fail "plain sdk-cli prompt was dropped"
fi

for marker in PASTED-KEEP; do
  if grep -q "$marker" "$OUT"; then
    pass "user-authored record $marker is extracted"
  else
    fail "user-authored record $marker was dropped"
  fi
done
if grep -qF '! echo BASHIN-KEEP' "$OUT"; then
  pass "typed shell command is kept and shown as '! cmd'"
else
  fail "typed shell command was dropped or not rendered as '! cmd'"
fi

# Records Claude Code writes itself, and shell output: must NOT be extracted.
for marker in META-DROP COMPACT-DROP SIDECHAIN-DROP BASHOUT-DROP LOCALOUT-DROP TASKNOTE-DROP UNKNOWNTAG-DROP SDKCLI-DROP; do
  if grep -q "$marker" "$OUT"; then
    fail "non-prompt record $marker leaked into the output"
  else
    pass "non-prompt record $marker is skipped"
  fi
done

# Skips are reported, never silent.
for reason in meta=1 compaction-summary=1 subagent-prompt=1 tag:bash-stdout=1 \
              tag:local-command-stdout=1 tag:task-notification=1 tag:weird-wrapper=1 sdk-cli-command=1; do
  if grep -q "skipped non-prompt user records:.*$reason" "$TEST_DIR/run.log"; then
    pass "skip report includes $reason"
  else
    fail "skip report is missing $reason"
  fi
done

# "content": null on one record must not abort the whole file: the final
# assistant record sits after it in the fixture.
if grep -q "ASSISTANT-STRING" "$OUT"; then
  pass "a null-content record does not abort the rest of the file"
else
  fail "a null-content record aborted the file"
fi

echo ""
echo "STRING-CONTENT-EXTRACTION: $PASS passed, $FAIL failed (total: $((PASS + FAIL)))"
[ $FAIL -eq 0 ] && exit 0 || exit 1
