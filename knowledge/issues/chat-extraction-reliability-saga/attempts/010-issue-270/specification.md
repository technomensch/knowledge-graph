# Issue #270: Claude extractor drops every message the user typed as plain text, and the first fix let in records Claude Code writes itself
**Status:** 🟢 Fixed on branch `v0.7.12-fix-extraction-string-content` (PR pending)
**Discovered:** 2026-12-20
**Governed by:** [ADR-074](../../../decisions/ADR-074-safe-chat-history-repair-backups-and-separate-cloud-files.md) (repair, backups, cloud files); [ADR-061](../../../decisions/ADR-061-first-run-repair-notice-platform-specific-not-unified.md) (the first-run notice stays Claude-specific)
**Related:** `core/scripts/extract_claude.py`, `core/scripts/repair_chat_history.py`, `core/scripts/check_extraction_health.py`, GitHub issue #270, [ENH-066](../../../enhancements/ENH-066/ENH-066-specification.md) (cloud export, same branch)
---
## Problem
Claude Code stores a typed prompt as a plain string in `message.content` (a list of blocks only when the turn carries images, expanded skill text or tool results). `extract_claude.py` assumed a list, iterated the string one character at a time, found no text, and dropped the prompt with no error. Every saved day is missing the user's side of the conversation, and normal re-runs can never add it back (message-id dedup treats what is on disk as permanent).
A cloud session's first fix (`afbf3cd9`) kept every non-blank plain string. An independent Opus review against real logs found that this also let through about a quarter of the string-content user records in real logs: records Claude Code writes itself (system notes, task notifications, compaction summaries, subagent prompts) and shell input and output, some of which can carry secrets. The bug had been hiding them by accident.
## Fix
1. **Classifier** (`_classify_user_string`): keeps typed prompts, pasted content, slash commands and typed `!` commands; skips `isMeta`, compaction summaries, subagent prompts, shell output, unknown wrapper tags, and slash commands run by a program (`sdk-cli`); prints per-reason skip counts so nothing is silent.
2. **Repair for old output** (`repair_chat_history.py`): scoped to one project, verified backup in `chat-history/backups/`, per saved day a verdict (`current` / `rebuild` / `merge` / `skip`) from comparing message ids, then a re-check that restores the day from the backup if any saved id is gone.
3. **Delivery:** a first-run notice in `/kmgraph:kmg-extract-chat` (Step 0.5), a once-only `chat-history-refilter` category in `kg_upgrade`, and a plain `--rebuild` that backs up first, refuses to run without one, and reports per day whether anything was lost.
4. **Incremental mode** no longer overwrites a day whose last message is over 10 KB or whose 10 KB tail starts inside a multi-byte character (the old code read only the tail's timestamp and fell into the overwrite branch).
## Why a plain rebuild is not safe
Claude Code rotates old session logs away. A day rebuilt from the logs that remain can be shorter than the saved day (a real career-ops day: 111 assistant messages saved, 22 rebuilt). Hence the per-day verdicts and the backup.
## Verification
Tests: string-content 28, rebuild-safety 9, repair 29, cloud 26, every existing extraction suite unchanged, full mcp-server suite 929. Real data: a dry run on a scratch copy of a real chat history gave rebuild 22, merge 11, skip 4; applying it on another scratch copy lost no saved message (37 days safe, 0 lost) and raised the user-message blocks from 195 to 1,464. The 3 shell suites that fail (`test-mcp-tools`, `test-mcp-edge-cases`, `test-e2e-verification`) fail identically before this branch (stale expectations after ADR-067).
## Outcome notes
- "Never shrinks" is checked by message, not by file size: one real day got smaller in bytes (37 KB to 19 KB) because it held the same messages saved twice.
- Four Opus reviews of the plan and one of the built commits each found real defects in new code, all reproduced before being fixed.
