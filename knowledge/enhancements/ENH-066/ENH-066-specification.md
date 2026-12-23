---
id: ENH-066
type: Enhancement
status: in-progress
status_category: started
github_issue: 272
branch: v0.7.12-fix-extraction-string-content
created: 2026-12-20
related_enhs: ["[[ENH-038-specification|ENH-038]]"]
related_adrs: ["[[ADR-044-split-oversized-chat-history-files|ADR-044]]", "[[ADR-061-first-run-repair-notice-platform-specific-not-unified|ADR-061]]", "[[ADR-062-gemini-pb-project-scoping-fail-closed|ADR-062]]"]
---

# ENH-066: Export Claude Code cloud sessions as downloadable chat files

**Local ID:** ENH-066 | **GitHub Issue:** [#272](https://github.com/technomensch/knowledge-graph/issues/272) | **Umbrella:** the chat-extraction reliability saga ([ENH-038](../ENH-038/ENH-038-specification.md))

**Status:** 🟢 In progress — built on branch `v0.7.12-fix-extraction-string-content`, commit 2 of the v0.7.12 PR
**Discovered:** 2026-12-20

## Summary

`/kmgraph:kmg-extract-chat` reads only `~/.claude/projects/**/*.jsonl` on the machine it runs on. A Claude Code cloud session has no such file, so extraction from the cloud produced nothing. This enhancement makes the command, when run inside a cloud session, read the user's cloud sessions with the cloud's own event tools and hand back the chat files as a download, with instructions for where to put them locally.

## Requirement (the user's words, 2026-12-20/21)

Running the extract command in a cloud session must generate the chat files to download (one `.md`, or a zip when there are several) and then tell the user where to put them locally. It uses the same options as a local run (`--project`, `--date`, `--after`, `--before`); if the user gives none, it asks before extracting and assumes nothing. Chat history stays gitignored, so a cloud run never commits it.

## What was verified (probes, 2026-12-21)

- A cloud session can read cloud sessions and Remote Control local sessions with `list_events`, `list_sessions` and `get_session`. A local CLI session could not read either.
- No scriptable fetch exists: no documented endpoint and no CLI command that exports a session.
- A cloud container has no local `.jsonl` for its own session.
- `CLAUDE_CODE_REMOTE_SESSION_ID` is set in a cloud container and unset in a local CLI session, even one under Remote Control.
- `list_events` returns `{"ccr": {"data": [...], "has_more": ..., "first_id": ..., "last_id": ...}}`, at most 100 events per call, paged by event id; it cannot start from a date. An event is `{"created_at": ..., "<kind>": {"uuid": ..., "internal_anthropic_catchall": {"message": ..., "timestamp": ..., "origin": ..., ...}}}` with `<kind>` one of `user`, `assistant`, `system`, `result`, `rate_limit_event`. The message time is `timestamp`; `created_at` is the ingest time and is the same for a replayed block.
- The event `uuid` equals the local record `uuid` (2 of 4 sampled ids matched exactly; the other 2 were outside the pages read).
- `list_sessions` has no project, repo or date filter; `get_session` returns the repo (`session_context.sources[0].git_repository.url`) for a cloud session and only the model for a Remote Control session.
- File delivery differs per environment: `SendUserFile` locally; a thread-reply attachment in the cloud session that was probed.
- A Remote Control session's cloud copy can start a few minutes after the real start.

## Design

1. **Converter** `core/scripts/extract_claude_cloud.py`: turns saved `list_events` pages into `{date}-claude-cloud-{export time}.md` files in the same layout as local files. Keeps typed human prompts and assistant text/thinking; skips tool results, subagent hand-backs, system, result and rate-limit events; applies the same wrapper rules as the local extractor and counts what it skips. Dates come from `timestamp`, never `created_at`.
2. **One file per export.** The name carries the export time (`YYYYMMDDHHMMSS`), so a repeat export of the same date is kept, never replaced. Cloud files are never merged into local days and no local day file is ever rewritten.
3. **Duplicate filter** `core/scripts/dedupe_cloud_chat.py`: on the user's next normal local run, removes from the cloud files every message already saved in a local day, or kept by an earlier cloud export (names sort oldest first). A container cannot see local files, so this runs locally. Idempotent; a hidden copy of any changed file is kept.
4. **Packager** `core/scripts/package_cloud_chat.py`: one file as-is, several as a zip that mirrors the `chat-history/` layout plus a README noting the text is unredacted and not encrypted.
5. **Command flow** (`commands/kmg-extract-chat.md`, "Cloud sessions"): detect the cloud, skip every local step, require `--project` and a date option and ask for what is missing, list matching sessions and confirm them, page the events, convert, package, deliver, and tell the user where to put the files and which local command to run next.
6. **`--rebuild` leaves other sources alone.** A rebuild used to rename the whole shared `{date}/` split folder aside, hiding Gemini, Codex and cloud parts. It now moves aside only this date's Claude parts when the folder is shared.

## Decisions

- Chat history is never committed from a cloud run (it stays gitignored; raw chats can contain pasted secrets).
- Cloud files are separate files, not merged into local days; source is in the file name like `-gemini.md` and `-codex.md`.
- Keep every export (one time-stamped file each); duplicates are removed on the next local run.
- Scope uses the same options as a local run and asks before extracting.
- Claude only; Gemini and Codex cloud sessions are out of scope.

## Open

- Whether the cloud tool returns raw JSON or a rendered view in every environment: one real page must be run through the converter before the command text ships (plan Task 10 Step 5).
- The Claude step that reads sessions inside a cloud session cannot be tested automatically; one manual run is required (Task 13 Step 7).
