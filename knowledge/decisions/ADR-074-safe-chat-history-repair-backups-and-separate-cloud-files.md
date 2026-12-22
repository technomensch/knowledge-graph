---
title: "Safe repair of Claude chat history, backups inside chat-history, and separate cloud-session files"
number: 74
created: 2026-12-22T00:00:00.000Z
status: Accepted
status_category: done
author: technomensch
email: 917847+technomensch@users.noreply.github.com
git:
  branch: v0.7.12-fix-extraction-string-content
  commit: null
  pr: null
  issue: null
implements: null
related_adrs: ["[[ADR-044-split-oversized-chat-history-files|ADR-044]]", "[[ADR-061-first-run-repair-notice-platform-specific-not-unified|ADR-061]]", "[[ADR-062-gemini-pb-project-scoping-fail-closed|ADR-062]]"]
related_lessons: []
related_docs: []
tags: [Architecture, chat-history, extraction, backups, cloud-sessions]
category: Architecture
---
## Context

GitHub issue #270: Claude chat extraction dropped every message the user typed as plain text (Claude Code stores a typed prompt as a plain string; the extractor read it one character at a time and found nothing). Restoring those prompts also let through records Claude Code writes itself, which the bug had been hiding by accident, and old saved days are missing the prompts and cannot heal on their own. Claude Code also rotates old session logs away, so a day rebuilt from the logs that remain can be shorter than the day already saved (one real day went from 111 assistant messages saved to 22 rebuilt). Separately, a Claude Code cloud session has no local log, so extraction run there produced nothing, and chat history is gitignored because raw chats can contain pasted secrets.

[ADR-061](ADR-061-first-run-repair-notice-platform-specific-not-unified.md) already decided that the first-run repair notice is Claude-specific and that Gemini gets a different notice; this ADR does not change that. [ADR-044](ADR-044-split-oversized-chat-history-files.md) decided how oversized days are split into a shared `{date}/` folder.

## Decision

