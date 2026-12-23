#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
CHK="$REPO_ROOT/core/scripts/check_extraction_health.py"
PASS=0; FAIL=0
pass() { echo "  PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "  FAIL: $1"; FAIL=$((FAIL+1)); }
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
printf '<!-- uuid: a -->\n<!-- uuid: b -->\n' > "$T/old.md"
printf '<!-- uuid: a -->\n<!-- uuid: b -->\n<!-- uuid: c -->\n' > "$T/superset.md"
printf '<!-- uuid: a -->\n' > "$T/subset.md"
printf 'legacy text, no markers\n' > "$T/legacy.md"
cp "$T/old.md" "$T/same.md"
check() { got=$(python3 "$CHK" --day-safety "$1" "$2"); [ "$got" = "$3" ] && pass "$4" || fail "$4 (got $got)"; }
check "$T/old.md" "$T/superset.md" rebuild "strict superset -> rebuild"
check "$T/old.md" "$T/subset.md" merge "subset -> merge (a plain rebuild would shrink the day)"
check "$T/old.md" "$T/same.md" current "equal -> current (already extracted by a fixed version)"
check "$T/legacy.md" "$T/superset.md" skip "old file with no uuid markers -> skip"
check "$T/missing.md" "$T/superset.md" skip "missing old file -> skip"
check "$T/old.md" "$T/missing.md" skip "no new output (source logs gone) -> skip"
mkdir -p "$T/day"; cp "$T/superset.md" "$T/day/2026-03-10-claude-part-01.md"
check "$T/old.md" "$T/day" rebuild "split-day directory is read"
printf '### Message 1: User\n<!-- uuid: a -->\n### Message 2: User\nno marker here\n' > "$T/unmarked.md"
check "$T/unmarked.md" "$T/superset.md" skip "a message block without a uuid marker -> skip (a rebuild would drop it)"
printf '### Message 1: User\n<!-- uuid: a -->\n### Message 2: User\n<!-- uuid: a -->\n' > "$T/dupes.md"
check "$T/dupes.md" "$T/superset.md" rebuild "the same uuid saved twice is fine, not a reason to skip"
echo "REBUILD-SAFETY: $PASS passed, $FAIL failed (total: $((PASS+FAIL)))"
[ $FAIL -eq 0 ]