1. **Backups of chat history live inside `chat-history/backups/`** as `<graph-name>-<YYYY-MM-DD-HHMMSS>/` (a plain `--rebuild` uses the label `rebuild`). `chat-history/` is already gitignored, so no separate ignore rule is needed. Because the folder is not dot-prefixed, every walker over `chat-history/` skips it: the extractors (`get_output_path`, the stale-file walk), the health check, the repair script, `kg_search`, the FTS index, the sensitive-data scan, `kg_extract` and `kg_compare_graphs`. The copy never contains `backups/` itself; only that graph's own backups are pruned, oldest by name, newest 5 kept, never the one just made.
2. **Repairing old output never shrinks a day and never touches a day it cannot verify.** `repair_chat_history.py` is scoped to one project (asked once, saved as `project_filter`; an unscoped run would mix other repos' chats), takes a verified backup first, and gives each saved day a verdict by comparing message ids: `current` (nothing to do), `rebuild` (a fresh extraction has everything saved, so replace), `merge` (some saved messages have no source log left, so add only the missing ones), `skip` (no source logs, no message markers, or a block without one: leave untouched and list). After every change it re-checks that no saved id is gone and restores the day from the backup if one is.
3. **A plain `--rebuild` takes a verified full backup first and refuses to run without one.** Afterwards it prints, per day, whether anything was lost (safe / lost N messages / can't verify). The check only reports: it never restores a day and never deletes the backup. `--restore-day DATE BACKUP CHAT` puts a day back and refuses a missing backup or BACKUP equal to CHAT.
4. **`kg_upgrade` runs once.** The `chat-history-refilter` category copies `chat-history/` into `chat-history/backups/` and writes `refilter_0712_done: "backed-up"`; it never repairs. The repair runs from the extract command (Step 0.5), which shows a notice and asks for the scope first. A brand-new install is stamped current so it never sees either.
5. **Cloud sessions are exported, never committed.** Run in a cloud session, the extract command uses the same options as a local run (`--project`, `--date`, `--after`, `--before`), asks for anything missing before reading, writes `{date}-claude-cloud-{export time}.md` files, and delivers them as a download (one `.md`, or a zip that mirrors `chat-history/`). Chat history stays gitignored and a cloud run never writes into the repo.
6. **Cloud files are separate and are never merged into local days.** One time-stamped file per export, so a repeat export is kept, not replaced. On the user's next normal local run, messages already saved in a local day, or kept by an earlier cloud export, are removed from the cloud files (a cloud container cannot see local files, so this runs locally). Local day files are only read.
7. **Local Claude day files are matched by exact name** (`YYYY-MM-DD-claude.md`, `-claude-part-NN.md`), never by the pattern `*-claude*.md`, so a `-claude-cloud` file is never mistaken for a local day.

## Rationale

- A silent bug can also be silently protecting you: the dropped prompts were hiding records that should never have been extracted. The classifier skips them by name and counts every skip, so a wrongly skipped prompt is visible.
- Rotated session logs make "rebuild everything" unsafe. Comparing message ids per day lets the repair use a rebuild only when it provably loses nothing, and fall back to adding only what is missing.
- A backup inside the already-ignored `chat-history/` needs no new ignore rule and travels with the history; a backup folder next to it (for example `knowledge/backups/`) is not ignored in this repo and could be committed with unredacted chat text.
- Warn-only reporting after `--rebuild` respects a command the user typed on purpose; automatic restore would undo it, and automatic deletion of the backup would remove the only copy for days that cannot be verified.
- Cloud sessions cannot be read by a script (no endpoint, and the event tools are not callable from a script), so the only workable path is a Claude step run in the cloud that saves event pages and calls ordinary, tested scripts.

## Alternatives rejected

- **Backups in `~/.kmgraph/backups/` or beside `chat-history/`:** away from the history they protect, or outside the ignored folder.
- **Auto-restore or auto-delete after `--rebuild`:** overrides an explicit user command, or removes the only copy.
- **Rebuilding every flagged day (the old Step 0.5 loop):** could shrink a day, and its calls exited 1 from Claude Code (no `--project`, no `--output-dir`). Legacy day files with no message markers are now listed as untouched instead.
- **An unscoped repair:** mixes other repositories' chats into a day (one real day: 77 ids scoped, 198 unscoped).
- **Merging cloud and local days into one file, or replacing a cloud file on a repeat export:** needs code that rewrites existing day files (where this subsystem's earlier bugs came from) and can silently lose messages from a narrower later export.
- **Committing chat history from a cloud run:** chat history is gitignored on purpose; raw chats can contain pasted secrets.

## Consequences

- A day whose logs have rotated away can only be repaired partly or not at all; those days are listed, never rewritten.
- Backups use disk space (about 67 MB per copy for this repository, up to 5 per label) inside the gitignored folder.
- A day's conversation can span a local file and one or more cloud files; search and recall read both.
- A plain `--rebuild` is slower and uses disk for its backup; a shell loop that rebuilds one date at a time makes one copy per call.
- Cloud export cannot be fully tested automatically: the Claude step that reads sessions inside a cloud session needs one manual run.

## Implementation References

- `core/scripts/extract_claude.py`, `check_extraction_health.py`, `repair_chat_history.py`, `chat_extractor_base.py`, `run_extraction.py`
- `core/scripts/extract_claude_cloud.py`, `dedupe_cloud_chat.py`, `package_cloud_chat.py`
- `mcp-server/src/tools/upgrade.ts` (`chat-history-refilter`), `mcp-server/src/utils.ts`, `tools/extract.ts`, `graph-compare.ts`
- `commands/kmg-extract-chat.md` (Step 0.5, cloud section), GitHub issue #270, [ENH-066](../enhancements/ENH-066/ENH-066-specification.md), the chat-extraction reliability saga (Attempt 010)
