---
hide_table_of_contents: true
displayed_sidebar: null
---

# Changelog

All notable changes to the Knowledge Plugin will be documented in this file.

## [Unreleased]

## [0.7.12] — 2026-12-22

### Added
- First-run repair for Claude chat history saved before this version (#270). `/kmgraph:kmg-extract-chat` Step 0.5 now runs one script, `repair_chat_history.py`, scoped to a project you confirm. It copies `chat-history/` into `chat-history/backups/` first and, per saved day, rebuilds only when nothing already saved would be lost, otherwise adds just the missing messages, and otherwise leaves the day alone and lists it. After every change it re-checks that no saved message is gone and restores the day from the backup if one is.
- `chat-history-refilter` category in `kg_upgrade`: copies `chat-history/` into `chat-history/backups/` and marks itself done, so it runs once and never reappears; the repair itself runs from `/kmgraph:kmg-extract-chat`.
- Cloud-session export (ENH-066): run inside a Claude Code cloud session, `/kmgraph:kmg-extract-chat` asks for the scope (`--project` and a date option; same options as a local run, and it asks before reading anything), reads your cloud sessions, and hands back the chat files as a download (one `.md`, or a zip that mirrors `chat-history/`) with instructions for where to put them. Cloud files are separate, time-stamped `YYYY-MM-DD-claude-cloud-<export time>.md` files, never merged into local days and never committed; the next normal local run removes from the cloud files any message already saved in a local day or an earlier export (your local days are only read). New scripts: `extract_claude_cloud.py`, `dedupe_cloud_chat.py`, `package_cloud_chat.py`. Project threads work too: your typed messages and the replies posted into a thread are kept, and the command also reads the project's thread list. Known gaps: multiple-choice questions Claude asks you (`AskUserQuestion`, and a thread's decision cards) and the option you picked are not exported, and neither are messages in the main project chat that don't start a thread. Cloud sessions from before about mid-July often carry no original timestamps, so their messages are skipped and counted (`no-id-or-time`) and those sessions export empty; your local files still hold those days.
- `check_extraction_health.py --day-safety OLD NEW` (rebuild / merge / current / skip for one day) and `--restore-day DATE BACKUP CHAT` (puts a day back from a backup, refusing a missing backup or BACKUP equal to CHAT).

### Changed
- A plain `--rebuild` now takes a verified full backup of `chat-history/` into `chat-history/backups/` first (newest 5 kept) and refuses to run if it cannot, then prints a per-day check against that backup (safe / lost N messages / can't verify). It never restores or deletes anything by itself.
- Records Claude Code writes itself (system notes, task notifications, compaction summaries, subagent prompts, shell output, slash commands run by a program) are skipped and counted in a `NOTE: skipped non-prompt user records` line, so a wrongly skipped prompt is never silent.
- `chat-history/backups/` is skipped by the extractor, the health check, search, the search index, the sensitive-data scan, `kg_extract` and `kg_compare_graphs`. Local Claude day files are matched by exact name (`YYYY-MM-DD-claude.md`, `-claude-part-NN.md`).
- A brand-new install is stamped as already current, so it never sees the repair notice or the `kg_upgrade` item.

### Fixed
- `--rebuild` no longer hides other sources' files: it used to move the whole shared `YYYY-MM-DD/` split folder aside, which also hid Gemini, Codex and cloud parts. When the folder holds anything besides this date's Claude parts, only the Claude parts are moved aside.
- Claude chat extraction dropped every message you typed as plain text (#270). Claude Code stores a typed prompt as a plain string; the extractor read it one character at a time and found nothing.
- A `"content": null` record no longer aborts the whole file.
- Incremental extraction no longer overwrites a day whose last message is longer than 10 KB, or whose 10 KB tail starts inside a multi-byte character; either one used to make it treat the file as new and drop saved messages.

## [0.7.11] — 2026-10-17

### Added
- `frontmatter-schema` category in `kg_upgrade` (ENH-062, #241): migrates relationship fields to a flat canonical schema in four separately approved steps — 1 underscore key spelling and string IDs, 2 unambiguous wikilinks, 3 flatten ADR/lesson `related:` maps, 4 `status_category`. Inspect-first (never writes), its own `confirmFrontmatterSchema` flag plus an explicit `frontmatterSteps` list (never covered by `confirmBackfix`), `.bak` copies, verify-before-write via the new `yaml` dependency, and a graph-level schema marker (`.kmgraph-frontmatter-schema`) with a schema floor.
- Relationship values are written as quoted wikilinks with the short ID as label (ENH-059): they render as links in Obsidian's Properties panel and create backlinks and graph edges; `tags:` are untouched; a link is only written when its target is unique in the graph.
- `status_category` stored field (backlog, pending, started, done, cancelled) derived from `status`, in `kg_capture` ADR output and via migration step 4.
- New `kmg-paperwork-audit` Step 7: flags issue/ENH pairs that reference the same file but declare no relationship. The scan runs inside the skill (no script, so it works in any project), scans the graph that `kg_resolve` returns, ignores common files, bare filenames and hub paths shared by more than 4 docs, groups the results by shared file when there are many, and warns that a dismissed pair is not remembered (the same pairs reappear until a relationship is declared).
- New read-only `kg_relationship_scan` MCP tool (ENH-062): the Step 7 relationship scan for platforms that do not run the skill. It scans the graph that `kg_resolve` returns and returns the flagged issue/ENH pairs as data (with the shared file and each note's relative path); `hubMax` (2 to 100, default 4) sets the hub limit, and it warns that a dismissed pair is not remembered. Unlike the skill it has no git-top-level fallback and does not port the skill's SIGPIPE bug on huge frontmatter; parity tests check it against the skill's bash.
- New relationship fields on newly created issue/ENH docs: `blocked_by`, `blocking`, `depends_on`, `related_to`.
- The `frontmatter-schema` migration copes with notes that predate the plugin: notes or fields it cannot convert (unusual `related:` shapes, a multi-line `status`) are left exactly as they are and listed under "needs your attention" instead of blocking the run; a plain `related:` list becomes `related_docs`; files with no frontmatter or CRLF line endings are counted as ignored; a field is left as it is when a real YAML parse disagrees with the tool's reading of it or when it has comments; and a safety check refuses any rewrite that changes the number of relationship entries or cuts an entry short (the same check runs during the dry run).

### Changed
- `github-issue` is now `github_issue` in new issue/ENH frontmatter (`kmg-start-issue-tracking`); both spellings are still read for one release.
- ADR frontmatter written by `kg_capture`: the nested `related:` map is replaced by flat `related_adrs`, `related_lessons`, `related_docs` lists (the legacy input shape is still accepted). ADR and lesson templates match.
- `kmg-paperwork-audit`: the report step is now Step 8.

### Fixed
- `scripts/validate-plugin.sh` (a manual pre-publish check) failed on a clean checkout: it scanned the whole repo, including the project's own notes, and four of its six rules no longer matched anything useful. It now checks only the tracked files that ship to users (not `knowledge/`) for two things, private project names and the maintainer's home path, and fails loudly if `git grep` itself errors. `docs/reference/hooks.md` no longer claims installers or commands call it (issue-62, #265).
- Dependency security updates (no code change, within the version ranges already allowed): the MCP server now reports no known vulnerabilities in its runtime dependencies (including critical ones in `proxy-addr` and the MCP SDK, now 1.32.1), and the server bundle is rebuilt. The docs toolchain lockfile is updated the same way. The MCP server's test tool moved from Jest 29 to Jest 30 (dev-only, never shipped; all tests unchanged), which clears a `braces` advisory in its test tooling. Six alerts remain open: `braces` and `sprintf-js` have no patched release anywhere yet, and `tinypool` and `postcss-selector-parser` are held back by Docusaurus's own dependency ranges (Docusaurus is already on its latest release).
- Docs home page: removed an invalid paragraph-inside-paragraph in the hero block (MDX wrapped a multi-line `<p>` a second time), which made the browser log six React hydration errors on every load. The page looks the same.

### Migration
- Run `kg_upgrade` (or `/kmgraph:kmg-upgrade`), review the dry run for `frontmatter-schema`, and approve steps one at a time. Nothing is applied without your approval.

## [0.7.10] — 2026-09-15

### Added
- `attempts/README.md` and `attempts/001-baseline/README.md` index pages in the `example-performance-saga` meta-issue scaffold (both `docs/examples/` and `core/examples/` trees) — Docusaurus doesn't auto-generate a landing page for a bare directory link, so these were dead links until now.

### Fixed
- Closes #170 (issue-13, fully resolved): three broken-link clusters fixed (examples/ `sample-` filename mismatch across 10 files, meta-issue scaffold depth/nonexistent-attempt/dead-directory bugs, and a third cluster found this release — a `docs/specs/` page linking into excluded `knowledge/` content, de-linked). `onBrokenLinks`/`onBrokenMarkdownLinks` flipped from `'warn'` to `'throw'` in `docusaurus.config.js` — verified live against a deliberately-broken fixture before landing. Scope note: this covers the Docusaurus `docs/` build only, not `commands/*.md` or other non-`docs/` content.
- Closes ENH-042 (release-doc-sync reconciliation): `kmg-update-doc.md`'s Excluded-ROADMAP line and `kmg-start-issue-tracking.md`'s Step 6.4 section now cross-reference each other's scope instead of silently disagreeing, with an explicit note that Step 6.4's only verifier (`kmg-execute-plan`'s prerequisite check) is Gemini/Antigravity-only. Seven stale `COMMAND-GUIDE.md`/`GETTING-STARTED`/`CONCEPTS.md`/`quickstart.md` references in `kmg-update-doc.md` corrected to their real post-ADR-027 paths. `CLAUDE.md`'s version-sync line now points at `knowledge/rules.md § Version Files` as the single authoritative checklist instead of a shorter duplicate.
- Five dead anchor fragments and one broken `ADR-005` reference (repointed to the real `ADR-002-example.md`) found and fixed in the `examples/lessons-learned/` scaffold content while fixing the link-target bug above.
- Broken anchors (~50 across 6 docs pages) fixed at the source and `onBrokenAnchors` flipped to `'throw'` alongside `onBrokenLinks`; `.github/workflows/docs.yml` now builds on pull requests (deploy still `push`-only) so a break is caught before merge. ADR-050 addendum and `scripts/pre-push-gate.sh` Gate 8 comments updated to match.
- `kmg-meta-issue`: `--add-attempt` / `--log-attempt` now also sync the meta-issue README's Timeline Summary table and `**Attempts:**` count, not just `implementation-log.md` (the root cause of the attempts drift found in the `example-performance-saga` scaffold); three sed bugs in the SOP example corrected. New ADR-072 (Meta-Issue Tracking Pattern) is the ADR `kmg-meta-issue.md` and ADR-035 had cited without it existing; their citations repaired. Hand-created attempt folders still drift silently — tracked as issue-60 (deferred).

## [0.7.9] — 2026-09-07

v0.7.8 was never cut as its own release (version files stayed at 0.7.7 while that branch's work landed on `main`) — this entry covers both v0.7.8's preflight/governance-tooling work and v0.7.9's upgrade-triggering work together.

### Added
- `/kmgraph:kmg-upgrade` — new standalone command, a thin dispatcher into the existing `kg_upgrade` inspector. Bypasses `/kmgraph:kmg-init`'s full "existing KG detection" wizard for the common case of just checking for pending upgrades. See ADR-055's Amendment (2026-09-06), Component A.
- Session-start upgrade nudges for Claude Code (`hooks-master.sh`) and Gemini CLI (new `core/scripts/gemini-upgrade-check.sh`, deployed by `/kmgraph:kmg-init`) — both compare the installed plugin version against the graph's recorded `lastAppliedVersion` with a shared `semver_compare`/`compareSemver` (numeric, never lexical — `0.6.20 > 0.6.9`, `0.10.0 > 0.9.0`) and print a one-line nudge toward `/kmgraph:kmg-upgrade` only when something is actually pending, avoiding an unconditional per-session tool call. Codex and Antigravity have no equivalent hook system and stay on their existing static-instruction fallback. See ADR-055's Amendment, Component B.
- Per-tool-call stale-process check inside the MCP server itself (`mcp-server/src/lib/staleProcessCheck.ts`, `staleProcessWarning.ts`, `installStaleProcessWarning.ts`) — closes `issue-32`: a session left open across an upgrade keeps serving old in-memory code indefinitely (Node doesn't hot-reload), with no signal to the user. Lazy, uncached, resolved on first real tool call (client identity isn't available until after the MCP `initialize` handshake, which happens after this wrapper installs) and memoized per-process afterward. Never self-restarts — warns via the tool response text, addressed to the human. See ADR-055's Amendment, Component C.
- Knowledge Governance content retrofit for already-seeded graphs (`kmg-upgrade-inspector.md` § j) — a graph whose `rules.md` has the `<!-- kmgraph-defaults -->` block but predates ADR-037's Knowledge Governance section gets offered an additive-only append, gated on the block being unambiguous (`SAFE_SINGLE_BLOCK`: exactly one opening marker, exactly one closing marker, correct order, no NUL bytes) before any write — never guesses which occurrence is real when a file has duplicate, orphaned, misordered, or binary-corrupted markers. See ADR-037.
- `pre-push-gate.sh` Gate 8 — advisory `npm run build` broken-link check, guarded on the target actually being a Docusaurus site (`docusaurus.config.js` present) so it no-ops in any consumer repo with this plugin installed. Closes #170 (issue-13, partially-implemented).
- `scripts/sync-plugin-cache.sh` — syncs `mcp-server/dist/`, `scripts/`, `hooks/hooks.json`, `skills/`, `commands/`, and `agents/` from the working tree into the installed plugin cache, resolving the live cache version dynamically. Wired to a local post-commit hook on `mcp-server/src/`/`scripts/`/`hooks/hooks.json` changes, with an `hooks-master.sh` mtime-staleness backup check for machines without the local hook. Closes #192 (issue-28).
- `kmg-paperwork-audit` Step 6 — CHANGELOG-entry-currency check: flags when `package.json`'s version has no matching CHANGELOG header and commits have landed since. Closes #188 (ENH-052).
- `kmg-meta-issue` attempt-loop workflow — recall-before-starting, atomic `--add-attempt`/`--log-attempt`, and a diminishing-returns explain: a test failing 2 consecutive review rounds gets a plain-English explanation instead of another silent retry. Closes #211 (ENH-056/058).

### Fixed
- Stale-process warning was merged into `content[0].text` instead of added as its own leading content block, corrupting the ~27 tool handlers whose `content[0]` is a `JSON.stringify` payload (`kg_upgrade`, `kg_search`, `kg_resolve`, `kg_version`, `kg_capture`, `kg_compare`, etc.) for the entire life of a stale process.
- `checkVersionMismatch`'s `version-update` item asserted an inverted claim ("Running vX > last applied vY") on a downgrade or local dev build; now direction-aware, with no bogus "run apply" call-to-action when there's nothing to apply.
- Gemini CLI upgrade-check hook deploy computed a bogus cache root (`dirname ""`) when `CLAUDE_PLUGIN_ROOT` was unset or the plugin was loaded from a non-cache path, silently deploying a hook that could never fire — now guarded, with a warning instead of a silent no-op.
- `core/templates/` → `core/default-templates/` stale references corrected across `CLAUDE.md`, `AGENTS.md`, `knowledge/rules.md`, `knowledge/me.md`, and 7 files under `core/`.
- `lastAppliedVersion` sentinel now auto-advances on a clean `inspect` (nothing else pending) when the installed version is genuinely ahead — previously `version-update` (inspect-only, never an `apply` category) could never clear on a graph with no other pending items. Forward-only; never on a downgrade or equal case.
- `tests/run-all-tests.sh` now registers `scripts/upgrade-check.test.sh` (the `semver_compare` regression guard) and `tests/test-e2e-verification.sh`, both previously never wired into the aggregate suite runner despite existing.
- `pre-push-gate.sh`'s hook timeout (90s) now exceeds Gate 8's internal build timeout (75s), so an external kill can no longer silently discard every other gate's output along with Gate 8's; Gate 8's broken-link count and kill-path (child-process cleanup, boundary timing) corrected.
- issue-38, issue-39, issue-8 closed as already-resolved-but-never-flipped; issue-41's worktree-guardrail scope narrowed to what ADR-067 doesn't already cover; issue-32 re-targeted off its stale `v0.7.0` branch reference; ENH-026's now-moot scope item struck.

### Removed
- `core/default-templates/concepts/rules.md` — orphaned duplicate of `core/default-templates/concepts/templates/project/rules.md`, superseded, zero live references.

## [0.7.7] — 2026-09-05

### Added
- `kmg-backfill` — new standalone command consolidating chat-history/lessons-learned/decisions extraction into one confirm-before-write flow. Replaces `kmg-update-graph`. See ADR-071.
- `kg_extract` MCP tool — cross-platform equivalent of `kmg-backfill`, for Codex/Gemini users without Claude Code subagent spawning. Read-only; never writes. Closes ENH-025.

### Removed
- `kmg-update-graph`, `kmg-sync-all`, `sync-all-agent` — confirmed-dead orchestration pipeline, inherited unmodified from an unrelated prior project, zero confirmed real-world use ([issue-37](knowledge/issues/issue-37/issue-37-description.md)). Superseded by `kmg-backfill`. See ADR-071.

### Fixed
- `kmg-init` Step 1.10's `sources[]` array now actually detects `knowledge/lessons-learned/` and `knowledge/decisions/`, and no longer silently skips the whole step when only those (plus chat-history) are present — previously never scanned despite `knowledge-extractor.md` documenting otherwise (real bug, found while validating ENH-034/035 in ADR-071).
- `mcp-server`'s new `kg_extract` tool hardened after independent review: `sourcePaths` are now validated to actually live under the resolved graph's `chat-history/`/`lessons-learned/`/`decisions/` directories (previously any readable path on disk could be echoed back), resolved via `realpathSync` so a symlink can't be used to escape that scope, against the graph root rather than the process cwd.
- Assorted dead `kmg-update-graph`/`kmg-sync-all`/`knowledge-reviewer` references left in live docs/skills after the initial removal pass, caught by two independent review rounds — see commit history on `v0.7.7-remove-stale-commands` for the full list.

## [0.7.6] — 2026-09-01

### Added
- Troubleshooting doc entry + process lesson documenting repo/folder-rename KG re-registration behavior — closes a docs-impact-scan gap for the duplicate-`graphId` reattach/repoint feature (commit `024c9031`, shipped v0.7.0 with no docs coverage at the time)
- Attribution README restored at this graph's root via `kg_upgrade`'s `missing-root-readme` category (ENH-064 backfix)

### Fixed
- `ADR-067-implementation-spec.md` status field corrected — was stale at "Ready for implementation" despite the core resolution model having shipped in v0.7.0; added a full per-section implementation-status audit verified against source, not just spec text
- Stale command references (`/kmgraph:update-graph` → `/kmgraph:kmg-update-graph`, `/kmgraph:recall` → `/kmgraph:kmg-recall`) and wikilink style synced in `entry-template.md`/`kg-category-index.md` scaffold templates — `kg_upgrade`'s `templates` category detects this drift but can't auto-fix it once a destination file has diverged, by design
- 17 stray handoff packages relocated from `./handoff-packages/` into `knowledge/handoffs/` (issue-56 backfix)

### Notes
- Filed impact/sequencing notes on ENH-030, ENH-051, and the source ADR-067 documenting what shipped and what remains as optional follow-up work (a KG remove/unregister command; deduping `cli.ts`/`kmg-init.md` path-computation logic, blocked on issue-41) — neither is required for ADR-067 to be considered shipped

## [0.7.5] — 2026-08-23

### Added

- **Attribution README scaffolded into every new knowledge graph, plus a `kg_upgrade` backfill for graphs created before this feature shipped.** A knowledge graph is plain Markdown with no attribution — someone who later finds the repo without the plugin installed has no way to know it's a KMGraph graph or how to connect. `kg_config_init`/the CLI's `runInit` now scaffold a `README.md` at the graph root explaining what KMGraph is and how to install it and run `/kmgraph:kmg-init` (neutral third-person voice, no per-file watermarking). Graphs registered before this shipped get the README via a new opt-in `kg_upgrade` category, `missing-root-readme` — non-destructive, never overwrites an existing `README.md`. Requires no `confirmBackfix`; purely additive. Closes #246, ENH-064.

## [0.7.4.2] — 2026-08-23

### Added

- **New opt-in `kg_upgrade` category `connect-unregistered-graph`** — registers an existing unregistered folder in place (no re-scaffold, no template writes) when `kg_config_init` refuses to scaffold over already-present, unregistered `decisions/`/`lessons-learned/` content and points you here instead, closing a circular dead end between the two tools. Reuses an orphaned `.kmgraph-id` marker's existing `graphId` when present (preserving continuity instead of minting a new identity); otherwise derives a unique name from the directory basename. Requires no `confirmBackfix` — it registers rather than repairs content. Not yet reachable from the `/kmgraph:kmg-init` wizard: run `kg_upgrade` with `apply: ["connect-unregistered-graph"]` directly (MCP or CLI). Closes #248, issue-57.

### Fixed

- **Every graph-registration path now shares one `resolveRegistrationGuard`.** The new `connect-unregistered-graph` path initially registered a folder without the shared home/root hard-block and broad-ancestor-warning check that `kg_config_init` and the CLI's `runInit` already ran before writing a registry entry — a monorepo root with an unrelated top-level `decisions/` folder could have been silently registered as a brand-new knowledge graph, with no hard-block and no warning. MCP-native init, CLI init, and the connect category now all call the identical guard; no path is exempted. Closes #248, issue-57.
- **`scaffoldGraphDirectory`'s template routing had drifted from the wizard's canonical routing** (`commands/kmg-init-shared/kmg-template-seed.md`): it was copying starter templates into live content directories (`concepts/`, `lessons-learned/`, `decisions/`, `sessions/`) instead of a dedicated `templates/` directory, was missing `entry-template.md` entirely, and was sourcing the wrong (longer) variants of `me.md`/`rules.md`/`triggers.md`. Rewritten file-by-file to match the wizard exactly, including the corrected directory list (`concepts`, `templates`, `lessons-learned`, `decisions`, `sessions`, `chat-history`, `tmp`). Closes #249, issue-58.
- **Scaffold-then-refuse file leak** — both `kg_config_init` and the CLI's `runInit` could write scaffold files to disk via `scaffoldGraphDirectory` before a marker-mismatch or unregistered-content check ran to potentially abort registration, leaving scaffold files behind in a folder the tool then refused to register. Both refusal checks now run ahead of the scaffold write on both the MCP-native and CLI init paths. Closes #249, issue-58.

## [0.7.4.1] — 2026-08-23

### Added

- **Numbering-collision detection gate for `ADR-NNN` / `ENH-NNN` / `issue-N` IDs** (`scripts/check-numbering-collision.sh`, wired into `scripts/pre-push-gate.sh` as Gate 7 — advisory-only, never blocks a push). Two contributors on different branches can independently claim the same next sequential ID; for ADRs specifically, git merges the two differently-slugged files cleanly with no conflict, so nothing surfaced the duplicate before. The detector normalizes padding (`ADR-14` and `ADR-014` are the same number 14) and exempts companion docs (`*-implementation-spec.md`) that legitimately share their parent ADR's number. Implements the mechanism resolved in ADR-067 § "Mechanism resolved 2026-08-23"; developer tooling for this source repo — `scripts/` is not distributed to consumer repos.
- **Explicit collision-fix script** (`scripts/fix-numbering-collision.sh`) — never auto-run from any hook. Renumbers the later-created ("loser") entry to the next free number via a git first-commit-date tie-break (ties reported honestly as arbitrary), renames inner files for `ENH`/`issue` directories to keep backlink resolution working, and rewrites only references provably unique to the loser (its boundary-anchored slug, for ADRs). Everything else — bare mentions, all `ENH`/`issue` references (no slug exists to disambiguate loser from winner), the renamed entry's own self-identity header, and references found in a report-only scan of `commands/`, `docs/`, `scripts/`, `mcp-server/`, `agents/`, `skills/`, `core/`, and `ROADMAP.md` — is reported under an `AMBIGUOUS` list for manual review, never guessed at. Companion docs sharing the collided number are flagged for manual ownership review.

### Changed

- **ADR-067 gained an as-built correction section** documenting where the shipped collision mechanism deliberately deviates from the original design (no repo-wide auto-rewrite, no self-identity rewrite, advisory-only detection distinct from the explicit fix script) and why each deviation was made — each traces to a corruption bug reproduced during review rather than a scope cut.

### Added

- **New `kg_upgrade` category `stale-fts5-index-format`** — offers an opt-in, non-destructive rebuild of a project-local search index still sitting at the pre-v0.7.4 name-only path (see the index-collision fix below). Fires only when an old-format file exists and no new-format one has been built yet, so it stops appearing as soon as it has been applied; never fires for the personal graph, which has always used a fixed singleton path. Applying it re-reads the graph's own markdown and writes a fresh index — nothing in the knowledge graph is modified, and the old index file is left in place to delete at your convenience. Requires no `confirmBackfix` (it touches no knowledge file, only the cache under `~/.kmgraph/index/`).
- **New `kg_upgrade` category `stale-handoff-packages-location`** — offers an opt-in migration of any `./handoff-packages/<date>/` folders left over from before issue-31's default-path fix (see below) into `knowledge/handoffs/<date>/`. Fires only when at least one such dated folder exists; never fires for the personal graph. Non-destructive: a file identical to one already at the destination is deduplicated, a file that genuinely differs is left untouched on both sides and reported for manual review, and a folder is only removed once it's fully empty. Requires no `confirmBackfix`.

### Changed

- **Project-local FTS5 index files moved from `~/.kmgraph/index/projects/<name>.db` to `~/.kmgraph/index/projects/<name>-<pathHash>.db`.** This is a user-visible location change affecting `kg_search`, `kg_fts5_status`, and `kg_fts5_rebuild`: an index built before v0.7.4 is no longer read, and searches fall back to a (correct, slower) linear scan until the index is rebuilt. Use the `stale-fts5-index-format` upgrade category above to migrate, or just run `kg_fts5_rebuild`. `kg_fts5_status` now reports the authoritative path for a graph — prefer asking it over reconstructing the filename by hand. The personal KG's path (`~/.kmgraph/index/personal.db`) is unchanged.
- **New `KG_INDEX_DIR` environment override** for the FTS5 index root, mirroring the existing `KG_CONFIG_PATH` precedent. Primarily a test-isolation mechanism — the Jest suite and `tests/test-mcp-tools.sh` now point it at a temp directory so runs stop writing into the real `~/.kmgraph/index/`.

### Fixed

- **`kg_search` could silently return another project's results — or none at all — when two knowledge graphs shared a `name`.** The project-local FTS5 index path was keyed on the graph's name alone and never on where the graph actually lived, so any file present at that name-keyed path was queried as if it belonged to the graph being searched, which also suppressed the correct linear-scan fallback for a never-indexed graph. The filename now includes a digest of the graph's real (`~`-expanded, symlink-resolved) path, so unrelated same-named graphs can no longer collide. `kg_fts5_status` was also reconstructing this path inline from an unexpanded `~/...` string, making its reported `db_path` both drift from what `kg_search`/`kg_fts5_rebuild` used and vary with the caller's working directory; it now shares one computation with them while keeping its read-only contract (it still creates no directories). The KG-name portion of the filename is additionally sanitized so a name containing path separators cannot escape `projects/`. Closes issue-55.
- **`kmg-start-issue-tracking.md` pointed at a dead `docs/issue-tracker.md` reference** — corrected to point at the real issue/ENH indexes (`knowledge/issues/README.md`, `knowledge/enhancements/README.md`). Closes issue-26.
- **`kmg-handoff` wrote to the stale pre-migration `./handoff-packages/` path and never generated a missing session summary** — Step 1's default output directory corrected to `knowledge/handoffs/YYYY-MM-DD/`, and the command now auto-invokes `session-summary-agent` when no summary exists for the day instead of shipping an incomplete package. Closes issue-30, issue-31. Any `./handoff-packages/<date>/` directories generated before this fix are left in place — gitignored, so `git status` never surfaced them — until you opt in via the new `stale-handoff-packages-location` upgrade category above. Closes issue-56.
- **Hook-injected instructions referenced `kmgraph:recall`, a skill name that doesn't exist** — replaced with the real `/kmgraph:kmg-recall` command across `scripts/pre-skill-rules-inject.sh` (4 sites) and `scripts/recommendation-gate.sh` (1 site), plus 6 same-class references in dotfiles outside the repo. Closes issue-36.

## [0.7.3] — 2026-08-20

### Changed

- **Prompt hardening pass on shipped instruction files** — four bare rule-word absolutes ("always"/"never"/"must") in `commands/`, `skills/`, and `agents/` rewritten as if-then statements, each selected because it had a demonstrated conflict, dead end, or overbroad scope (not a blanket sweep — destructive-action safety gates like "never auto-delete" or "never force-push" are untouched). Bash/shell-output suppression in three init/migration commands now allows showing raw output if the user asks (debugging path that didn't exist before). Agent-mechanics and internal-file-name disclosure wording harmonized across five sibling skills (`kmg-session-wrap`, `kmg-lesson-capture`, `kmg-rules-capture`, `kmg-doc-update-router`, `kmg-capture-router`) to the same "don't volunteer unprompted" pattern two of them already used. The session-summary Accumulated Narrative zone's append-only rule (in both the command doc and `session-summary-agent`, which actually performs the write) now has an explicit correction/redaction path for an explicit user request, instead of no path at all. See [ADR-069](knowledge/decisions/ADR-069-prompt-hardening-project-instruction-files.md); companion decision to the personal-KG `ADR-015` that ran the same audit over this maintainer's own `~/.kmgraph/` bundle.

## [0.7.2] — 2026-08-19

### Added

- **New `kg_upgrade` backfix category `plan-status-drift`** — repairs implementation plans in `knowledge/plans/` whose Safety Header `STATUS` field was frozen at "STOPPED" from creation and never updated, even after the plan was approved or fully implemented. Two reliability tiers: mirror drift between the canonical `knowledge/plans/` copy and its `~/.claude/plans/` mirror is auto-repaired one-direction, behind the shared consent gate below; inferring true status from branch-merge history is report-only and never auto-applied, regardless of how strong the evidence looks. Closes issue-49.
- **New `kg_upgrade` backfix category `diff-blank-reconstruction`** — repairs session-summary files left with a permanently blank "files changed" section by the `main`-hardcoding bug fixed below. Classifies each blank file as correctly-blank (default branch, not a gap), reconstructable from git history, or unresolvable (commit gone) — never fabricates a file list for the unresolvable case. Closes issue-47.
- **Retroactive repair tool for `kg_capture`'s filename/frontmatter corruption** (new `capture-corruption` backfix category) — cleans up files already written with a doubled filename/ADR-number prefix or a doubled `---` frontmatter block, both caused by the guard gaps fixed below. Closes issue-46.
- **Shared consent gate for destructive `kg_upgrade` backfixes** — every backfix category that rewrites existing files now goes through one `confirmBackfixCategory()` gate instead of a patchwork of ad-hoc or missing checks. `capture-corruption` previously applied unconditionally with no consent check at all; that gap, along with the newer categories above, is now closed.

### Changed

- **`kmg-create-adr` and `create-adr-agent` collapsed into one implementation.** The command used to independently reimplement ADR filename generation, frontmatter assembly, file write, index update, and commit — a second copy that had already drifted from the agent's own path (mismatched author/email nesting, `commit_short`, an `implements` field that was always null on the command side). The command now dispatches to the agent with no partial context payload, and a new regression script (`scripts/check-adr-command-dispatch.sh`) guards against the two reimplementations re-diverging. Closes issue-48.
- **Plan Safety Headers now track real lifecycle state** — `AWAITING APPROVAL` → `IN PROGRESS` → `COMPLETE`, written by `kmg-execute-plan` at the actual approval and completion transitions, replacing a single frozen "STOPPED" string every plan was born with and nothing ever rewrote afterward. Plan completion also now asks whether the fix needs a matching `kg_upgrade` category, closing the gap where a backfill-worthy bug fix could ship with no way for already-affected content to get repaired. Closes issue-49, issue-50.
- **`kg_upgrade`'s upgrade wizard can now reach every backfix category, not just the original 6.** `/kmgraph:kmg-init`'s routing logic inverted from a hardcoded allow-list to a deny-list, so `capture-corruption`, `config-location`, and any category added to `upgrade.ts` in the future are reachable through the wizard's normal "Apply all" and per-item flows instead of requiring an undocumented raw MCP tool call. Closes issue-51.

### Fixed

- **`git diff main...HEAD` no longer hardcodes `main` or goes silently blank pre-branch.** Session-summary, `kmg-docs-impact-scan`, and `kmg-update-issue-plan` now resolve the repo's actual default branch (local `main`, then `master`) and diff against its merge-base with HEAD, falling back to uncommitted/staged changes (which also catches new untracked files) when HEAD is still on the default branch. Previously, any repo whose default branch wasn't named `main` — or any session run before its first commit — silently reported "no files changed." Closes issue-47.
- **`kg_capture`'s frontmatter/filename guards had 4 real gaps**, closed in the same pass that hardened them against the corruption the repair tool above cleans up: a file already carrying doubled frontmatter got a second doubled block re-stacked instead of cleaned up; the guard could delete genuine prose if every line happened to start with a colon-prefixed word (e.g. "Note: deferred X."); an empty `---`/`---` pair leaked through unstripped, producing four fence lines in a row; and a caller sending an already-prefixed title reproduced the original doubled-filename bug outright, with no server-side check at all. `kg_capture` now rejects a pre-prefixed title with a validation error before writing — a real behavior change for any caller currently sending one. Closes issue-46.
- **Dependabot: `nanoid` and `dompurify` bumped to patched versions and bounded below their next major** (nanoid ≥3.3.18, <4.0.0; dompurify ≥3.4.13, <4.0.0) — both are docs-tooling-only (Docusaurus build) dependencies, not part of the shipped plugin runtime. `image-size`'s two open advisories have no patched release yet and are tracked, not fixed.
- **Stale `docs/plans/` references corrected to `knowledge/plans/` across the codebase**, closing two hooks that had been silently broken since the path moved: `plan-mirror.sh` never actually mirrored a plan write into the active project's KG, and `session-end-prompt.sh` never actually warned about unfinished mid-plan work at session end — both exited early against a directory that no longer exists in this repo. Also fixed along the way: `session-summary-agent` and `kmg-execute-plan` could report "no active plan found" with one genuinely in flight; `kmg-docs-impact-scan` was silently diffing filenames-only instead of full patches in two places; and a plan-completion ordering bug where the Safety Header could be rewritten to `COMPLETE` before the KG-capture follow-up question had actually been asked.

## [0.7.1.4] — 2026-08-13

### Fixed

- **Meta-issue "Attempts" paperwork drifted from actual attempts silently, confirmed 3x in one real instance** — the convention (README = terse index, `implementation-log.md` = chronological log, `attempts/NNN-*/` = full detail) was enforced only by prose, and the scaffold's own reminder to use `--add-attempt` had already failed twice before. Adds a new Step 5 to `kmg-paperwork-audit`: a mechanical folder↔log-header invariant check plus a README `## Attempts` entry size guardrail, both self-contained bash/awk since `scripts/pre-push-gate.sh` (where the skill previously said this kind of check belonged) isn't shipped to consumer repos. Confirmed against two live drift cases already present in this repo's own `knowledge/issues/` and a naming inconsistency in a third. Also tightens `core/default-templates/meta-issue/README.md` and `core/docs/META-ISSUE-GUIDE.md` to point at the atomic `--add-attempt`/`--log-attempt` commands instead of presenting folder-creation and log-update as independent steps. Closes #222, issue-45.

## [0.7.1.3] — 2026-08-12

### Changed

- **`kmg-update-profile` now has a mandatory explicit-approval gate before writing any profile file** — the old Step 4/5 let a session draft, self-review, and write without ever pausing for the user to actually say yes, so a profile change could land and only be reported after the fact. New Step 5 shows every file's full drafted content and requires an explicit affirmative reply before Step 6 writes anything; silence or a topic change no longer counts as approval. Matches the approval gate `rules-capture-agent` already had. A durable backstop rule was also added to `~/.kmgraph/rules.md` § Approval Gates, independent of any single skill firing correctly. Closes #219, ENH-060.
- **`kmg-extract-chat` now fails closed on unscoped extraction and attributes Claude sessions by `cwd`, not directory name.** Omitting `--project` used to silently merge chat-history sessions from every project on the machine into whatever repo's output the run happened to write to; it now refuses to run without either `--project=<name>` or a new `--confirm-unscoped` flag, for all four `--source` values (the failure mode is structural to every extractor's unscoped glob, not Claude-specific). Separately, a git worktree gets its own `~/.claude/projects/` directory (three incompatible naming conventions confirmed to coexist on real machines), so `--project=<repo-name>` silently merged main-checkout and worktree sessions together; it now proceeds (scope was explicitly given) but prints a composition breakdown attributed via each session's own `cwd` field. Extends [ADR-062](knowledge/decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md)'s existing Gemini-only fail-closed/never-silent principle to Claude, Gemini, and Codex. Closes #221, ENH-061.

## [0.7.1.2] — 2026-08-10

### Fixed

- **`handoff-file-tracing-gate.sh` still hard-blocked sessions inside a git worktree when the handoff package's own files (`handoff-packages/`, gitignored by design) were generated in a different checkout** — issue-43's worktree-aware `REPO_ROOT` is correct, but `git worktree add` never checks out gitignored content, so a package generated in the main checkout (or another worktree) structurally can't exist under a different worktree's own root, regardless of anchor correctness. Now derives a `PKG_ROOT` fallback from `STARTHERE_PATH` — the transcript's own absolute `Read` path for the file that was actually opened — instead of a fresh `git` call, which also covers cross-worktree reads for free. The fallback gates on whether the `REPO_ROOT`-anchored path was actually `Read` (not merely whether it exists on disk) — an independent code review caught that a file-existence gate false-blocks when two checkouts' `handoff-packages/<date>/` directories collide (routine, since both are date-derived) and a same-named decoy happens to exist at the wrong root. Regression tests added (gitignored-package fixture, a negative twin confirming the fallback doesn't mask a genuinely unopened file, and a decoy-file-on-disk case). Closes #217, issue-44.

## [0.7.1.1] — 2026-08-10

### Fixed

- **`handoff-file-tracing-gate.sh` still hard-blocked sessions run inside a git worktree** — issue-42's `REPO_ROOT` anchor preferred `CLAUDE_PROJECT_DIR`, which resolves to the *main* checkout in worktree sessions, so relative manifest paths were anchored where the in-worktree absolute `Read` paths could never match. Now resolves `REPO_ROOT` via `git -C <session-cwd> rev-parse --show-toplevel` (worktree-aware; session cwd taken from the hook's input JSON, not the hook process's cwd), with `CLAUDE_PROJECT_DIR` as fallback for non-git contexts only. Regression test added (fixture worktree, `CLAUDE_PROJECT_DIR` pointed at the main checkout). Closes #215, issue-43.

## [0.7.1] — 2026-08-06

### Fixed

- **`handoff-file-tracing-gate.sh` hard-blocked every session that read a handoff package**, even when every manifest file was genuinely opened — its exact-string match compared repo-root-relative manifest paths against always-absolute transcript `Read` paths, which can never match. Now anchors relative manifest paths at `REPO_ROOT` (same convention as `check-github-issue-sync.sh`/`pre-push-gate.sh`) before comparing. Regression in ADR-068's pilot mechanism, not a reopening of issue-33. Closes #213, issue-42.

## [0.7.0] — 2026-08-04

### Changed

- **ADR-067 resolved: the mutable `.active` KG-config pointer is gone, replaced by context-derived (cwd-based) resolution.** New `resolveGraph()` (`mcp-server/src/config.ts`) derives the working KG from the caller's cwd against the registry every time, instead of trusting a switchable pointer that could silently drift from the KGs actually on disk (nested-KG boundary detection and true-path-tie handling included). `kmg-switch`, `kg_config_switch`, and the `KG_MISMATCH` error path are retired — the whole class of "which KG am I even in" bugs that mechanism caused no longer has a codepath to trigger it. All ~50+ call sites across `commands/`, `agents/`, `skills/`, hook scripts, and `cli.ts` that read or wrote `.active`/`lastUsed` were migrated off it across several sweeps (including two independent Opus review passes that each found additional missed sites, e.g. `recall-agent`, `kg_fts5_rebuild`'s personal-scope path, `kg_search`'s cross-KG confirmation).
- **Registry schema gains a `status`/`graphId` lifecycle** (`pending`/`active`/`archived`/`deleted`) — every registered KG now has a minted `graphId` and a `.kmgraph-id` marker file, with duplicate-`graphId` detection (a manually copied/cloned KG folder) resolved via a four-answer prompt (reattach / new worktree / fork / decline) instead of silently colliding. A path-health classifier (parent-unreachable / content-missing / ok) gates auto-reactivation of archived entries.
- **Concurrency-safe config writer** — `writeConfig` is now crash-safe (temp file + fsync + atomic rename) and `updateConfig` merges disjoint concurrent writes instead of last-write-wins clobbering.
- **New interactivity discriminator** — `resolveInteractionMode()` plus a single `gate()`/`ask()` chokepoint now produce a structured `KMG_INPUT_REQUIRED` response for automated/CI callers instead of hanging on a prompt no one can answer; wired through every confirmation surface added by this release (first-time-repo activation, broad-ancestor registration, `scope:"user"`/`scope:"all"` confirmations, duplicate-`graphId` prompts).
- **New `kg_compare_graphs` MCP tool** — summarizes recency, recoverability, and worktree-fingerprint signals across candidate KGs to help a caller (human or automated) pick the right one.
- **New `kg_resolve` MCP tool** — standalone cwd-derived KG path lookup, reachable outside `kmg-init`.
- **`[personal]`/`[project]` marker syntax** — `kg_capture`/`kg_search` now accept an inline scope marker plus an ephemeral one-shot personal-scope session, alongside a `scope` param added to `kg_capture` and 5 other tools for consistency.
- **Migration path off the legacy config and `.active`** — `kg_upgrade` gains a new schema-reconciliation apply category that folds an existing legacy `~/.claude/kg-config.json` and any `.active` pointer into the new `status`/`graphId` schema, wired into `kmg-init` and covered by a new end-to-end migration integration test.
- **Dead `autoSwitch` hook mechanism retired** from upgrade tooling and docs — it had no live callers left once `.active`-driven switching was removed.
- **`gov-capture-routing` retired** (issue-18) — its indirection was redundant once commands could route `scope`/`targetKg` directly; ADR-034 marked superseded.
- **`cli.ts` and `kg_config_init`'s broad-ancestor-guard logic deduplicated into one shared implementation** (`resolveRegistrationGuard`/`findBroadAncestorWarning` in `mcp-server/src/tools/config.ts`, imported by `cli.ts`) — verified in source 2026-08-05. **Correction, 2026-08-05:** this entry originally also claimed "ENH-051 closed," conflating this real guard-logic dedup with ENH-051's actual, separate scope (path-*resolution* — computing a KG storage path from a location-type choice). That part was never built: `handleConfigInit` still requires `kgPath` as a caller-supplied input rather than computing one, and `kmg-init.md` still hand-maintains its own copy of the location-to-path logic (see `commands/kmg-init.md:1101`'s sync comment, unchanged). ENH-051 remains open — same status as the "Known gaps" entry for it under v0.6.20 below, which this entry should never have appeared to override.

### Fixed

- Multiple personal-scope gate gaps closed across independent review passes: `kg_check_sensitive`'s `kgPath` param could bypass the personal-scope gate; `kg_compare_graphs`'s gate only matched an exact root, not subdirectories; the broad-ancestor guard had a personal-exclusion gap; `kg_search` silently returned empty results for a KG with a missing path instead of surfacing the problem.
- A section-skip regression and a personal-scope hook-resolve bypass found and closed in the same review pass that closed out the branch. Closes the migration-completeness half of issue-41 (the worktree-registration-guardrails half — collision warnings, tree-identifying naming, merge-time conflict resolution — remains open; see issue-41 for details).

## [0.6.20] — 2026-07-18

### Changed
- **ADR-066 resolved: cowork KG mode retired, global-topic KG storage relocated.** Cowork mode no longer offered in new setups — real Claude Cowork has no plugin/slash-command extensibility, so it was never actually reachable through the product it targeted. Global-topic KGs (named, cross-project, not tied to any single repo) relocate from `~/.claude/knowledge-graphs/<name>/` to `~/.kmgraph/knowledge-graphs/<name>/`, no wrapper folder. `mcp-server/src/cli.ts` fixed first (its "home" option had no `<name>` subfolder, would have overlaid the personal KG) before being treated as authoritative; `cli.ts`'s `cowork` type purged from its own menu and from `config.ts`'s type enum, with new test coverage. `commands/kmg-init.md`'s wizard menu, path resolution, and git-strategy notes updated to match; `commands/kmg-list.md`/`commands/kmg-switch.md` example output updated. `fts5.ts`'s deprecated `getFTS5DbPath()` and `docs/`-as-content-root backward-compat read support removed as dead code.
- **Upgrade inspector now detects and offers to archive existing `~/.claude/cowork-knowledge/` content** (copy-only, original left in place — never silently dropped, per ADR-063) and detects legacy `~/.claude/knowledge-graphs/` for a one-time copy-forward to the new location, updating matching `kg-config.json` paths.
- **106-line folder-structure migration sweep** (independent Fable audit finding) — stale `docs/` KG-root references corrected to `knowledge/` across `core/docs/`, `core/README.md`, `core/examples/`, `skills/kmg-knowledge-graph-usage/references/command-workflows.md`, `docs/CONFIGURATION.md`, `docs/pillars/organizing/graph-configuration.md` and `multi-kg-workflows.md`, `docs/reference/command-guide.md`, `docs/demos/init.tape`, and `commands/kmg-switch.md`. Content-template paths corrected to the real current layout (`knowledge/templates/`) rather than a bare string swap — a naive replace would have reproduced the `knowledge/knowledge/` stray-directory bug ENH-022 already has cleanup tooling for. The `docs/knowledge-graph/` alternate-KG-root example removed entirely (confirmed stale, no longer supported).
- **`ROADMAP.md`/`INSTALL.md` reconciliation** — fixed a v0.6.18 status contradiction (header said "In Progress," table already said "Released"), renamed two future-feature path proposals to platform-neutral equivalents, and updated the `INSTALL.md:250` upgrade advisory to check both the legacy and current `kg-config.json` locations.

### Fixed
- **Opus review of this branch's own commits found a real write-safety gap**, fixed before merge: the new global-topic relocation's `kg-config.json` rewrite had no guard against a `jq` failure — a failed parse would have truncated the temp file to empty, then unconditionally overwritten a valid config with it, violating this same change's own stated ADR-063 safety rule. Now verifies `jq` succeeded and produced valid, non-empty JSON before writing; on any failure, leaves the original untouched. The same Opus pass then did a repo-wide audit for the same unguarded-write shape and found 3 more instances (`kmg-upgrade-inspector.md`'s config-field-defaults write and `kmgraph-defaults` block prepend, `kmg-init-personal-kg.md`'s `wiki_pass_complete` write) — all guarded the same way.
- A sync-comment claiming `kmg-init.md` and `cli.ts` had "the same three location choices, same resolved paths" was false (`cli.ts` has four choices with diverging defaults) — corrected to describe only what's actually kept in sync.
- **A second, independent adversarial review (Fable) of the full branch diff (`main...HEAD`) found 5 more issues**, all addressed: nonexistent nested template paths left behind by Task 6's sed sweep (`core/docs/WORKFLOWS.md` and others — same root-cause shape as the `knowledge/knowledge/` collision caught during Task 6 itself: the sweep swapped the root prefix but didn't re-verify subdirectory shape against ground truth), one surviving `docs/templates/...` reference in `core/docs/META-ISSUE-GUIDE.md:369` that falsified Task 6's "zero remaining" claim, plus additional smaller correctness findings.
- **issue-27 (resolved same session): `applyStrayKnowledgeDir` silently overwrote real KG content — not hypothetical, it actually happened.** While verifying the write-safety fixes above, running `kg_upgrade apply: ["stray-knowledge-dir"]` against this repo's own live KG (which had a genuine, long-standing stray `knowledge/knowledge/` nesting artifact) overwrote 5 real files in `knowledge/concepts/` (`patterns.md`, `architecture.md`, `concepts.md`, `gotchas.md`, `workflows.md`) with blank canonical templates — `patterns.md` alone lost 146 lines of real content down to a 42-line stub. The function checked whether a stray file matched the plugin's canonical template before merging, but never checked whether the destination already held different real content; `fs.copyFileSync` ran unconditionally once the source-side check passed, and the tool reported success with no indication anything was overwritten. Recovered in full via `git restore` — recoverable only because these were already-committed, tracked files; an uncommitted or gitignored KG would have lost the content permanently. Fixed: destination is now checked first — different content is skipped and reported for manual review, identical content removes the stray duplicate without touching the destination. A follow-up correction (9a4205d4) reverted an over-eager auto-delete path added during the first fix attempt — the tool must always report content conflicts for a human decision, never auto-resolve on its own judgment. Regression test `T-49` added in `upgrade.test.ts`; `tsc --noEmit` clean, **147/147 tests pass** (146 prior + 1 new).
- **Closed the last item the Opus write-safety audit had flagged but not yet fixed**: `kmg-init-personal-kg.md`'s wiki-link content write-back had no guard against a truncated write (e.g. process killed mid-`printf`). Since substitutions only ever add characters, a write that comes back meaningfully shorter than the original now signals truncation and is caught and skipped rather than trusted — verified against normal, simulated-truncation, and empty-output cases.
- Removed the stray `knowledge/knowledge/` directory itself from this repo's own KG (the pre-existing condition that made issue-27 reachable) and applied the directories/starter-relocation/templates migrations to this repo's own KG.

### Known gaps, tracked separately
- **ENH-051** — `kg_config_init`/`kg_scaffold` still can't compute a KG path from a location choice; `cli.ts` and `kmg-init.md` each hand-maintain their own copy, kept in sync by convention/comment, not structurally. ADR-066 named the eventual fix; never built.
- **issue-25** — no documented rule for which of two overlapping mechanisms (hand-written `ENH-NNN` spec vs. `/kmgraph:kmg-start-issue-tracking`) governs enhancement capture in this project.
- **issue-26** — `commands/kmg-start-issue-tracking.md` references `docs/issue-tracker.md`, which git history confirms never existed.
- **issue-28** — discovered while verifying issue-27's fix: a locally rebuilt `mcp-server/dist/` is not reflected in live `kg_*` tool calls, which resolve through the separate installed plugin-cache copy, not this repo. No integrated dev-loop mechanism exists yet; workaround is a direct stdio JSON-RPC call to the repo's own `dist/index.js` with `CLAUDE_PLUGIN_ROOT` unset. (A companion lesson was previously claimed here but was never actually captured — see the 2026-08-04 correction in `knowledge/issues/issue-28/implementation-log.md`.)

No GitHub issue closes with this release — ADR-066 was never filed as its own issue (only cross-referenced to #171 as out-of-scope-for-issue-14); referenced by ADR name in commits instead.

## [0.6.19] — 2026-07-16

### Fixed
- **`getProjectRoot()` KG_MISMATCH false positive for non-`/docs` KG content dirs** — generalized to strip any trailing path segment, not just `/docs`. Closes issue-10.
- **`kg-config.json` default location was Claude-only** (`~/.claude/`) — now defaults to platform-neutral `~/.kmgraph/`, with a non-destructive `kg_upgrade apply ["config-location"]` migration path for existing installs. `KG_CONFIG_PATH` env var override unchanged.
- **`mcp-server/package.json` version drift** — was `0.6.15` while `package.json`/`.claude-plugin/plugin.json` read `0.6.18`; synced.
- **Stale status labels across 11 ADR/ENH/ROADMAP/GitHub-issue entries** corrected to match already-shipped reality (see `knowledge/analysis/outstanding-items-inventory-2026-07-11.md`); new ROADMAP "Outstanding Action Items" section added to track everything the sweep found that isn't yet closed.
- **ENH specs missing GitHub-issue links** (issue-11) — scan-based structural invariant added: any `knowledge/issues/`/`knowledge/enhancements/` folder lacking a synced `github_issue` gets flagged, independent of which command created it (closes the bypass path that let ~18 ENH specs go untracked). See `knowledge/issues/issue-11/`.
- **`kg_config_switch`'s logic lived only inside the `server.tool()` callback**, so the existing test file reimplemented the switch logic inline instead of exercising the real handler — a bug in the actual code path could have gone undetected. Extracted `handleConfigSwitch()` in `mcp-server/src/tools/config.ts`, mirroring `handleUpgrade()`'s existing exported-handler pattern, and rewrote the tests to call it directly; `mcp-server/dist/` rebuilt to match.
- **ROADMAP.md version-history drift** — v0.3.0-beta/v0.3.1-beta shown "(Planned)" despite both shipping 2026-04-10 (with v0.3.2-beta missing entirely); 3 already-shipped v0.6.18 Post-Release Patches checkboxes left unchecked; v1.0.0's "Planned: Q2 2026" date already elapsed. Found and corrected via a recall sweep cross-checking ROADMAP claims against CHANGELOG.md and actual repo state, independent of the Batch A status-flip cleanup above.
- **`skills/kmg-execute-plan/SKILL.md` had no precondition stopping it from firing in Claude Code** (issue-12) — it was written as a Gemini/Antigravity-only drift guardrail, but competed with `superpowers:executing-plans`/`subagent-driven-development`, the mechanism plan files actually require via their own header. Added a platform-guard precondition that refuses to fire outside Gemini/Antigravity sessions and redirects to the correct skill instead. Discovered live during this branch's own plan execution.
- **`kg-config.json` write-path split-brain** (issue-14, GH #171) — 37 files across `commands/`, `agents/`, `scripts/`, `skills/`, `core/docs/`, `mcp-server/src/`, `INSTALL.md`, and `tests/README.md` still hardcoded the pre-migration `~/.claude/kg-config.json` path, silently writing to the wrong file while the MCP server read from `~/.kmgraph/`. Fixed across three severity tiers, all landed on this branch:
  - **HIGH — 6 command files with real config writes/reads** (`4c34ceb0`, `a413e519`, `4acd6ace`, `e187e4b4`, `fdd6f560`, `42b54f9d`, `43d8ea45`): each config-touching bash fence now resolves `${KG_CONFIG_PATH:-$HOME/.kmgraph/kg-config.json}` with a one-time legacy-seed guard, since these fences bypass the MCP server and each runs in its own shell process. Includes correcting `kmg-switch`'s mis-triage (it writes `.active`/`.lastUsed` — the most user-visible split-brain symptom) and a separate FTS5 stray-index cleanup in `kmg-init.md` (stopped moving a stray `.fts5.db` to a deprecated cache path the server no longer reads).
  - **MEDIUM — 5 hook scripts + the CLI display string** (`07258f07`, `14527889`): SessionStart/notification hooks had the right override mechanism but the wrong default; `cli.ts`'s status output and its compiled `dist/cli.js` bundle both corrected to match.
  - **LOW — remaining 24 read-only/prose references** (`e69937b5`, `ca5cd2e9`, `d41cd452`, `c5ee5125`): literal path swap across `commands/`, `agents/`, `core/docs/`, `skills/`, `INSTALL.md`, and `tests/README.md` (no seed guard needed — the MEDIUM-tier hooks already seed `~/.kmgraph` before any of these surfaces run).
  - Verified end-to-end: a 13-row operational acceptance-test matrix (init/switch/read/write/isolation/fresh-machine/un-migrated/override, both the MCP-tool and command/prompt surfaces) passed with zero writes to `~/.claude/kg-config.json` observed anywhere.
- **`kmg-list`/`kmg-status` cross-fence `CONFIG_PATH` orphan** (`632324e1`) — both commands defined `CONFIG_PATH` in one bash fence and referenced it in other fences that never redefined it; since each fence runs in a separate shell process, those later fences were silently operating on an unset variable (the same bug class as `kmg-switch` above). Found during post-implementation review of the issue-14 fix. Both now honor `KG_CONFIG_PATH` and are self-sufficient per fence.
- **Personal-KG FTS5 search index built in the wrong bucket** (issue-15, GH #172, `fb8bf665`) — `capture.ts`'s two `rebuildIndex()` call sites never passed the KG's registered type, so personal-KG captures always indexed into the project-local bucket; search then silently fell back to a correct-but-slower linear scan. Found incidentally while running issue-14's acceptance matrix; unrelated to the config-path fix. Both call sites now look up the KG's real type from config.
- **`kg_version` and the MCP handshake reported a stale hardcoded `0.3.10`** — both esbuild build scripts injected `__SERVER_VERSION__` as a literal string instead of deriving it from `package.json`, and `mcp-server/src/index.ts`'s `McpServer()` constructor hardcoded `version: "0.3.10"` directly, bypassing the define entirely. Both builds now inject `$npm_package_version`; `index.ts` uses the same `__SERVER_VERSION__`-with-fallback pattern as `version.ts`. `mcp-server` bumped `0.6.18` → `0.6.19` (source changed this release) and `dist/` rebuilt; verified both bundles bake `0.6.19` with zero `0.3.10` remaining.
- **45 broken docs-site links found via a full `npm run build`** (`c2b4ceab`) — 29 fixed across dead `GETTING-STARTED.md`/`WORKFLOWS.md`/`PERSONAL-V-PROJECT.md` references left over from the ADR-027 Diátaxis restructure, misc one-off broken relative paths (including several the original audit missed, caught by re-running the build rather than trusting a truncated baseline capture), and template pages using markdown links for illustrative placeholder text (converted to inline code so Docusaurus doesn't try to resolve them). Remaining 16 (`examples/lessons-learned/*` relative-path mismatch, `example-performance-saga` scaffold nav) deliberately deferred to a follow-up docs-only branch. See `knowledge/issues/issue-13/` (GH #170) for the separate finding that no automated tooling catches this class of regression.
- **`.gitignore` missing a pattern for issue/enhancement-parented plan mirrors** (`e3f00a08`) — plan-mirror files under `knowledge/issues/*/` and `knowledge/enhancements/*/` (per ADR-029 routing) showed up as untracked stray files, since the existing plans-are-local-only pattern only covered `knowledge/plans/`. Added a narrowed pattern requiring a literal `.cN` segment, verified via `git check-ignore` to match only the actual stray files and not any of the 6 currently-tracked `v{version}-plan.md` files.

## [0.6.18] — 2026-07-10

### Fixed

- **Hook scripts hardcoded `~/.claude/kg-config.json` with no sandboxing path, forcing test scripts to clobber the real global config in place** — `hooks-master.sh`, `session-end-prompt.sh`, `post-tool-lesson-check.sh`, `plan-mirror.sh`, and `notification-dispatch.sh` all resolved their config path via a literal `$HOME/.claude/kg-config.json` with no override. Because of this, `tests/test-hooks.sh` and `tests/test-stop-hook.sh` could only sandbox the SessionStart/Stop hooks under test by directly `cp`/`rm -f`-ing the user's real config file, protected only by a `trap cleanup EXIT` restore. Any non-graceful interruption (killed process, closed terminal) left the real file permanently overwritten with test-fixture data, silently — this happened to a real user's config on 2026-07-10. All five scripts now resolve their config path via `${KG_CONFIG_PATH:-$HOME/.claude/kg-config.json}`, matching the pattern the MCP server (`mcp-server/src/utils.ts`) already used; both test scripts (and four MCP test files carrying the same now-dead backup/restore pattern) were rewritten to sandbox via `KG_CONFIG_PATH` instead of touching the real file at all. Restores compliance with [ADR-012](knowledge/decisions/ADR-012-hook-security-model.md)'s existing hook security model. Closes #163.
- **Behavior change, surfaced explicitly (not silent):** hooks now honor the `KG_CONFIG_PATH` environment variable, matching the MCP server. Users who do not export `KG_CONFIG_PATH` see no change. Users who already export it (e.g. per `.claude/settings.local.json`) will now have all five lifecycle hooks resolve against that same path instead of the default `~/.claude/kg-config.json`.

### ⚠️ Data-loss advisory for pre-0.6.18 clones

If you cloned this repository before 0.6.18 and ran `tests/test-hooks.sh` or `tests/test-stop-hook.sh` locally (this bug has been live and unpatched on `main` since 2026-03-03 / 2026-04-29 respectively), and that run was ever interrupted (Ctrl-C, killed terminal, killed process), you may have silently lost your real KG registrations in `~/.claude/kg-config.json` with no error ever surfaced. Check for an unexpected lone `test-kg` entry with placeholder `2026-01-01T00:00:00.000Z` timestamps — if found, your real registrations were overwritten. Re-register via `/kmgraph:kmg-init`.

- **`--rebuild` could permanently destroy prior content on a split date, no backup** — `chat_extractor_base.py`'s `clear_split_subfolder` ran `shutil.rmtree` on a stale `{date}/` split subfolder *before* the fresh flat file was written; an interrupt between the two left neither the old content nor a complete new file. Replaced entirely with new `write_atomic()` (temp-file + `os.replace`, never a truncated target) and `backup_aside()` (rename to a timestamped, dot-hidden sibling, retention-capped at 3) helpers. The rebuild path now resolves its output path directly, writes atomically, and only backs stale content aside *after* the write is confirmed — never destroying it first.
- **Single `.backup` slot could be clobbered on a second interrupted run** — `extract_claude.py`'s overwrite branch used one fixed `.backup` filename; a second interrupted run destroyed the first good backup. Fixed by the same `backup_aside()` helper above: every backup gets a unique, collision-proof name, so consecutive reruns each get their own distinct backup.
- **Gemini's fail-closed `--project` scoping (ADR-062) could fail open for hex-named project values** — `_filter_project_dirs` computed its substring match before checking which directories were hash-named, so a hex `--project` filter (e.g. `26f8`) could substring-match a hash-named directory and leak its content — the exact leak ADR-062 exists to prevent. Also, an uppercase-hex hash directory that didn't substring-match was dropped with no skip notice. Fixed: hash-dir detection now runs first, unconditionally, before any substring match; `_HASH_DIR_RE` broadened to case-insensitive.
- **`.pb` content-dating (ENH-046) silently degraded to file mtime in three code paths** — dependency absent, decode raised, or decoded content was empty all fell back to unreliable mtime dating with only a `DEBUG:`-level log. Now surfaces a loud, counted warning in every case. Also, `_find_epoch_hint`'s `min()` heuristic was itself spoofable by a single stray in-range integer; bounded to reject candidates more than 7 days before the most recent one (real-data check on this machine found real session timestamp spans topped out at ~29 minutes, so this bound is generous, not strict).
- **`--rebuild` silently no-op'd for `--source gemini`/`codex`** — now warns explicitly, and notes for `--source all` that only the Claude portion rebuilds.
- Test gap closed: added a fixture and test step proving the leading-untimestamped backfill path (buffering untimestamped records until the first real date arrives) actually works, not just logic-correct-by-inspection.
- **Split-part filenames misrecognized against real historical data** — found via real-data dogfooding: 6 real chat-history dates already have split subfolders from an older extractor version, using a hyphenated, zero-padded naming (`-part-01.md`) that current code didn't recognize (assumed `-part1.md`). `get_output_path`'s routing still worked (wildcard-glob-based); `split_file_if_oversized` and `parse_seen_uuids` did not. Fixed by aligning current code to the real, historical format — also fixes a latent alphabetical-sort bug the unpadded scheme had past 9 parts. Real content on this machine has no case where a rebuild-safety proof against a real split date is currently possible (no surviving source logs for those dates), so this fix's live-data validation is limited to routing/parsing correctness, not a full rebuild round-trip — flagged in the saga meta-issue for revisiting once a real split occurs with source still available.
- New [ADR-063](knowledge/decisions/ADR-063-never-destroy-known-good-state-before-confirmed-write.md) records the write-safety principle behind the first two fixes above, shared with the kg-config-silent-overwrite fix found the same day in an unrelated subsystem. [ADR-062](knowledge/decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md) amended to record the fail-open regression and its closure.

### ⚠️ Data-loss advisory for pre-0.6.18 clones (chat-extraction)

If you ran `--rebuild` on a date that already had a split `YYYY-MM-DD/` subfolder, or ran it twice in a row, before this fix — and the process was interrupted either time — that date's prior content may have been permanently lost with no backup. There is no way to recover it retroactively; the fix is forward-looking. If a `--rebuild`'d date's output looks incomplete, re-extract it from source if the source logs still exist.

## [0.6.17] — 2026-07-10

### Fixed

- **Claude extractor misfiled multi-day sessions under their start date (ENH-047)** — `extract_claude_sessions()` derived a whole session file's date bucket from only its first timestamped message, so any session resumed across multiple calendar days (via `/clear` or context-compaction) had every later-day message misfiled under the start date — invisible to `--today`/`--date=` filters. Each message now derives its own date from its own timestamp; untimestamped messages carry forward the nearest preceding date, with leading untimestamped records buffered until the first real date is known. Verified against real project history: exact parity between independently-derived and extracted per-date message counts across a 3-week window, including 25 real multi-day session files.
- **Gemini extractor had no project-scoping (ENH-044)** — `extract_gemini.py` ignored `--project` entirely, silently merging unrelated projects' sessions into the active project's chat-history output. Added `project_filter` support mirroring the Claude extractor's existing pattern for `.json`/`.jsonl` sessions. A second real-data pass then found this didn't close the whole vector: `.pb` files and hash-named `~/.gemini/tmp/` directories carry no per-project signal at all, so they were still unscoped. Closed fail-closed — when `--project` is set, anything that can't be positively attributed to the requested project is excluded, with a visible skip notice (never silent), rather than risk leaking a foreign project's private conversation into this project's committed, searchable knowledge graph.
- **Codex extractor never dropped the incremental mtime-skip anti-pattern (ENH-045)** — the same "skip if output file modified within the last hour" bug already removed from the Claude extractor in v0.6.16 was never ported to Codex, so running `--incremental` twice within an hour silently did nothing even with new content available. Removed.
- **Gemini `.pb` sessions dated by file mtime instead of content (ENH-046)** — unreliable whenever a `.pb` archive is copied, moved, or restored from backup after the conversation happened. Added a heuristic scan for a plausible embedded timestamp in the decoded payload, preferred over file mtime when found.
- **Extractor rebuild mode (ENH-043)** — the v0.6.16 uuid-dedup fix could not retroactively repair chat-history files written by the pre-fix code (486 of 2,801 extractable subagent messages, 96% of them task-dispatch prompts, were missing across the project's full history — incremental dedup treats any uuid already on disk as permanently synced, so a normal re-run could never self-heal it). Added `--rebuild` to force a clean overwrite/flatten pass regardless of existing output state, then ran a one-time repair against every affected date (68 flagged, 9 recovered from a located backup, 42 permanently unrecoverable — no source data exists anywhere for dates before 2026-05-30).

## [0.6.16] — 2026-07-06

### Fixed

- **Extractor message loss and format-drift (ENH-038)** — `extract_claude.py` incremental mode dropped subagent messages timestamped earlier than a single cross-file `last_ts` cutoff; replaced with per-message `uuid` dedup (split-file-aware per ADR-044). Same-day multi-file sessions now flatten and sort into one chronological stream instead of per-file `## Session N` blocks. `extract_gemini.py` gains a new streaming `.jsonl` parser path for the post-2026-05-13 Antigravity/Gemini CLI session format (previous parser only read pre-05-13 single-object `.json` files, silently missing ~2 months of history).
- **Silent output-directory fallback (ENH-038)** — `chat_extractor_base.py` now raises `RuntimeError` instead of silently defaulting to the plugin's own install directory when `KG_OUTPUT_DIR` is unset.

### Added

- **Enhancements/Issues README indexes (ENH-037)** — `knowledge/enhancements/README.md` and `knowledge/issues/README.md` populated; matching starter templates added to `core/default-templates/enhancements/` and `core/default-templates/issues/` for fresh installs.

### Fixed (scripts)

- **Hardcoded personal rules-file split names (ENH-039)** — `hooks-master.sh`, `post-plan-validate-checklist.sh`, `pre-skill-rules-inject.sh`, `rules-size-check.sh` discover split rules filenames instead of assuming `plan-rules.md`/`governance-rules.md`.

## [0.6.15] — 2026-07-02

### Fixed

- **Init directory scaffold** — Fresh init now creates `concepts/` and `templates/` instead of legacy `knowledge/` subdirectory. `knowledge/knowledge/` no longer created on `knowledge/`-rooted KGs. `kg-category-index.md` deployed to `concepts/`; all content and starter templates deployed to `templates/`. Fixes ENH-031 Bug 2 + 4.
- **`triggers.md` scaffolded on init** — `kmg-directory-scaffold` now creates `triggers.md` with a `[ ! -f ]` idempotency guard. Fixes ENH-031 Bug 4.
- **Step 1.10 backfill source detection** — Backfill offer no longer gated on CLAUDE.md presence. Source detection now uses if/elif precedence (`knowledge/chat-history` vs `chat-history`, `knowledge/plans` vs `plans`) and standalone checks for `research/`, `specs/`, `README.md`, `CHANGELOG.md`. Matched paths passed as array to extractor. Fixes ENH-031 Bug 1.
- **CLAUDE.md creation offer** — When no CLAUDE.md exists at project root, init offers to create one with KMGraph platform preferences. Standalone `if [ ! -f ]` guard; gated on real user input (default Y); existing CLAUDE.md never touched. Fixes ENH-031 Bug 3.
- **Extractor approval gate scoped to init-backfill mode** — `knowledge-extractor` in init-backfill mode extracts candidates and returns them to coordinator without writing or waiting for approval. Update-graph mode retains full write pipeline. Fixes ENH-032.

### Changed

- **Concepts removed from top navbar** — Concepts is accessible via sidebar only. Top navbar: Getting Started, Commands, Configuration, GitHub, LinkedIn.

### Docs

- **Backfill troubleshooting guide** — New `## Troubleshooting` section in `docs/pillars/organizing/backfill.md` covers manual backfill recovery for all platforms (skipped init, no candidates found, mid-run failure).

## [0.6.14] — 2026-06-28

### Fixed

- **FTS5 and grep search miss `concepts/` directory** — `searchDirs` in `fts5.ts` and `search.ts` hardcoded a fixed list of subdirectories that did not include `concepts/`, added to the scaffold in v0.6.13. All files under `concepts/` were invisible to `kg_fts5_rebuild` and `/kmgraph:kmg-recall`. Fixed by indexing `concepts/` from `kgPath` directly (not `contentRoot`) so it works correctly on both flat and v0.2+ docs-layout KGs. Also aligned the grep fallback list in `search.ts` to mirror the FTS5 scanner (added `chat-history`).

## [0.6.13] — 2026-06-25

### Fixed

- **Broken navbar/footer links** — `/CONCEPTS` and `/COMMAND-GUIDE` have been 404 since `CONCEPTS.md` was deleted (`1897d5a1`) and `COMMAND-GUIDE.md` was moved to `docs/reference/command-guide.md` (`192590c2`). No fix pass updated `docusaurus.config.js`. Repaired by creating `docs/concepts/index.md` (new concepts landing page) and repointing both nav items. Also fixed 7 stale file-level references to the old paths in template docs.

## [0.6.12] — 2026-06-25

### Fixed

- **Homepage visual regression** — `docs/index.mdx` was replaced with a plain markdown table during readme.com prep (`170a9657`). The P1 restore (`a9e52262`) fixed 4 Tabs files but missed the homepage. Restored the full JSX layout: banner image, CSS value-cards grid, pillar cards with hover effects, `hide_title`/`hide_table_of_contents` frontmatter, and `home.module.css` import.
- **ENH/ADR/issue frontmatter stripped** — Commit `22972a33` ("strip frontmatter from agents, commands, and test fixtures") over-reached into `knowledge/`, removing structured YAML metadata from 155 files including 56 ADRs, 28 ENH specifications, and issue/handoff/analysis files. Restored from `22972a33~1`. The `git:` block (`branch`, `commit`, `pr`, `issue`) and `implements` field in ADR frontmatter are load-bearing and governed by ADR-042.
- **Template frontmatter stripped** — `knowledge/decisions/ADR-template.md` and `core/default-templates/decisions/ADR-template.md` (plus `lesson-template.md`, `doc-template.md`, `rules.md`, `me.md` templates) also stripped by `22972a33`. Restored full commented YAML schema with `[FUTURE-AUTO]`/`[MANUAL]` field annotations.

## [0.6.10] — 2026-06-22

### Fixed

- **Skills broken in Codex (all 15)** — All `SKILL.md` files were missing YAML frontmatter, causing Codex to reject them with `⚠ missing YAML frontmatter delimited by ---`. Added `name` + `description` frontmatter block to all 15 skills. Skills are now fully functional in Codex.
- **Stop hook POSIX incompatibility** — `session-end-prompt.sh` used two bash-only constructs (`[[` in EXIT trap, `&>` redirection) that fail when invoked under `sh`. Replaced with POSIX equivalents (`[`, `>/dev/null 2>&1`). Hook now passes `sh -n` and runs correctly under `sh`.

## [0.6.9] — 2026-06-21

### Fixed

- **Inspector starter-relocation path bug** — `kmg-upgrade-inspector` apply block wrote relocated starter templates to `{KG_PATH}/knowledge/templates/` (double-nested) instead of `{KG_PATH}/templates/`. On KGs whose root is itself a `knowledge/` directory (e.g. `tidal-docs`), this produced `knowledge/knowledge/templates/` and left `templates/` empty, causing `kg_upgrade` to re-report the starters as missing after relocation.
- **`rules-size-check.sh` missing executable bit** — script was stored as `100644` in git; corrected to `100755`.

### Internal

- Stop hook (`scripts/session-end-prompt.sh`) verified correct — no code change; regression test passes in both Claude Code and Codex contexts.

## [0.6.8] — 2026-06-21

### Security

- **hono HIGH vulnerability resolved** — `npm audit fix` in mcp-server patches hono path traversal, CORS, cookie, and header-handling CVEs. No functional changes. ts-jest incidentally bumped 29.4.6 → 29.4.11 (devDependency, not shipped). 19 moderate vulnerabilities (jest/ts-jest) remain; which require major version bumps, deferred to a future release.

## [0.6.0] — 2026-06-16

### Breaking Changes

**All skill and command names now use `kmg-` prefix.**

kmgraph skills and commands have been renamed with a `kmg-` prefix to ensure
collision-free invocation in Codex (which uses bare names without a plugin namespace)
and consistent naming across all supported platforms. See ADR-053.

**Claude Code:** `/kmgraph:recall` → `/kmgraph:kmg-recall`  
**Codex:** `recall` → `kmg-recall`

#### Migration: Search-and-Replace Guide

Update any personal rules, triggers, or config files that reference old skill/command names:

| Old | New |
|---|---|
| `kmgraph:adr-guide` | `kmgraph:kmg-adr-guide` |
| `kmgraph:brainstorm-recall` | `kmgraph:kmg-brainstorm-recall` |
| `kmgraph:capture-lesson` | `kmgraph:kmg-capture-lesson` |
| `kmgraph:capture-router` | `kmgraph:kmg-capture-router` |
| `kmgraph:check-sensitive` | `kmgraph:kmg-check-sensitive` |
| `kmgraph:config-sanitization` | `kmgraph:kmg-config-sanitization` |
| `kmgraph:create-adr` | `kmgraph:kmg-create-adr` |
| `kmgraph:create-doc` | `kmgraph:kmg-create-doc` |
| `kmgraph:doc-update-router` | `kmgraph:kmg-doc-update-router` |
| `kmgraph:docs-impact-scan` | `kmgraph:kmg-docs-impact-scan` |
| `kmgraph:extract-chat` | `kmgraph:kmg-extract-chat` |
| `kmgraph:gov-execute-plan` | `kmgraph:kmg-execute-plan` |
| `kmgraph:gov-plan-gate` | `kmgraph:kmg-plan-gate` |
| `kmgraph:handoff` | `kmgraph:kmg-handoff` |
| `kmgraph:help` | `kmgraph:kmg-help` |
| `kmgraph:init` | `kmgraph:kmg-init` |
| `kmgraph:init-personal-kg` | `kmgraph:kmg-init-personal-kg` |
| `kmgraph:kg-recall` | `kmgraph:kmg-auto-recall` |
| `kmgraph:knowledge-graph-usage` | `kmgraph:kmg-knowledge-graph-usage` |
| `kmgraph:lesson-capture` | `kmgraph:kmg-lesson-capture` |
| `kmgraph:link-issue` | `kmgraph:kmg-link-issue` |
| `kmgraph:list` | `kmgraph:kmg-list` |
| `kmgraph:meta-issue` | `kmgraph:kmg-meta-issue` |
| `kmgraph:migration` | `kmgraph:kmg-migration` |
| `kmgraph:recall` | `kmgraph:kmg-recall` |
| `kmgraph:rules-capture` | `kmgraph:kmg-rules-capture` |
| `kmgraph:session-summary` | `kmgraph:kmg-session-summary` |
| `kmgraph:session-wrap` | `kmgraph:kmg-session-wrap` |
| `kmgraph:setup-platform` | `kmgraph:kmg-setup-platform` |
| `kmgraph:sidebar-update` | `kmgraph:kmg-sidebar-update` |
| `kmgraph:start-issue-tracking` | `kmgraph:kmg-start-issue-tracking` |
| `kmgraph:status` | `kmgraph:kmg-status` |
| `kmgraph:stuck-work-escalation` | `kmgraph:kmg-stuck-work-escalation` |
| `kmgraph:switch` | `kmgraph:kmg-switch` |
| `kmgraph:sync-all` | `kmgraph:kmg-sync-all` |
| `kmgraph:update-doc` | `kmgraph:kmg-update-doc` |
| `kmgraph:update-graph` | `kmgraph:kmg-update-graph` |
| `kmgraph:update-issue-plan` | `kmgraph:kmg-update-issue-plan` |
| `kmgraph:update-profile` | `kmgraph:kmg-update-profile` |
| `kmgraph:init-shared:ai-model-tier-resolver` | `kmgraph:init-shared:kmg-ai-model-tier-resolver` |
| `kmgraph:init-shared:config-entry-write` | `kmgraph:init-shared:kmg-config-entry-write` |
| `kmgraph:init-shared:directory-scaffold` | `kmgraph:init-shared:kmg-directory-scaffold` |
| `kmgraph:init-shared:fts5-rebuild` | `kmgraph:init-shared:kmg-fts5-rebuild` |
| `kmgraph:init-shared:knowledge-file-migrator` | `kmgraph:init-shared:kmg-knowledge-file-migrator` |
| `kmgraph:init-shared:template-seed` | `kmgraph:init-shared:kmg-template-seed` |
| `kmgraph:init-shared:upgrade-inspector` | `kmgraph:init-shared:kmg-upgrade-inspector` |

**MCP tool names (`kg_*`) are unchanged.**

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).


## [Released]

## [0.6.7] — 2026-06-21

### Fixed
- **`applyTemplates()` ADR-040 guard** — Existing dest files are now checked before overwrite. If content differs from the distro source, the file is skipped and reported as "Skipped (user content): … (user content detected — manual review required)". If content is identical, the file is skipped silently. Previously, `applyTemplates()` called `fs.copyFileSync` unconditionally, overwriting user-modified READMEs (e.g., a 50-ADR `decisions/README.md`). Mirrors the guard already present in `applyStarterRelocation()`. Closes ENH-029 Bug 1.
- **Apply order enforced via `APPLY_ORDER` sort** — When `apply` contains both `starter-relocation` and `templates`, `starter-relocation` now always runs first regardless of the caller-supplied order. Previously, templates could run first and deploy starters to `templates/`, causing `applyStarterRelocation()` to find content-mismatched files and silently skip. Closes ENH-029 Bug 3.
- **CRLF normalization in content compare** — `applyTemplates()` now normalizes `\r\n` → `\n` before comparing src and dest. Prevents CRLF dest files (e.g., from Windows or `core.autocrlf`) from being falsely flagged as user content.
- **Inspect output order matches apply execution order** — `kg_upgrade` inspect now lists `starter-relocation` before `templates`, matching the enforced apply sequence.

---

## [0.6.6] — 2026-06-21

### Fixed
- **Mandatory STOP gate in `kmg-init` existing-KG branch** — Adds a visually prominent all-caps STOP block immediately after the existing-KG detection condition. Prevents LLMs from skipping the numbered menu and bypassing the upgrade-inspector under forward momentum. Closes ENH-028.
- **`kmg-init-personal-kg` parity** — Same STOP gate added to the personal-KG init command (ADR-053 parity requirement).

---

## [0.6.5] — 2026-06-21

### Changed
- **`kmg-init` wires directly into `kg_upgrade` inspect** — The upgrade wizard now calls the `kg_upgrade` MCP tool at the existing-KG detection step instead of running parallel checks in the init command itself. Eliminates the drift where init and `kg_upgrade` could disagree on what needed upgrading. Closes ENH-022 wiring scope.

---

## [0.6.4] — 2026-06-20

### Fixed
- **`kg_upgrade` apply categories fully implemented** — `applyTemplates()` now deploys all template files to correct destinations (`templates/` for starters and content templates, `concepts/` for index files). `applyStarterRelocation()` moves starter files from live dirs to `templates/`. `applyStrayKnowledgeDir()` merges the legacy `knowledge/knowledge/` subdir into `concepts/`. `checkDirectories()` / `applyDirectories()` detect and create all required subdirectories.

---

## [0.6.2] — 2026-06-17

### Fixed
- **`kg_upgrade` template mapping corrected** — `checkTemplates()` was mapping template files to `knowledge/` instead of `concepts/`. Fixed to use the correct post-ENH-022 destination path.

---

## [0.6.1] — 2026-06-17

### Fixed
- **Recommendation-gate hook: platform-aware output schema** — `recommendation-gate.sh` updated to emit `hookSpecificOutput` schema for Stop hooks, enabling platform-aware formatting on non-Claude platforms.

---

## [0.5.11] — 2026-06-14

### Security
- **mcp-server: esbuild HIGH vulnerability resolved** — `npm audit fix` upgrades esbuild to patched version. No functional changes; build output verified.

---

## [0.5.10.8] — 2026-06-14

### Fixed
- **`extract-chat` KG write guard (Step 0)** — Adds a pre-extraction alignment check that compares the active knowledge graph's project root against the current working directory. On mismatch, surfaces a stop-and-ask prompt (switch / proceed / cancel) before any `mkdir` or Python extraction runs. Guard is skipped when `--output-dir` or `--project` is present (explicit destination = unambiguous intent). Cross-platform: works on Claude, Gemini, and Codex. Closes the non-agent write path gap documented in ADR-019. Deferred to ENH-026: same guard for `sync-all`/`update-graph`, and bypass-proof enforcement in `run_extraction.py`.

---

## [0.5.10.7] — 2026-06-13

### Changed
- **`core/templates/` renamed to `core/default-templates/`** — Disambiguates the frozen distribution source from the live `knowledge/` directories it seeds. All internal consumers updated; live `knowledge/` directories untouched.
- **`core/default-templates/knowledge/` renamed to `core/default-templates/concepts/`** — Eliminates the `knowledge/knowledge/` deploy nesting that occurred when the inner subdir shared a name with the deploy target. All consumer refs updated (init, init-personal-kg, add-category, upgrade-inspector, MCP resources).
- **Starter templates deploy to `knowledge/templates/`** — `lesson-template.md`, `ADR-template.md`, `session-template.md`, and `entry-template.md` now seed to `knowledge/templates/` at init instead of into the live `lessons-learned/`, `decisions/`, and `sessions/` dirs (ADR-040). READMEs remain in their live dirs.

### Migration (existing installs)
Run `/kmgraph:init` (option 1 — Verify/upgrade). The upgrade inspector auto-detects and migrates:
- **`starter-relocation`** — Starters found in live dirs are moved to `knowledge/templates/` (archive-before-write).
- **`knowledge/knowledge/` merge** — If the old nested dir exists, unmodified files are merged into `knowledge/concepts/`; modified files are archived and flagged for manual review.

### Breaking Change
**Tier 3 manual installers only:** Two path updates required:
- `core/templates/<dir>/` → `core/default-templates/<dir>/`
- `core/default-templates/knowledge/` → `core/default-templates/concepts/`

Plugin/marketplace users (Tier 1/2) unaffected — these paths are internal to the plugin distribution.

Closes ENH-022.

---

## [0.5.10.6] — 2026-06-12

### Added
- **Codex CLI lifecycle hooks** — Delivers kmgraph hook suite to Codex CLI via `.codex-plugin/hooks/hooks.json` (auto-discovered by Codex plugin runtime). Hooks: `SessionStart` (hooks-master), `PostToolUse` shell (post-tool-lesson-check), `PreToolUse` shell (pre-push-gate), `UserPromptSubmit` (recommendation-gate), `Stop` (session-end-prompt). Requires Codex ≥ post-PR-19705 with `plugin_hooks` flag enabled; user must run `/hooks` to trust after install.

### Docs
- **INSTALL.md** — Added Node/PATH requirement note and hook trust-gate note under the Codex CLI section.

### Not delivered (pending Codex upstream fix)
- PostToolUse `Write|Edit`-matched hooks deferred pending [openai/codex#16732](https://github.com/openai/codex/issues/16732) — `apply_patch` does not emit PostToolUse events.

## [0.5.10.5] — 2026-06-12

### Added
- **extract-chat: Codex CLI chat history extraction** — New `--source codex` option extracts Codex CLI sessions from `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`
- Filters platform-injected context blocks (AGENTS.md, environment_context, permissions); retains only real user/assistant turns
- Per-session header includes `cwd` and `git.branch` from `session_meta`
- `--project` filter matches `session_meta.cwd` substring
- Not included in `--source all` yet — use `--source codex` explicitly until cross-platform date semantics validated
- Implements ENH-024

### Docs
- **Docs-Impact-Scan Guide** — New `docs/pillars/tailoring/docs-impact-scan.md` documents the 8-step pre-push workflow that scans git diffs, discovers affected documentation, and dispatches updates. Previously undocumented except in internal ADRs; now has dedicated user-facing guide. See ADR-052.

## [0.5.10.4] — 2026-06-12

### Fixed
- **MCP server: `kg_config_init` template path was one level too shallow** — All knowledge templates silently skipped on init. Path corrected from `core/templates/knowledge/` to `core/templates/knowledge/templates/`.
- **MCP server: stale `index.md` removed from knowledge template list** — File does not exist; prevented successful scaffold.
- **MCP server: root scaffold files never copied to KG root** — `me.md`, `rules.md`, `kg-index.md`, `triggers.md` were not copied to KG root; `kg-category-index.md` was not copied to `knowledge/` subdir
- **MCP server: `tmp/` directory missing from scaffold dirs array** — Directory structure incomplete on init.
- **Hooks: Stop hook (`session-end-prompt.sh`) now emits valid JSON on stdout** — Previous plain-text output caused `hook returned invalid stop hook JSON` error on every invocation when invoked via Codex CLI. Hook now emits `{"decision": "continue"}` via `trap EXIT` to satisfy Codex CLI Stop hook JSON contract.

## [0.5.10.3] — 2026-06-11

### Fixed
- **MCP server fails on marketplace install** — `mcp-server/dist/index.js` was a bare `tsc` output requiring `node_modules/` at runtime. Neither Claude Code nor Codex installs `node_modules/` (both clone from git). Every marketplace user hit `Cannot find module '@modelcontextprotocol/sdk/server/mcp.js'`. Fixed by bundling with esbuild into a self-contained `dist/index.js`: `@modelcontextprotocol/sdk` and `zod` inlined; `node-sqlite3-wasm` (WASM binary) externalized and committed alongside the bundle at `dist/node_modules/`. Launch paths in `plugin.json` and `mcp.json` unchanged. Closes #133.

## [0.5.10.2] — 2026-06-10

### Added
- **Codex CLI marketplace support** — Plugin now installable via `codex plugin marketplace add technomensch/knowledge-graph` + `codex plugin add kmgraph@knowledge-management-graph`. Three new files: `.codex-plugin/plugin.json` (manifest), `.codex-plugin/mcp.json` (MCP server config), `.agents/plugins/marketplace.json` (Codex marketplace registry). Existing `.claude-plugin/` structure untouched. Both platforms use `kmgraph@knowledge-management-graph` as the plugin ID.

### Fixed
- **shell-quote critical vulnerability** — `shell-quote <=1.8.3` (transitive via `@docusaurus/core` → `webpack-dev-server` → `launch-editor`) pinned to `>=1.8.4` via npm `overrides`. Closes Dependabot alert #63.

## [0.5.10.1] — 2026-06-09

### Changed
- **Session summary operational sections (ENH-002 partial)** — `/kmgraph:session-summary` now generates five structured sections on every run:
  - **Start-of-Session Reading (Required)** — gate listing active plan, ENH spec(s), modified files, and self-references to operational sections; omitted when nothing to read
  - **Current State** — branch, commit, uncommitted changes, in-progress work, active KG (renamed + expanded from `## Git Context`)
  - **Open Issues** — GitHub issues/PRs, active plans, pending decisions, deferred tasks (renamed + expanded from `## Open Items`)
  - **Session History** — thin references to last 3 sessions (new; no re-compilation)
  - **Session Findings** — errors/gaps/spec bugs from any command run this session; append+dedup within day; omitted from output when empty (new)
- **One-file-per-day enforcement** — Step 1.5 added to full-session path: checks for existing `YYYY-MM-DD-{branch-slug}.md` before Step 1; if found, opens in append mode. Filename unified across snapshot and full modes — root cause of duplicate-file-per-day symptom fixed.
- **Zone structure** — Session summaries now use three zones: Gate (Start-of-Session Reading), Operational Snapshot (overwrite each run), and Accumulated Narrative (append-only, timestamped). Zone dividers with `as-of {hash}` framing. YAML frontmatter adds `as_of_commit` and `last_updated` fields refreshed on every run. Contradiction/reversal tracking added to narrative append blocks.
- **Handoff package reduced** — SESSION-COMPILATION.md and OPEN-ISSUES.md removed from handoff output. START-HERE.md is now a thin pointer file: branch, commit, auto-detected `continues_from` link to today's session summary. Package now contains three files: DOCUMENTATION-MAP, ARCHITECTURE-SNAPSHOT, thin START-HERE.
- **`--skip-sessions` flag removed** — controlled SESSION-COMPILATION generation which no longer exists.
- **Stale path fixes in handoff** — All bare `decisions/` references corrected to `knowledge/decisions/`; all `lessons-learned/` to `knowledge/lessons-learned/`. Lessons count now excludes README/template/index files. Directory tree in ARCHITECTURE-SNAPSHOT updated to show actual structure.
- `knowledge/sessions/session-template.md` — replaced with zone-structured template
- `mcp-server` — hono override bumped `>=4.12.18` → `>=4.12.23` (Dependabot #129)

### Related
- ENH-002 (partial — snapshot gate items remain), ADR-051

## [0.5.10] — 2026-06-07

> **Release note**: v0.5.10 and v0.5.10.1 were developed on the same branch and co-released in [PR #131](https://github.com/technomensch/knowledge-graph/pull/131). No separate v0.5.10 PR was opened.

### Added
- **ENH-021:** Optional `continues_from` field added to handoff documents (START-HERE.md header block + session-style handoff YAML frontmatter). When set, the "What Was Completed" section collapses to a one-liner pointing at the paired session summary — eliminates duplicated "what was built" content at session end. Asymmetric one-way coupling: handoff → summary only; summary never references the handoff.
- **ADR-051:** Documents the session-summary/handoff asymmetric coupling decision — why not consolidate (lifecycle/tense/trigger conflicts), coupling direction, field location (handoff only), intended consumers (recall/FTS5/future resume), optionality.
- `commands/session-summary.md` — pairing guidance note added (if creating a handoff, point its `continues_from` here)

### Changed
- **ENH-017:** `start-issue-tracking` Step 1.2 version-impact prompt rewritten — bold labels, explicit "fix *or* enhancement" note for Patch, WIP append states no version is minted, pre-1.0 major/v1.0.0 guard added
- `docs/reference/command-guide.md` — `/kmgraph:handoff` entry updated with `continues_from` pairing tip
- `docs/GLOSSARY.md` — Session Summary entry updated with asymmetric coupling explanation

### Related
- ENH-017, ENH-021, ADR-051, ADR-026, ADR-049

## [0.5.9.3] — 2026-05-30

### Added
- **issue-8 Gate 1:** `scripts/plan-docs-xref-check.sh` — PostToolUse `Write|Edit` hook fires after plan file writes; checks for required `## Docs Impact` heading (ADR-013 constant); injects advisory `systemMessage` if absent; per-file-content-hash idempotency prevents re-injection on unchanged content
- **issue-8 Gate 2 + Gate 3:** `scripts/pre-push-gate.sh` — PreToolUse `Bash` hook fires on `git push`; Gate 2 checks version drift between `package.json` and `.claude-plugin/plugin.json`; Gate 3 checks for `docs-impact-scan` per-commit completion flag (`/tmp/kmgraph-docs-scan-<branch>-<sha>.flag`); output via `hookSpecificOutput.additionalContext`
- **issue-9:** `scripts/recommendation-gate.sh` — UserPromptSubmit hook detects inline recommendation-seeking prompts via ERE regex; injects recall/ADR-precheck/cascade/root-cause preamble sourced from `~/.kmgraph/triggers.md`; per-session PID debounce fires once per Claude Code process
- `skills/docs-impact-scan/SKILL.md` Step 8 extended — writes per-commit completion flag on scan completion (satisfies Gate 3 pre-push check)
- `knowledge/issues/issue-8/`, `knowledge/issues/issue-9/` — issue tracking dirs with spec, solution-approach, implementation-log
- **ADR-050:** Documents pre-push composite gate (Gates 2 + 3) and inline recommendation gate design, output contracts, debounce rationale, and ENH-016 fallback pattern
- "Before producing an inline recommendation" section added to `~/.kmgraph/triggers.md` and `core/templates/knowledge/triggers.md` (DRY source for recommendation-gate.sh)

### Changed
- `hooks/hooks.json` — three new hook entries: UserPromptSubmit (recommendation-gate.sh), PostToolUse Write|Edit (plan-docs-xref-check.sh), PreToolUse Bash (pre-push-gate.sh)
- **ADR-036** status: Proposed → Accepted; pre-push Gate 3 wiring documented; flag formula specified
- **ADR-013** — `## Docs Impact` heading pinned as the required constant; Gate 1 automation referenced
- **ADR-021** — wired Gate 1 and Gate 2 cross-references added; recommendation-gate.sh DRY sourcing noted

### Related
- ADR-013, ADR-021, ADR-036, ADR-050, issue-8, issue-9

## [0.5.9.2] — 2026-05-30

### Fixed
- **issue-5 (#124):** `start-issue-tracking` Step 5 now calls `gh issue create` (Step 5.0) before branch creation. Returned issue URL is parsed for the issue number, which is written back to spec frontmatter (`github-issue` field). Draft PR is updated to include `Closes #N`. Previously, `github-issue` was always `null` or `"TBD"` — every ENH and issue since `v0.0.5-alpha` was unsynced to GitHub.
- **issue-6 (#125):** `plan-rules.md` false "blocking gate" claim corrected — post-plan validation checklist hook is advisory only (PostToolUse cannot block in Claude Code). `scripts/post-plan-validate-checklist.sh` header updated to clarify advisory intent. Blocking enforcement deferred to v0.7.0 per ENH-015 Gap 2. (User-local `~/.kmgraph/plan-rules.md` fix only — no behavior change for marketplace users.)

### Related
- ADR-024, ADR-043, ADR-049, ENH-015, ENH-017

## [0.5.9.1] — 2026-05-28 (rev 2)

### Added
- `core/rules-registry/review-audit-protocol.md`: canonical rule source for post-plan/pre-push review governance — full protocol (4 steps), 5 decision options, cascade check stub, audit trail table format
- `core/templates/knowledge/templates/user/governance-rules.md`: genericized governance-rules template for distributed users (strips personal ENH refs)
- `knowledge/enhancements/ENH-020/`: spec for Preventive Cascade Template + Profile Ecosystem Docs (status: deferred; extends ENH-015)
- `scripts/rules-size-check.sh`: PostToolUse hook — fires after writing rules files; recommends split when >120 lines AND 2+ separable domains; weekly suppression via flag file
- ENH-016 line-count check in `scripts/hooks-master.sh`: SessionStart split recommendation for `~/.kmgraph/rules.md` exceeding threshold

### Changed
- `hooks/hooks.json`: post-plan-validate-checklist matcher extended from `Write` to `Write|Edit`; lesson-check matcher extended from `Write|Edit` to `Write|Edit|Bash`; new `rules-size-check.sh` PostToolUse hook added
- `scripts/post-plan-validate-checklist.sh`: added idempotency gate (session-scoped flag file per plan path) to suppress checklist spam on iterative edits
- `scripts/post-tool-lesson-check.sh`: Bash-tool path added — detects lesson signals in Bash output (requires 2+ of: bug/resolved/workaround); suppresses on `git commit`
- `scripts/pre-skill-rules-inject.sh`: review skill matchers added (`caveman:caveman-review`, `pr-review-toolkit:*`, `code-review`); Review Audit Protocol HARD BLOCK injected; review-specific trigger sections extracted from triggers.md
- ENH-016 status updated: Planned → In Progress
- ENH-015: added "Related ENHs / Known Gaps" section cross-referencing ENH-020

### Fixed
- `core/rules-registry/review-audit-protocol.md`, `core/templates/.../governance-rules.md`, `~/.kmgraph/governance-rules.md`, `scripts/pre-skill-rules-inject.sh`: HALT ambiguity — Step 4 was interpreted as stop-per-finding with bare "proceed?"; clarified to ONE halt after complete audit trail; decision blocks now require finding description, severity, recommended action, and decision options

### Knowledge Graph
- issue-7: Bash permission prompt UX bug tracked — solution designed for v0.7.0 (`knowledge/issues/issue-7/`)
- ADR-049: Review Audit Protocol — Post-Plan/Pre-Push Review Governance (Accepted; branch updated to `v0.5.9.1-review-audit-protocol`)
- ENH-019 spec committed (deferred, no implementation in this release)

## [0.5.9] — 2026-05-27

### Added
- `brainstorm-recall` skill: invokes kmgraph:recall skill (via Skill tool) before any recommendation; presents results under "Prior Art" heading; fires before `adr-guide`
- `gov-execute-plan` in-plan cascade gate: prompts plan-task review when a new ADR was captured this session, before execution begins
- `core/rules-registry/recall-in-planning.md`: canonical recall-in-planning rule text (single source of truth for all deployment surfaces)
- `core/templates/decisions/ADR-template.md`: `search_aliases` frontmatter field + `## Open Questions` section
- `scripts/post-plan-validate-checklist.sh`: PostToolUse:Write advisory hook that outputs a post-plan validation checklist after any `plans/*.md` write
- `hooks/hooks.json`: PostToolUse:Write hook wired to `post-plan-validate-checklist.sh`

### Changed
- `adr-guide`: added supersede-vs-net-new check, project-wide cascade step (Step 4a), and in-plan cascade advisory (Step 4b)
- `pre-skill-rules-inject.sh`: split brainstorming into dedicated skill-type branch; added Brainstorm Recall HARD BLOCK; added fallback vars for non-split rules files
- `pre-skill-rules-inject.sh` planning branch: requires recall (two queries) before any plan-writing; Active KG Context block surfaces recent ADRs/ENHs; plan-file embedded-rules block for remote-session compatibility; recall miss logged to `/tmp/kmgraph-recall-miss-*.log`; now also injects Ad-Hoc Plan Updates and Execution/Gating sections from `~/.kmgraph/plan-rules.md`
- `superpowers:writing-plans` SKILL.md (plugin cache): added Plan Recall HARD BLOCK to enforce recall before plan writing in remote-session contexts
- `skills/kg-recall/SKILL.md`: corrected dispatch description (was: direct to recall-agent; now: via gov-capture-routing → recall-agent); added platform degradation path for non-Claude environments; added compliance-failure clause
- `core/rules-registry/`: new canonical rule text registry; deployment surfaces source from here
- `core/templates/knowledge/templates/project/rules.md` + `user/rules.md`: seeded with "Recall in Plan Mode" rule
- `~/.kmgraph/plan-rules.md`: "Recall in Plan Mode" rule added
- `skills/session-wrap/SKILL.md`: added Open Items scan (aggregates Open Questions from session ADRs/ENHs)
- `hooks-master.sh`: staleness check now passes label argument and guards against non-existent split rule files
- `knowledge/rules.md`: added kmgraph-specific docs page list under User-Facing Docs Updates
- Plan template: added required "Docs Updates (Grouped)" section
- `agents/session-documenter.md`: added Relay Contract block requiring draft content be displayed verbatim before save/edit/cancel options
- `mcp-server/src/tools/fts5.ts`: added `chat-history` to `searchDirs` so chat exports are indexed and searchable via `kg_search`
- `commands/start-issue-tracking.md`: added semver examples to version-impact question for clarity

## [0.5.8] — 2026-05-25

### Fixed
- `pre-skill-rules-inject.sh` now reads the active project's `knowledge/rules.md` via `$CLAUDE_PROJECT_DIR` and injects its `### Plan File Location` and `### Plan File Routing` sections. Previously only the global `~/.kmgraph/rules.md` was injected, so project-specific naming conventions (e.g. career-prism's `v{ver}-{description}.md`) never reached the model.
- Promoted the mirror-copy step and the project plan-naming convention from soft advisory text into a dedicated `--- Plan File Routing & Mirror Copy (HARD BLOCK — supersedes skill) ---` block, structurally identical to the working `Execution Handoff Override`. The model now obeys both rules as reliably as it obeys the existing block.
- Restored v0.5.7 hook contents to the canonical `scripts/pre-skill-rules-inject.sh` and added `scripts/stop-plan-gate.sh` to the repo. The v0.5.7 commits never reached `main`; the CHANGELOG entry shipped but the code did not. New installs of v0.5.8 are the first to actually receive both fixes.
- Dispatcher commands (`session-summary`, `capture-lesson`, `create-adr`) now relay subagent draft content in the main-thread response before prompting save/edit/cancel.
- Fixed MEMORY.md cascade (ENH-014): `rules-capture-agent` was routing all behavioral captures to MEMORY.md instead of profile files (`~/.kmgraph/rules.md`, `~/.kmgraph/me.md`, `knowledge/rules.md`, `knowledge/me.md`). SessionStart hook no longer checks MEMORY.md staleness; cross-platform sync prompt now fires on profile file edits instead of MEMORY.md edits. Phantom `archive-memory`/`restore-memory` command references removed from help, docs, and skills. Marketplace description updated.

### Added
- `tests/test-pre-skill-rules-inject.sh` — 9-test suite covering project-rules extraction, HARD BLOCK structure, scoped capture, and `CLAUDE_PROJECT_DIR` fallbacks

## [0.5.7.1] — 2026-05-13

### Fixed
- Resolved 16 Dependabot alerts (HIGH + medium severity) via npm `overrides` in root `package.json` and `mcp-server/package.json`. All vulnerabilities are in transitive dependencies; no direct dependency versions changed.
  - Root: added `fast-uri >=3.1.2`, `@babel/plugin-transform-modules-systemjs >=7.29.4`, `mermaid >=11.15.0`, `uuid >=11.1.1`
  - mcp-server: bumped `hono >=4.12.12` → `>=4.12.18`, added `fast-uri >=3.1.2`, `ip-address >=10.1.1`
- Fixed version drift in `mcp-server/src/index.ts`: hardcoded `"0.3.6-beta"` corrected to `"0.3.10"` to match `mcp-server/package.json`.

Closes #38, #39, #40, #41, #42, #43, #44, #45, #46, #47, #48, #49, #50, #51, #52, #53

## [0.5.7] — 2026-05-05

### Fixed
- `superpowers:writing-plans` and `superpowers:brainstorming` no longer offer "Which approach?" execution options after saving a plan — PreToolUse hook now injects an Execution Handoff Override block that hard-blocks that prompt
- `superpowers:executing-plans` and `superpowers:finishing-a-development-branch` no longer auto-push or open PRs without explicit user approval — PR Gate Override block added to hook injection
- Added Stop hook safety net (`stop-plan-gate.sh`) that re-injects the approval gate reminder at turn end when a plan was just written
- Deleted dead shadow skills (`~/.claude/skills/writing-plans.md`, `~/.claude/skills/gov-plan-gate.md`) — personal-directory skills cannot override plugin-namespaced skills in Claude Code
- `sync-all-agent`: removed MEMORY.md size check (Step 2.5) and sync protocol (Step 3); replaced with governance signal status check
- `knowledge-graph-usage` skill: updated sync-all description to reflect governance signal model

### Added
- `skills/gov-plan-gate/SKILL.md` promoted to kmgraph plugin — appears as `kmgraph:gov-plan-gate` in the available-skills index, covering both planning and execution gate types
- Amended ADR-004 with v2 fix documentation (root cause analysis of prior failed fix + lesson learned)

## [0.5.6] — 2026-05-05

### Changed
- `update-graph` (knowledge-extractor Step 8): removed MEMORY.md write logic; governance-worthy content now emits a plain-language flag in output only — no file writes
- `rules-capture` skill: added trigger pairing check after rule write — phase-specific rules prompt user in plain language; unconditional rules skip silently
- `session-wrap` skill: replaced technical file-name language in governance signal with plain-language prompts; added second signal for sessions where governance was flagged but no rules were captured
- `sync-all`, `update-doc`, `status`, `init`: audited and removed stale governance-role MEMORY.md references

### Fixed
- Pinned `handlebars >=4.7.9` via overrides to resolve CVE-2026-33937 (Docusaurus build-chain dependency)

### Added
- ADR-048: documents governance capture routing decision (update-graph → session-wrap as action point)

## [0.5.5] — 2026-04-29

### Fixed
- Stop hook session flag now keyed on `{kg-name}-{date}` instead of `{PPID}-{date}`. The previous scheme produced ~150 stale `/tmp` flag files per session and the dedup check never matched.

## [0.5.4] — 2026-04-28

### Added
- SessionStart hook now injects the routing layer (`me.md` and `triggers.md`, both
  personal and project scopes) into session context automatically. Workflow phase
  triggers fire reliably after compaction; specific rule sections load on demand
  via trigger pointers. `rules.md` files are NOT auto-injected — they load on
  demand by anchor reference, so rules can grow without paying a permanent
  context tax.

### Docs
- `me-and-rules` guide rewritten with Project/Personal tabbed sections, third-person voice,
  and Docusaurus-native tab components
- `tier-resolver` extracted to dedicated reference page; wired into sidebar
- COMMAND-GUIDE: all MkDocs tab syntax replaced with Docusaurus components
- STYLE-GUIDE: added section 4g — how-to guide pattern (Goal / Prerequisites / Steps / Verify)

### Security
- Docusaurus upgraded 3.9.2 → 3.10.0
- `serialize-javascript` forced to >=7.0.5 via npm override (HIGH: RCE via RegExp/Date)
- `dompurify` forced to >=3.4.0 via npm override (moderate: FORBID_TAGS/template bypass)
- mcp-server: `hono` and `@hono/node-server` updated to patched versions (2 moderate → 0)
- Remaining known issue: `uuid <14.0.0` (moderate, 22 Dependabot alerts) — awaiting uuid@14 upstream release; not exploitable in this context (mermaid/sockjs do not pass caller-controlled buffers)

## v0.5.3 (2026-04-23)

### Added

- **`extract-chat` large-day auto-split** — Days with exports exceeding 900 KB or 30,000 lines are automatically split into `YYYY-MM-DD/` subfolders (e.g., `chat-history/2026-04-23/part-1.md`). Prevents Obsidian from refusing to open oversized daily files. Part boundaries respect message boundaries.
- **`update-profile` skill** — New auto-triggered skill for guided updates to user profile files (`me.md`) (ADR-045).
- **`update-doc` Tier 1 continuation prompt (Step 7b)** — After completing a `--user-facing` update on any Tier 1 doc, the command now prompts to continue with remaining Tier 1 files, preventing README.md and CHANGELOG.md from being skipped when individual files are targeted.

### Fixed

- **`create-adr` and `capture-lesson` KG-mismatch guardrails** — Both commands now detect and block writes when the active KG does not match the current working directory.

### Changed

- **`knowledge/rules.md` doc-sync gate** — Added rule requiring `/kmgraph:update-doc --user-facing` before push or merge when user-facing docs have changed.

---

## v0.5.2-beta (2026-04-21)

### Added

- **Shared `ai-model-tier-resolver` module** — `commands/init-shared/ai-model-tier-resolver.md` is the single source of truth for all tier resolution logic (Steps R-1 through R-4). Eliminates 4-way duplication across dispatchers.
- **Backwards-compat alias map (S4)** — Legacy model names (Haiku, Sonnet, Opus, Gemini Flash/Pro/Ultra) resolve to tier labels with a once-per-session deprecation warning. Aliases sunset in v0.7.0.
- **Validation gate (S5)** — Step R-4 warns on suspicious model ID values at dispatcher resolution time only; never fires from file scanning. Continues rather than halts.
- **Project-level model overrides in `me.md`** — A `platforms[]` block can now be added to `knowledge/me.md` to override which AI models are used for this project, independent of personal defaults in `~/.kmgraph/me.md`.
- **`create-adr` now records where and when decisions were implemented** — The wizard automatically captures the commit and subject line at the time the ADR is created, giving every accepted decision a traceable link back to the implementation. For design-first ADRs (not yet implemented), the wizard adds a back-fill reminder to the ADR.

### Fixed

- **ADR-041 numbering collision** — Resolved cross-branch numbering conflict: pretooluse-hook ADR renumbered to ADR-043; tier-abstraction retains ADR-041.

### Changed

- **4 dispatchers refactored** — `session-summary`, `create-adr`, `capture-lesson`, `sync-all` now delegate tier resolution to `ai-model-tier-resolver` module.

### Removed

- **`/kmgraph:archive-memory` and `/kmgraph:restore-memory`** — Both commands removed. MEMORY.md token management is no longer needed now that behavioral rules, identity, and working style live in `knowledge/me.md`, `knowledge/rules.md`, and `~/.kmgraph/me.md`. MEMORY.md is now a lightweight index pointing to those files.

### Docs

- **ADR `implements` backfill** — All Accepted ADRs that were null now have non-null `implements` per ADR-042. Newly backfilled ADRs (014–043) use `[[wiki-link]]` format; pre-existing non-null entries retain their original format. Proposed ADRs (035, 036, 037) remain null pending implementation.
- **ADR-041 updated** — Marked the alias map and validation gate as complete now that Phase 3 is live.
- **ADR template and field guide corrected** — The Implementation Commit field previously said "version or feature" which was wrong. It now correctly describes that the wizard auto-populates the commit reference. The field guide and troubleshooting section are updated to reflect that `/kmgraph:create-adr` is now available.
- **Agents catalog updated** — `create-adr-agent` added to the agents reference table.
- **Glossary expanded** — Added definitions for Tier Label, Tier Map, and Alias Map.
- **Configuration guide updated** — New Model Tier Configuration section documents `platforms[]` and `tier_map` setup for personal and project-level overrides.


## v0.5.1-beta (2026-04-21)

### Added

- **Tier abstraction label system** — Three platform-agnostic tier labels (`fast-tier`, `standard-tier`, `powerful-tier`) with `me.md` tier_map, collapse chain, alias map, and Phase 2 model rename pass across all agents, commands, and skills (ADR-041).

## v0.4.2-beta (2026-04-18)

### Fixed

- **`triggers.md` missing from project KG scaffold** — `template-seed` seeded `rules.md` but omitted `triggers.md`. Fresh project KG inits now receive both files.
- **`triggers.md` wrong path in personal KG creation** — `init.md` Step 1.8.5 targeted `{KG_PATH}/triggers.md` (copy-paste error) instead of `~/.kmgraph/triggers.md`. Personal KG creation now correctly seeds the user-level triggers file. Existing KGs missing `triggers.md` can recover by running `/kmgraph:init`.

## v0.4.1-beta (2026-04-16)

### Security

- **Dependency vulnerability gate** — New rule and trigger in `~/.kmgraph/rules.md` and `triggers.md` enforcing a pre-PR vulnerability check. Stops all pushes on unacknowledged GitHub Dependabot alerts; presents a findings table and requires explicit approval before proceeding. Project `knowledge/rules.md` and `CLAUDE.md` serve as the acknowledged-risk register.
- **hono override `>=4.12.12`** (mcp-server) — Forces hono upgrade from 4.12.8 to 4.12.12 via `@modelcontextprotocol/sdk` transitive chain. Mitigates cookie-handling alerts (#26, #25). Alert #33 (HTML injection, requires 4.12.14) documented as pending registry availability.
- **follow-redirects override `>=1.16.0`** (root) — Forces follow-redirects upgrade from 1.15.11 to 1.16.0. Resolves auth header leak to cross-domain redirect targets (GHSA-r4q5-vmmm-2653) in the Docusaurus → webpack-dev-server → http-proxy transitive chain.
- **Known vulnerability register expanded** — `knowledge/rules.md` known/ignored list updated from 4 to 6 entries; follow-redirects (#31) and dompurify (#32) confirmed as Docusaurus dev-only transitive deps and added to the acknowledged list.

## v0.4.0-beta (2026-04-16)

### Added
- **`stuck-work-escalation` skill** — Auto-escalates stuck work at 3 attempts or 30 min (Opus diagnosis gate) and forces a structured exit-path decision at 5 attempts. Extends meta-issue tracking with hypothesis logging and `--log-attempt` command variant.
- **`docs-impact-scan` skill** — Pre-PR docs discovery layer. Reads `git diff main...HEAD`, extracts changed identifiers, greps scoped docs, always surfaces obvious files (README.md, INSTALL.md, CHANGELOG.md, COMMAND-GUIDE.md), checks KG patterns for learned corrections, validates the list with the user, then dispatches `/kmgraph:update-doc --user-facing` for each confirmed file.
- **`--log-attempt` variant for `meta-issue`** — Enforces a distinct hypothesis before each attempt; reminds user to invoke stuck-work-escalation skill at attempt 3+.
- **Exit-path fields in meta-issue attempt template** — Adds hypothesis, distinct-from-prior, success-criterion, and exit-path checklist to every attempt.

## v0.3.7-beta (2026-04-12)

### Bug Fixes
- **init:** `docs/knowledge/` now correctly moves to `knowledge/concepts/` instead of creating a nested `knowledge/knowledge/` directory — loop guard strengthened and special-case comment clarified
- **init:** `me.md` and `rules.md` backfill offer now runs after content migration (not new-install only); explanation text added so users understand what these files are

### Features
- **init:** Wiki link pass (`[[...]]` conversion) now runs on every `/kmgraph:init` where `wiki_pass_complete` is not set — no separate command needed, re-run init at any time
- **init:** Wiki pass added to new-install path (Step 1.6.8) alongside the existing upgrade path (Step 1f.2)
- **triggers.md:** New platform-agnostic companion file to `rules.md` that maps workflow phases to rules — scaffolded by `init-personal-kg`, optional stub in project KGs; merge semantics (project extends, never overrides, user-level)

### Documentation
- **INSTALL.md:** Wiki pass added to upgrade checks table (check e); re-run safety note added

## [0.3.6-beta] — 2026-04-11

### Features

**Workstream 1 — Rules-Capture Platform-Awareness**

- **Platform-aware `rules-capture`** — The `rules-capture` skill and agent now detect the active platform via a 9-level file-presence heuristic and classify captured rules as platform-specific or universal. Platform-specific rules (containing Claude Code tool names like `Glob`, `Grep`, `Bash`, etc.) are routed to the native platform config file (`CLAUDE.md`, `GEMINI.md`, `.windsurfrules`, etc.) instead of `knowledge/rules.md`.
- **Platform detection (9-level heuristic)** — Detects Claude Code (`.claude/`), Gemini (`GEMINI.md`/`AGENT.md`), Cursor (`.cursor/`), Windsurf (`.windsurfrules`), GitHub Copilot (`.github/copilot-instructions.md`), Zed (`.zed/`/`.rules`), AGENTS.md-native tools, Claude Code web (`CLAUDE.md` only), and unknown. Wrong-case detection warns when `claude.md` is found instead of `CLAUDE.md`.
- **Extended routing menu** — `rules-capture` routing menu adds `platform` (write to native platform file) and `agents` (write to `AGENTS.md`) shortcuts alongside existing `yes / project-me / personal-rule / personal-me / no`. Shortcuts appear conditionally based on detection result.
- **Pre-write safety checks** — Before writing to any platform file: permission check, binary file detection, trailing newline normalization, multiple-heading guard (append after last occurrence), RTL direction-override character strip, 500-character length limit.
- **Cursor MDC support** — Rules targeting Cursor write to `.cursor/rules/project-preferences.mdc` (new standard). MDC file picker shown when multiple `.mdc` files exist. Detection-only `.cursorrules` never written to.
- **New-file creation** — If the target platform file doesn't exist, it is created with the standard platform header (Claude Code, Gemini, Windsurf, Copilot, Cursor, Zed, AGENTS.md templates).
- **AGENTS.md as 6th routing target** — `AGENTS.md` (open cross-platform standard for Aider, Amp, Devin, Jules, Warp, Roo Code, and others) is available as a routing target when present.

**Workstream 2 — Migration Hardening**

- **`/kmgraph:migration list`** — List all migration restore points (project and personal KG archives) with id, date, reason, files, and size. Handles missing/invalid manifest gracefully.
- **`/kmgraph:migration rollback <id>`** — Roll back KG files to a prior archived state. Creates a pre-rollback safety archive first. Includes idempotency check, missing-file warnings, symlink prompt, scope isolation (project/personal never mixed), and `--include-platform-config` flag to also remove migrated lines from CLAUDE.md.
- **`/kmgraph:migration purge`** — Delete old migration archives with `--list`, `--older-than <days>` (default 30), or `--id <id>` variants. Always confirms before deleting.
- **Schema version marker (`kmgraph_schema: 2`)** — New YAML frontmatter field in `rules.md` allows the migrator to skip re-running the platform-split migration if already completed. Fresh-install `rules.md` template includes `kmgraph_schema: 2` from day one.
- **`kg_upgrade` MCP tool** — New MCP tool enabling upgrade inspection and application for MCP-only installations (Cursor, Windsurf, Continue.dev, VS Code, JetBrains). Returns `{upgrades, warnings}` in inspect mode; applies selected categories non-interactively via `apply` parameter. Platform-split requires `confirm_platform_split: true`.
- **`kg_version` MCP tool** — Returns `{installed, schema}` — installed version and current schema level.
- **Upgrade wizard preview mode** — New option 0 ("Preview all changes") added to the Apply/Choose/Skip menu. Shows dirs to create, config field diffs, template diffs, and section-d flagged lines with target and archive path. Prints "X changes would be applied. Nothing was written." before returning to menu. Also accessible via `/kmgraph:init --preview`.
- **25-case smoke test suite** — `mcp-server/tests/upgrade.test.ts` covering upgrade-inspector scenarios, false-positive contamination detection, schema gate, apply modes, idempotency, missing KG/rules.md, and edge cases.
- **Archive size warning** — After upgrade, if total migration archives exceed 10MB, a cleanup suggestion is printed.

**Workstream 3 — FTS5 Database Architecture Migration**

- **Platform-neutral FTS5 index location** — Search indexes relocated from `~/.claude/kg-fts5/` (Claude Code–coupled) to `~/.kmgraph/index/` (works across all AI coding tools). Personal KG index at `~/.kmgraph/index/personal.db`; project KG indexes at `~/.kmgraph/index/projects/<name>.db`.
- **`kg_fts5_status` MCP tool** — New read-only probe returning `{ exists, db_path, kgType }`. Used by `fts5-rebuild.md` and `sync-all` Step 8 to check index presence without creating directories.
- **Dual-DB path dispatcher (`resolveDbPath`)** — Central routing function in `fts5.ts`: routes to `personal.db` for `kgType="personal"` or `projects/<name>.db` otherwise. `getFTS5DbPath` retained as deprecated for rollback safety.
- **User consent prompt in `/kmgraph:init`** — When `~/.claude/kg-fts5/<name>.db` exists and the user hasn't already consented, a prompt explains the location change before any action is taken. Idempotent: `fts5_index_migrated: true` flag in `kg-config.json` prevents the prompt from reappearing after consent.
- **WAL mode + schema version** — FTS5 databases are initialized with `PRAGMA journal_mode=WAL` (concurrent read safety) and `PRAGMA user_version = 1` (migration detection).
- **Rollback safety** — Old `~/.claude/kg-fts5/` directory is never auto-deleted. Reverting to a prior plugin version immediately restores old search behavior without any rebuild.

---

## [0.3.5-beta] — 2026-04-11

### Features
- **Platform split for tool directives** — Claude Code-specific tool preferences (`Glob`, `Grep`, `Bash`, `context-mode`, `subagent`, `.jsonl` scoping rules) relocated out of `knowledge/rules.md`. Keeps `knowledge/rules.md` platform-agnostic.
- **`CLAUDE.md` is the platform config** — `CLAUDE.md` at repo root now contains a `## Platform Preferences (Claude Code)` section with all Claude-specific tool directives. `CLAUDE.md` IS the platform file for Claude Code — no separate `knowledge/platform/` directory needed. Other platforms use their native files (`GEMINI.md`, `.cursorrules`, `AGENTS.md`).
- **ADR-032** — Documents the platform-split decision. Superseded in v0.3.5 fixup: `knowledge/platform/` directory removed; native platform files (`CLAUDE.md` etc.) are the authoritative platform config homes.
- **`kmgraph init` — upgrade flow migration** — The upgrade-inspector detects Claude-specific tool names in existing `knowledge/rules.md` and offers auto-relocation to `CLAUDE.md`.
- **Personal KG default path** — Changed from `~/.claude/knowledge-graph/` to `~/.kmgraph/` (platform-neutral). Existing personal KGs at the old path are unaffected — config entries retain their recorded path. New personal KG inits use `~/.kmgraph/` as the default.

### Architecture
- **`knowledge/rules.md` hardened** — Tool Preferences section stripped of all Claude-specific tool names. Platform-agnostic preferences only.

### ENH
- **ENH-012** — Platform split for tool directives. Specification: `docs/enhancements/ENH-012/ENH-012-specification.md`.

---

## [0.3.4-beta] — 2026-04-10

### Features
- **`rules-capture` skill** — New skill that detects implicit mid-session behavioral corrections ("always X", "never X", "from now on X", "I prefer X", "make that a rule") and offers to write them to one of four authoritative targets — `knowledge/rules.md` (project team rule), `knowledge/me.md` (project personal preference), `~/.kmgraph/rules.md` (personal cross-project rule), or `~/.kmgraph/me.md` (personal identity/style). Appends a single inline suggestion to the normal reply with a 4-target shortcut menu `(yes / project-me / personal-rule / personal-me / no)`. Does NOT fire on ephemeral instructions, code corrections, clarifications, or in-context choices.
- **`rules-capture-agent`** — New agent dispatched by `rules-capture` skill (and `capture-router` for explicit "capture that" + behavioral correction). Reads the target file, runs a dedup check against existing entries, drafts the rule in house style (Always/Never bullet with Why: and Source: lines), presents Approve / Edit / Discard loop, writes atomically (best-effort), and creates a scope-aware MEMORY.md pointer stub.
- **MEMORY.md feedback-entry backfill** — `/kmgraph:init` upgrade flow now scans the project MEMORY.md for feedback-type behavioral rules not yet mirrored in `knowledge/rules.md` and offers per-entry migration with preview before writing.

### Fixed
- **`capture-router`** — Explicit "capture that" + behavioral correction now dispatches to `rules-capture-agent` instead of writing a FEEDBACK memory file directly. Implicit corrections (no "capture that") added to exclusion list.
- **`lesson-capture`** — Added symmetric exclusion: behavioral process directives without a solved bug or learned pattern route to `rules-capture` instead of `lesson-capture`. Dual-fire case preserved: if both a lesson and a rule apply to the same turn, both skills fire independently.
- **`session-wrap`** — Surfaces "N rule(s) captured this session — run `/kmgraph:recall` to review rules.md for drift or conflicts" when rules were written during the session.

---

## [0.3.3-beta] — 2026-04-10

### Features
- **Obsidian wiki link pass** — `/kmgraph:init` (Step 1f.2) and `/kmgraph:init-personal-kg` (Step 8.1) automatically convert bare cross-references in your knowledge graph to Obsidian `[[wiki link]]` format. Supports four patterns: `ENH-NNN` → `[[ENH-NNN]]`, `ADR-NNN` → `[[ADR-NNN-full-title]]` (full filename, collision-safe), `#NNN` → `[#NNN](GitHub URL)`, and `Lessons_Learned_X` → `[[Lessons_Learned_X]]`.
- **ADR collision detection** — Pre-pass scans `decisions/` and builds a number→filename map before substitution. If two ADR files share the same number, the substitution is skipped for that number with a warning rather than writing ambiguous `[[ADR-NNN]]` links.
- **Atomic wiki pass writes** — Each file write uses temp + atomic rename (`file.md.tmp` → `file.md`), preventing truncation on crash or context limit interruption.
- **`wiki_pass_complete` config flag** — Written to `~/.claude/kg-config.json` on completion. Re-running init on an already-converted KG is a no-op. `--dry-run` mode previews changes without writing.
- **Already-migrated upgrade path** — Users who completed the `docs/` → `knowledge/` migration in v0.3.0 or v0.3.1 get wiki links applied on their first v0.3.3 upgrade without needing to re-run migration.
- **Personal KG wiki pass** — `/kmgraph:init-personal-kg` now applies the wiki link pass as content enrichment (not gated on migration).

### Safety
- Seven NO-SUBSTITUTE zones enforced: YAML frontmatter, triple-backtick blocks, 4-space indented code, inline backtick spans, existing wiki links, existing markdown links, heading lines.
- Symlinked files skipped with warning. Template files (`*template*`) skipped.
- `chat-history/` excluded from scan scope.
- Pattern 4 (lesson filenames) scoped to `Lessons_Learned_` prefix only — system-enforced by `capture.ts:deriveFileName()`. Five legacy manually-created files excluded (see ADR-031).

### Templates
- **All 9 core templates updated** — `ADR-template.md`, `lesson-template.md`, `session-template.md`, and 6 knowledge templates now use `[[wiki link]]` format in cross-reference examples.
- **`lesson-template.md`** — New `related:` YAML frontmatter block added alongside existing body "Related Documentation" section. Both coexist: frontmatter for machine-readable tooling, body for human-readable Obsidian navigation.

### Commands & Agents
- `capture-lesson`, `create-adr`, `session-documenter`, `knowledge-extractor` — Output format rules updated to emit `[[wiki link]]` syntax for KMGraph cross-references.

### Knowledge
- **ADR-031: Use Plural `Lessons_Learned_` Prefix for Lesson Filenames** — Retroactively documents the naming convention established in v0.2.1-beta. Plural form is semantically correct; hardcoded in `capture.ts`; changing it would require migration of 33+ files.

---

## [0.3.2-beta] — 2026-04-10

### Features
- **Draft-and-approve UX for lesson capture** — `lesson-capture` skill now extracts full context from the conversation (problem, solution, pattern, tags, category) and passes it as a structured payload to `lesson-capture-agent`. The agent skips its interactive wizard when context is provided and generates a complete draft silently, then presents **Approve / Edit / Discard**. Edit accepts free-form natural-language corrections with re-display loop. Wizard path preserved for direct invocation.
- **Draft-and-approve UX for ADR creation** — `adr-guide` skill now extracts all 7 ADR fields (title, status, category, context, decision, rationale, consequences) from the conversation before asking the user, shows a pre-filled summary, and passes the full context payload to `create-adr-agent`. Phase 0.5 gate sets `wizard_mode: false`, populates all fields, and presents the full ADR draft via Phase 3.5 **Approve / Edit / Discard** — skipping the 8-question wizard entirely.
- **Session snapshot on capture approval** — When a lesson or ADR is approved, `session-summary-agent --snapshot` fires non-blocking (`triggered by: lesson` or `triggered by: ADR`). Creates today's session file if absent; appends if present.

### Fixed
- **Cross-branch ADR/ENH number collision** — `create-adr-agent` Phase 1 now runs `git log --all` after calculating the next ADR number to verify it is not already taken on another branch; bumps and re-checks until clean. Same check added to `start-issue-tracking` Step 2.2 for both issue and ENH numbers. Prevents duplicate numbering when branches diverge before merging.

---

## [0.3.1-beta] — 2026-04-10

### Refactor
- **`init-shared/` module layer** — Five reusable shared modules extracted into `commands/init-shared/`: `directory-scaffold`, `template-seed`, `fts5-rebuild`, `config-entry-write`, `upgrade-inspector`. Each has a single responsibility and a documented interface.
- **`/kmgraph:init` uses shared modules** — Duplicate init logic replaced with calls to `init-shared` modules. The command is now a thin orchestrator.
- **`/kmgraph:init-personal-kg` uses shared modules** — Same refactor applied. Duplicate scaffold, template-seed, fts5-rebuild, config-entry-write, and upgrade-inspector sections removed.

### Fixed
- **`upgrade-inspector` verification** — Trimmed inspector to only check verifiable steps; removed phantom parameter; guarded `preserve_active` call.

### Knowledge
- **ADR-031: Shared Module Pattern for Slash Command Deduplication** — Documents the decision to extract shared logic into `commands/init-shared/` rather than duplicating across slash commands.
- **Lesson: Check Gitignore Before Migration Cleanup** — Verify gitignore patterns before writing migration cleanup logic to avoid silently skipping cleanup steps.

---

## [0.3.0-beta] — 2026-04-10

### Features
- **Default KG path changed to `knowledge/`** — New projects initialize at `./knowledge/` instead of `./docs/`. Avoids collision with documentation site roots (MkDocs, Docusaurus, GitHub Pages). All path resolution remains runtime-dynamic from `~/.claude/kg-config.json` — no hardcoded paths changed.
- **`/kmgraph:init` migration step** — Detects existing `docs/`-based KG layouts and offers a guided, opt-in migration to `knowledge/`. Migration moves only KMGraph-managed subdirectories (`lessons-learned/`, `decisions/`, `sessions/`, `chat-history/`, `tmp/`) and root scaffold files. Non-KMGraph `docs/` content is never touched.
- **Migration hardening (M1-M5)** — Symlink guard, `tmp/` handling, rsync-safe merge for `docs/knowledge/` collision, expanded `.gitignore` patterns, sibling KG config updates, cross-reference rewrite across all platform config files (CLAUDE.md, GEMINI.md, .cursorrules, .windsurfrules, copilot-instructions.md), MEMORY.md stale-reference scan, portable `_sed_inplace` helper (macOS + Linux), and full rollback with atomicity flags.
- **`me.md` + `rules.md` scaffold** — `kmgraph init` now scaffolds `knowledge/me.md` (user identity, gitignored) and `knowledge/rules.md` (behavioral conventions, committed) at init and post-migration.
- **`kg-index.md` scaffold** — Navigation entry point created at `knowledge/kg-index.md` for project KGs; `kg-index-global.md` + `kg-category-index-global.md` for personal KGs.
- **Content migration offer** — After scaffold, `init` offers to populate `me.md` and `rules.md` from existing `CLAUDE.md` via the Step 1.6.5 section-mapping protocol. Same offer runs for personal KG using `~/.claude/CLAUDE.md` as source.
- **Post-migration backfill** — After migration: (1) FTS5 index rebuilt automatically (file paths changed), (2) `update-graph` extraction offered if lessons exist with no KG entries, (3) personal KG setup offered if not already registered.
- **ENH-011: rules.md/me.md evidence backlink pattern** — `rules.md` entries support optional `Why:` (one-sentence micro-rationale) and `Source:` (direct link to the lesson or ADR that created the rule) annotations. `me.md` uses inline rationale only. Enables lazy-load context access from rules without token overhead. Migration evidence seeding scans existing lessons and decisions for candidates.

### Templates
- **`core/templates/knowledge/rules.md`** — Updated with Why/Source pattern documentation and populated + omitted examples.
- **`core/templates/knowledge/me.md`** — Updated with inline rationale pattern documentation and examples.
- **`core/templates/knowledge/kg-index.md`** — New project KG root index template.
- **`core/templates/knowledge/kg-index-global.md`** — New personal KG root index template (`-global` suffix mirrors git `--local`/`--global` scope convention).

### Knowledge
- **Lesson: Default KG Path Collision With Docs Convention** — Documents the `docs/` collision pattern and the `knowledge/` solution.
- **Lesson: KG Index Naming Convention** — Documents `kg-` prefix and `-global` scope suffix conventions.
- **Lesson: Migration Must Rewrite Cross-References** — Moving files without rewriting references silently breaks them.
- **Lesson: Check Gitignore Before Migration Cleanup** — Verify gitignore patterns before writing migration cleanup logic.
- **Lesson: Shell Boolean Guard** — Exit code trap with `$var && cmd` pattern.
- **Lesson: KMGraph Fingerprint Detection Before Migration** — Check for KMGraph fingerprints before attempting migration.
- **Lesson: Post-Migration Content Migration Offer** — Scaffold alone is not enough; offer to populate me.md/rules.md after creation.
- **ADR-030** — Migration moves named subdirectories only, never entire `docs/`.

---

## [0.2.4-beta] — 2026-04-08

### Documentation
- **Diátaxis restructure** — Full docs site reorganized into Tutorials / How-to Guides / Reference / Concepts per the Diátaxis IA framework
- **15 new how-to guides** — Task-oriented recipes for capture, ADRs, meta-issues, patterns, sync, integrations, and more
- **Terminal demo GIFs** — VHS recordings for `init`, `status`, `recall`, `capture-lesson`, and `session-summary` embedded in Quickstart
- **Glossary component** — Hover tooltips for KMGraph-specific terms across all docs
- **Full-text search** — Orama v3 plugin active in navbar (no crawler required)
- **docs-updates/ feed** — New blog feed for docs-only announcements
- **Redirects** — `@docusaurus/plugin-client-redirects` wired; old URLs preserved

## [0.2.3.4-beta] — 2026-04-07

### Hardening
- **`start-issue-tracking`: Git steps now conditional on repo presence** — Added `git rev-parse --is-inside-work-tree` gate at Step 1.0. When no Git repo is detected, Step 1.3 (branch strategy) is skipped, Step 5 (Git Integration) is skipped entirely, and Step 7 summary omits Git rows. Prevents errors when command is used in non-Git projects. Closes #56.
- **ENH-009 tracked: `start-issue-tracking` mode gate + pre-flight working-tree check** — Tracking issue for adding mode selection (Track→Implement / Implement→Track / Track only), pre-flight uncommitted-changes detection, `status:` field on issue docs, and exit handoff banner. Tracked as ENH-009, #58.

### Knowledge
- **Lesson: Git Presence Gate in Commands** — Documents the pattern of gating Git-dependent steps on `git rev-parse` before running any git subcommands.
- **Lesson: CHANGELOG Version Sync Gate Missing in Governance Skills** — Documents the pattern of detecting new version headers in CHANGELOG diffs and requiring version sync before committing. Tracked as issue-3, #57.

## [0.2.3.3-beta] — 2026-04-06

### Documentation
- **Lesson: Plugin Settings Scope Consistency** — Documents root cause analysis and audit checklist for committed `enabledPlugins` blocks in plugin repos (captured from v0.2.3.2-beta session)
- **Lesson: Skill Auto-Triggers Miss Process Vocabulary** — Documents trigger vocabulary pattern: auto-triggers only fire on outcome vocabulary, not process vocabulary
- **GEMINI.md** — Platform config for Gemini CLI added to repo
- **Issue tracking: sessionstart-hook-path-saga** — Issue tracking directory added for SessionStart hook path investigation
- **lessons-learned/README.md** — Index updated to reflect newly captured lessons

### Version Sync Rule
Whenever a new version is added to CHANGELOG.md, all version files and doc footers must be updated in the same commit. Files: `package.json`, `mcp-server/package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (plugins[0].version only). Doc footers: CHEAT-SHEET.md, COMMAND-GUIDE.md, GETTING-STARTED.md.

## [0.2.3.2-beta] — 2026-04-06

### Fixed
- **Plugin uninstall scope error** — Removed committed `enabledPlugins` block from `.claude/settings.json`. The entry created an orphaned scope reference without a matching install record in the global plugin registry, causing `claude plugin uninstall kmgraph@stayinginsync-knowledge-graph` to fail with "not installed in project scope" for any developer cloning the repo. The `.claude-plugin/plugin.json` auto-detection already loads the plugin in the development environment, making the committed entry redundant and harmful. This fix ensures clean uninstalls for all users going forward.
- **Snapshot Gate language corrected in all capture commands** — All three capture commands (`capture-lesson`, `create-adr`, `start-issue-tracking`) described the gate as a "lightweight mid-session save" (context-only temp) rather than invoking `session-summary-agent --snapshot` as originally designed in ENH-002. Corrected to use "session summary" terminology, added `[?]` explanation naming `/kmgraph:session-summary`, and added a transition message after the agent returns confirming the summary is available as context.
- **`lesson-capture-agent` Phase 2 now checks for today's session summary** — If a session summary exists for today, the agent offers to pre-fill lesson context from it before prompting the user. Closes the model-switch fragility loop: gate writes the summary to disk → agent reads it → context survives any context reset or model switch.
- **`session-summary-agent` Step 7 now makes unsaved state explicit** — Draft review prompt now opens with "⚠️ Not saved yet." and requires an explicit "save" or "looks good" reply before writing to disk. Previously ambiguous phrasing could mislead users into thinking the summary had already been captured.

### Documentation
- **ADR-025: Do not commit `enabledPlugins` blocks in `.claude/settings.json`** — Establishes policy that committed `enabledPlugins` entries create scope mismatches. Plugin loading should rely on `.claude-plugin/plugin.json` auto-detection.
- **Lesson: Plugin Settings Scope Consistency** — Documents root cause analysis, audit checklist for plugin repos, and how to avoid this pattern in the future.
- **ADR-026: Snapshot Gate invokes session-summary-agent** — Documents original design intent, implementation drift, and why session-summary (persistent file, single mechanism, model-switch resilient) is the correct mechanism over a bespoke temp snapshot.
- **ENH-002 progress log updated** — Gate language fix applied to all three capture commands; status changed to Partially Implemented. Full implementation (agent `--snapshot` mode, flag file, hooks) pending ENH-002 branch.

### Version Sync Rule
Whenever a new version is added to CHANGELOG.md, all version files and doc footers must be updated in the same commit. Files: `package.json`, `mcp-server/package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (plugins[0].version only). Doc footers: CHEAT-SHEET.md, COMMAND-GUIDE.md, GETTING-STARTED.md.

## [0.2.3.1-beta] — 2026-03-31

### Fixed
- **GETTING-STARTED.md: Plugin update does not take effect** — Corrected plugin update commands. Multiple sections incorrectly referenced `stayinginsync` marketplace instead of `kmgraph` plugin. This fix ensures that all platform instructions now correctly reference the `kmgraph` plugin, allowing updates to take effect as intended.
- **Plugin cache removal command** — Documented that `rm -Rf` (capital R) is required for removing nested cache folders on macOS/Linux (lowercase `-r` fails on populated directories)

## [0.2.3-beta] — 2026-03-30

### Added
- **ENH-005: FTS5 Database Relocation** — Search index moved from `{kgPath}/.fts5.db` to `~/.claude/kg-fts5/{kg-name}.db`. Index now survives git pulls, upgrades, and fresh clones. Content root auto-detection for `docs/`-layout KGs.
- **ENH-006: Issue Tracking UX** — `start-issue-tracking` Steps 1.1–1.4 redesigned as four independent sequential prompts (type, version impact, branch, plan). Steps 6.2 and 6.4 are now mandatory gates. `gov-execute-plan` checks Step 6.4 completion before implementation. Expanded `adr-guide` and `lesson-capture` trigger vocabularies.
- **ENH-007: ECC Compatibility** — All KMGraph skills audited for compatibility with everything-claude-code agent harness. Trigger conditions are natural language only across all platforms.
- **ENH-008: capture-router Skill** — New skill routes "capture that" / "remember that" to correct destination (memory, lesson, ADR) via auto-detection and single confirmation prompt.

### Changed
- `.gitignore` no longer contains `.fts5.db` pattern (DB is now outside project directory)
- `init` verify/upgrade migrates legacy `.fts5.db` to user cache silently on first run

### Version Sync Rule
Whenever a new version is added to CHANGELOG.md, all version files and doc footers must be updated in the same commit. Files: `package.json`, `mcp-server/package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` (plugins[0].version only).

## [0.2.2-beta] - 2026-03-29

### TL;DR

:::info[Personal knowledge graph — cross-project lessons, always available.]

A personal KG at `~/.kmgraph/` stores lessons that apply across all your projects. When registered, `/kmgraph:recall` searches both project and personal KGs automatically. Results show `[project]` or `[personal]` source labels. Set up during `/kmgraph:init` or any time with `/kmgraph:init-personal-kg`.

:::
:::info[Session snapshot on capture — preserve the 'why' mid-session.]

Any capture command (`/kmgraph:capture-lesson`, `/kmgraph:create-adr`, `/kmgraph:start-issue-tracking`) now offers a lightweight snapshot gate before the capture dialog. A snapshot records the current context and open items in under 10 seconds, without interrupting your flow.

:::
:::info[Search index now checked during upgrade.]

After a plugin upgrade, the search index (`.fts5.db`) no longer silently disappears. The `/kmgraph:init` verify/upgrade flow now detects a missing index, validates the KG path, and offers to rebuild — preventing the "FTS5 rebuild found 0 files" error reported after upgrade.

:::
### Added
- **ENH-001: Personal KG** — New `type: "personal"` for KGs that are not tied to a project. Live at `~/.kmgraph/` by default. Accessible from any project via multi-KG search.
  - `kg_search` extended with `searchScope: "active" | "all" | "personal-only"` parameter
  - `kg_capture` extended with optional `targetKg` parameter — bypasses CWD check when an explicit target KG is named
  - `lesson-capture-agent` shows a KG picker when ≥2 KGs are registered; session memory avoids re-prompting
  - `recall-agent` auto-detects personal KGs and passes `searchScope: "all"` automatically
  - `/kmgraph:init` Step 1.8.5: offers to create personal KG at end of setup
  - New command `/kmgraph:init-personal-kg`: standalone wizard for personal KG creation
  - `hooks-master.sh` Section 3.5: surfaces recent personal KG lessons at SessionStart
- **ENH-002: Session Snapshot on Capture** — Lightweight snapshot gate at every capture entry point.
  - `session-summary-agent` `--snapshot` mode: appends to today's session file, optional git, no review gate, deduplicates content
  - Snapshot gate added to `capture-lesson`, `create-adr`, and `start-issue-tracking`
  - `session-end-prompt.sh` detects `/tmp/.kg-snapshot-{date}` flag; adjusts wrap-up prompt
  - `session-wrap` skill is snapshot-aware: adjusts trigger language when snapshot already taken
- **ENH-003: doc-update-router skill** — New `skills/doc-update-router/SKILL.md` intercepts explicit doc-update requests ("update GETTING-STARTED.md", "update the session summary") and routes to the correct command (`/kmgraph:update-doc --user-facing`, `/kmgraph:session-summary`, `/kmgraph:create-adr`). Prevents doc edits from bypassing the update-doc wizard and standards validation. Includes explicit non-trigger list and conflict resolution with `session-wrap`.
- **ENH-004: Richer session summaries with context-mode** — `session-summary-agent` optionally reads context-mode's SQLite event database when present. Surfaces uncommitted files, agent invocations, and low-commit session activity that git history misses. Graceful fallback to existing git-archaeology when context-mode is absent — no degradation, no errors. Sparse summary hint fires when summary is thin and context-mode is not installed.

### Changed
- **Terminology**: KG type renamed from `"global"` → `"personal"` throughout. `searchScope: "global-only"` → `"personal-only"`. Source labels: `[global]` → `[personal]`.
- **`start-issue-tracking`**: Step 1.0 now surfaces a visible `⚠️` notice when the current branch ≠ main, priming the user before versioning decisions. Step 6.2 lesson capture prompt is now context-aware — strongly recommended when Active Work Guard triggered.
- **ROADMAP.md**: Added v0.2.0, v0.2.1, v0.2.2 sections (was stale at v0.1.2).
- **COMMAND-GUIDE.md TOC**: Fixed stale `kgsis` anchor prefix throughout — replaced with correct pymdownx-generated anchors (`-kmgraph<command>`).

### Fixed
- **`/kmgraph:init` verify/upgrade — FTS5 index check (step 1e)**: The search index (`.fts5.db`) is local-only and does not survive reinstalls or upgrades. The verify/upgrade flow now checks for a missing index, respects the `fts5_declined` preference, and offers to rebuild via `kg_fts5_rebuild`
- **`/kmgraph:init` verify/upgrade — KG path validation**: If content directories (`lessons-learned/`, `decisions/`, `sessions/`) are absent at the configured KG root but present at `{kgPath}/docs/`, the wizard detects the misconfiguration and offers to correct the path before rebuilding. A post-rebuild guard surfaces a clear error if `kg_fts5_rebuild` returns 0 indexed files rather than silently succeeding

### Documentation
- Updated `GETTING-STARTED.md` — Faster Search section now explains that `.fts5.db` is local-only and does not survive upgrades; documents both `/kmgraph:init` and `/kmgraph:sync-all` as paths to rebuild a missing index. Step 9 in the plugin update troubleshooting flow updated to mention the search index check
- `CONCEPTS.md`: Added "Personal vs Project Knowledge" section — decision table, behavior summary, when-to-use guide
- `COMMAND-GUIDE.md`: Added `/kmgraph:init-personal-kg` entry; updated `/kmgraph:recall` with `--scope` table and multi-KG result format; updated `/kmgraph:session-summary` with snapshot mode docs
- `CHEAT-SHEET.md`: Added `init-personal-kg`; updated recall and session-summary entries

## [0.2.1.1-beta] - 2026-03-28

### TL;DR

:::info[Behind the scenes only: dependency security fixes.]

14 Dependabot alerts (1 critical, 7 high, 6 moderate) were resolved. MkDocs Material was upgraded to address reported vulnerabilities. No user-facing behavior changed. See the [GitHub security advisories](https://github.com/technomensch/knowledge-graph/security/dependabot) for details.

:::
### Fixed
- Resolved 14 Dependabot dependency alerts (1 critical, 7 high, 6 moderate) via `npm audit fix` and targeted package upgrades
- Upgraded `mkdocs-material` to the latest stable release to address reported CVEs
- No API, command, or behavioral changes; this is a dependency hygiene patch only

## [0.2.1-beta] - 2026-03-28

### TL;DR

:::info[Zero-friction MCP setup.]

If the KMGraph MCP server isn't connected, the assistant will now offer to automatically configure it for Gemini CLI, Cursor, Windsurf, Continue.dev, or VS Code. No manual JSON editing required.

:::
:::info[Admonitions are the new standard for Changelog TL;DRs.]

The Style Guide now enforces `!!! info` blocks for release notes instead of plain bullet points.

:::
:::info[Behind the scenes only:]

Backend commands were modernized and documentation style rules updated. These are internal upgrades; functionality remains unchanged for end users.

:::
### Added
- **`kg_capture` MCP Write Tool** — Enables full lesson, session, and ADR capture capabilities for platforms that lack raw file system tools. Includes automatic FTS5 index rebuilding.
- **MCP Auto-Registration Agent** — Intercepts failed MCP tool calls and interactively offers to write the correct `mcp.json` or `settings.json` configuration for the active IDE (Gemini CLI, Cursor, Windsurf, Continue.dev, VS Code).
- **Active Work Guard Enforcement** — The `kg_capture` tool enforces an active-KG-to-CWD validation check at the data layer, returning structured errors (`KG_MISMATCH`) if they drift.
- Changelog format validation (Keep a Changelog + Semantic Versioning) to the `/kmgraph:update-doc` wizard

### Changed
- **Command Refactors** — Modernized `commands/sync-all.md` and `commands/update-graph.md` to the thin dispatcher pattern (<150 lines), delegating logic to specialized agents `sync-all-agent` and `knowledge-extractor`.
- **Skill Modernization** — Refactored `skills/adr-guide/SKILL.md` to dispatch directly to an agent rather than suggesting a manual command invocation.
- **Agent Dependency Updates** — `lesson-capture-agent` and `session-summary-agent` now strictly depend on `kg_capture` instead of legacy Write/Edit tools.
- Replaced the ASCII "Four-Layer Architecture" diagram in `docs/CONCEPTS.md` with a Mermaid flowchart
- Updated `STYLE-GUIDE.md` Section 4f to require MkDocs Admonition syntax for the Changelog `### TL;DR` section
- Re-established `CHANGELOG.md` as the single source of truth for release notes via symlink (resolving the dual-maintenance issue)

### Fixed
- Added missing Notification Webhooks instructions to `docs/CONFIGURATION.md` (resolving dead link in v0.2.0-beta changelog)
- Recovered missing Changelog style guide formatting rules (Section 4f) from commit history
- Restored original v0.2.0-beta TL;DR release notes that were accidentally overwritten

## [0.2.0-beta] - 2026-03-27

### TL;DR

:::info[Session summaries happen on their own.]

When the LLM is prompted with "done", "wrapping up", or similar, KMGraph will offer to write a session summary — no need to invoke the command manually.

:::
:::info[Before committing, KMGraph will check in.]

If there are changes that look lesson-worthy but haven't been documented, users will be prompted before the commit goes through.

:::
:::info[Platform file changes trigger a sync reminder.]

If a config file like CLAUDE.md or GEMINI.md, KMGraph will ask if whether or not to sync it to other AI tool configs.

:::
:::info[Plans written to `~/.claude/plans/` are automatically mirrored to `docs/plans/`.]

No manual copy needed.

:::
:::info[Cross-project write protection is now active.]

If users are working in one project but the active knowledge graph is pointed at another, KMGraph will display a warning before writing anything — preventing accidental cross-project entries.

:::
:::info[The three main commands (`/kmgraph:capture-lesson`, `/kmgraph:recall`, `/kmgraph:session-summary`) load noticeably faster.]

They work exactly the same, just with less startup overhead.

:::
:::info[Additional feature support for Gemini CLI, Cursor, Windsurf, or any other AI coding tools]

Users can now load `core/templates/AGENTS-template.md` as a system prompt and get the same KMGraph behaviors without needing `/kmgraph:` commands.

:::
:::info[The `init` command now detects which AI tools are installed]

The `init` command now offers to configure KMGraph for all of them at once — no separate setup per tool.

:::
:::info[Notification webhooks are available (opt-in only).]

If a Slack or webhook URL is configured, users will get notified when lessons or ADRs are saved. Off by default, no action needed. See [Notification Webhooks](CONFIGURATION.md#notification-webhooks-optional) for setup instructions.

:::
:::info[Behind the scenes only:]

The internal architecture was reorganized into four layers. This is a structural improvement that makes the tool easier to maintain and extend.

:::
### Added

- **Four-Layer Architecture** — Restructured into Context, Logic, Lifecycle, and Data layers for reduced friction, platform portability, and maintainability
- **`core/templates/AGENTS-template.md`** — Platform-agnostic behavior spec; loads into any LLM (Gemini CLI, Cursor, Windsurf, etc.) to give it KMGraph-aware behaviors without `/kmgraph:` commands. Validated on Gemini Flash via Antigravity (Phase 7b)
- **Three new agents** (Logic Layer):
    - `agents/lesson-capture-agent.md` — Real-time lesson capture with duplicate detection, git metadata extraction, write guard (active KG ↔ CWD), and post-write FTS5 rebuild
    - `agents/recall-agent.md` — Conversational knowledge graph search using `kg_search`; surfaces related lessons
    - `agents/session-summary-agent.md` — Session wrap-up: plan status with unchecked steps, draft ADR surface, uncaptured commit detection, FTS5 rebuild after write
    - `agents/platform-sync-agent.md` — Platform file sync; selects and adapts relevant content per target platform (Gemini, Cursor, Windsurf, VS Code, etc.)
- **Lifecycle hook suite** (6 new scripts + hooks.json entries):
    - `scripts/post-tool-lesson-check.sh` — PostToolUse: detects lesson-worthy signals after file writes
    - `scripts/session-end-prompt.sh` — Stop: session wrap-up prompt with open plan / draft ADR / uncaptured commit checks; PPID-scoped flag prevents double-fire
    - `scripts/pre-commit-knowledge-gate.sh` — PreToolUse: intercepts `git commit`; prompts when undocumented lesson-worthy changes exist
    - `scripts/notification-dispatch.sh` — Notification: configurable webhook/Slack dispatch (off by default)
    - `scripts/platform-file-change-check.sh` — PostToolUse: triggers sync suggestion when CLAUDE.md, GEMINI.md, etc. are modified
    - `scripts/plan-mirror.sh` — PostToolUse: mirrors `~/.claude/plans/` writes to `docs/plans/` automatically
- **Write guard in agents** — `lesson-capture-agent` and `session-summary-agent` verify active KG matches current working directory before any write; blocks with clear message if mismatch
- **Auto-switch option** — Per-graph `autoSwitch: true` flag in `kg-config.json`; `hooks-master.sh` silently switches active KG to match CWD instead of warning
- **Multi-platform installer** — `/kmgraph:init` and `/kmgraph:setup-platform` detect installed AI coding tools (Gemini CLI, Cursor, Windsurf, Continue.dev, VS Code Copilot, Aider) and auto-write appropriate config files with diff-and-confirm overwrite protection
- **v0.2.1 backlog issue** — `docs/issues/issue-1/` tracking Items A (`kg_capture` MCP write tool), B (`sync-all`/`update-graph` layered-pattern adoption), C (skill modernization), D (MCP auto-registration on first use)

### Changed

- **`commands/capture-lesson.md`** — Refactored from ~710 lines to ~120 lines; thin dispatcher to `lesson-capture-agent`
- **`commands/recall.md`** — Refactored from ~437 lines to ~80 lines; thin dispatcher to `recall-agent`
- **`commands/session-summary.md`** — Refactored from ~595 lines to ~80 lines; thin dispatcher to `session-summary-agent`
- **Skills refactored** (Context Layer):
    - `lesson-capture/SKILL.md` — Richer context pre-structuring; user-friendly language (no internal mechanics)
    - `kg-recall/SKILL.md` — Dispatches to `recall-agent`; improved result surfacing
    - `session-wrap/SKILL.md` — Three additional trigger signals: open plan steps, draft ADRs, lesson-worthy commits
    - `knowledge-graph-usage/SKILL.md` — Updated to reflect new architecture
- **`scripts/hooks-master.sh`** — Added `autoSwitch` per-graph config support
- Documentation: COMMAND-GUIDE.md, CHEAT-SHEET.md, GETTING-STARTED.md, CONCEPTS.md updated for four-layer architecture

### Removed

- `scripts/check-memory.sh` — Consolidated into `hooks-master.sh`
- `scripts/recent-lessons.sh` — Consolidated into `hooks-master.sh`
- `scripts/memory-diff-check.sh` — Consolidated into `hooks-master.sh`

## [0.1.2-beta] - 2026-03-16

### Added
- `kg_fts5_rebuild` MCP tool: builds/refreshes a native SQLite FTS5 full-text search index for the active knowledge graph with incremental rebuild (only re-indexes changed files), BM25 relevance ranking, porter stemming, and deletion cleanup
- `kg_search` now uses FTS5 index when `.fts5.db` exists in the active KG root; falls back to existing linear scan transparently
- FTS5 results show `(FTS5)` label in search output so users know indexed search is active
- `sync-all` Step 8: auto-refreshes FTS5 index if present; offers one-time opt-in to build index when absent; respects declined preference (`fts5_declined` flag in kg-config.json)
- `node-sqlite3-wasm` dependency — WASM-based SQLite with FTS5 compiled in, zero native compilation required

### Changed
- `kg_search`: uses BM25 ranking when FTS5 path is active; existing heuristic sort (title/heading/body) retained for linear scan fallback
- `.gitignore`: added `**/.fts5.db` pattern (local index, rebuilt on demand, not committed)

## [0.1.1-beta] - 2026-03-16

### Added
- `sync-all`: Optional Step 0 detects context-mode availability; Steps 1 and 2.5 (shell commands) can use `ctx_batch_execute` for context savings when context-mode is installed
- `update-graph`: Step 1.5 reading method selection — uses `ctx_execute_file` for large batches (10+ lessons) when context-mode available; falls back to knowledge-extractor subagent otherwise
- Graceful degradation: both commands execute identically when context-mode is absent

### Changed
- `update-graph`: "Delegation Option" section replaced with "Context Efficiency Options" covering context-mode path, subagent fallback, and single-lesson direct path

## [0.1.0-beta] - 2026-03-03

### Added
- First beta release milestone — infrastructure and features stable for external testing
- All features from alpha cycle (v0.0.9 through v0.0.11-alpha) integrated and verified
- Comprehensive pre-beta test suite (113 tests, 9 suites) validating all systems

### Changed
- Version number bumped from v0.0.11-alpha to v0.1.0-beta to reflect stability
- Updated command count (25), skills count (6), subagents count (3) across documentation

### Fixed
- Pre-commit sanitization hook now bash 3.2 compatible (macOS default) — no longer fails silently
- marketplace.json version two releases behind (0.0.9-alpha → 0.1.0-beta)
- mcp-server/src/index.ts hardcoded version "1.0.0" never updated from scaffold
- marketplace.json typo: `knowedge-graph` → `knowledge-graph`
- README.md typo: `avaliable` → `available`

### Documentation
- Added v0.1.0-beta section to ROADMAP.md
- Synced CHANGELOG, ROADMAP, README to v0.1.0-beta

### Important Note
This is a beta release. API and behavior may change before a stable release.

---

## [0.0.10.4-alpha] - 2026-03-01

### Fixed
- **MCP Server Auto-Install on Plugin Cache Miss**
    - `hooks-master.sh` Section 1 previously skipped `npm install` when `dist/index.js`
      existed, even if `node_modules/` was absent (common after marketplace plugin install)
    - Split check into `NEEDS_INSTALL` (`node_modules/@modelcontextprotocol` missing) and
      `NEEDS_BUILD` (`dist/index.js` missing); each triggers independently
    - Plugin installs with pre-built `dist/` now auto-install deps on first session start
    - When both exist: Section 1 is a no-op (no performance regression)

**Branch**: `v0.0.10.4-fix-mcp-missing-node-modules`

---

## [0.0.10-alpha] - 2026-02-27

### Added
- **Skills System (v0.0.10.1)**
    - 5 auto-triggered context providers: `lesson-capture` (bug solved), `kg-recall` (past decisions), `session-wrap` (context limits), `adr-guide` (architecture decisions), `gov-execute-plan` (plan execution)
    - Skill auto-surfaces suggestions when trigger conditions detected in conversation
    - Reduces context overhead by ~46.9% via lazy-loading

- **Subagents for Heavy-Lift Tasks (v0.0.10.1)**

    - `knowledge-extractor` — Read-only parsing of large files; presents findings for user approval before writing
    - `session-documenter` — Git archaeology for session summaries with conventional commit format
    - Both operate in approval-gated mode; never auto-writes without user confirmation

- **Optional KG Backfill During Init (v0.0.10.2)**

    - New Step 1.10 in `/kmgraph:init`: "Would you like to backfill the knowledge graph from existing project context? [y/N]"
    - If yes: invokes `knowledge-extractor` to scan README, CHANGELOG, lessons-learned/, decisions/, and chat-history/
    - Extracts candidates and presents for user review before creating entries
    - Enables new users to inherit institutional knowledge immediately

- **Handoff Command (v0.0.10.3)**

    - New `/kmgraph:handoff` — Generate comprehensive project transition documentation
    - Creates 5 documents: START-HERE (current state), DOCUMENTATION-MAP (file inventory), SESSION-COMPILATION (recent work), OPEN-ISSUES (blockers), ARCHITECTURE-SNAPSHOT (codebase structure)
    - Purpose: Enable seamless knowledge transfer before context limits or developer transitions

- **Delegation Options for Heavy Reads (v0.0.10.3)**

    - Updated `/kmgraph:extract-chat`, `/kmgraph:session-summary`, `/kmgraph:update-graph` with guidance
    - When processing 10+ sessions or 50+ KB, suggests delegating to appropriate subagent
    - Reduces peak context usage for large operations

- **Documentation Configuration (v0.0.10.3)**

    - Moved CHANGELOG.md to top-level mkdocs navigation (was nested under Contributing)
    - Added LinkedIn icon to header (between GitHub and search) via custom theme override
    - Updated COMMAND-GUIDE.md with handoff section and new delegation patterns
    - Updated GETTING-STARTED.md with skills and subagents explanation and trigger table

### Changed
- **Commands Reference**

    - Added `/kmgraph:handoff` (new command)
    - Command count updated: 22 → 23 total commands
    - Install instructions now reference `kmgraph` namespace consistently

### Documentation
- Added "Skills and Subagents" section to GETTING-STARTED.md with trigger tables
- Added "Project Transitions & Onboarding" section to COMMAND-GUIDE.md
- Enhanced CHEAT-SHEET.md with delegation syntax examples
- Updated CLAUDE.md with Skills, Subagents, and Commit Format sections

**Commits across v0.0.10.0 through v0.0.10.3:**

- v0.0.10.0: Cleanup and workflow consolidation
- v0.0.10.1: Skills (5), Subagents (2), and KG backfill scaffolding
- v0.0.10.2: Integrated init backfill option (knowledge-extractor powered)
- v0.0.10.3: Handoff command, delegation blocks, documentation updates, theme customization

---

## [0.0.9-alpha] - 2026-02-27

### Added
- **Plugin Infrastructure & Onboarding**
    - Added `CLAUDE.md` to define project architecture, versioning rules, and strict AI constraints
    - Re-introduced `mcpToolSearch: true` in settings to enable lazy-loading and reduce token overhead
    - Step 0 ("Permissions") and Step 0.5 ("Migration Check") added to `INSTALL.md`

### Changed
- **Complete Namespace Migration**
    - Renamed namespace across all code, manifest, and documentation from `/kg-sis:` to `/kmgraph:`
    - `kg-sis` plugin disabled in settings; enabled `kmgraph` as the only active extension identifier
        - Uninstaller included
        - Might require clearing of local cache
- **Consolidated Automation Hooks**
    - Replaced 3 separate shell scripts with single `hooks-master.sh` invoking 3 isolated sections (config, lessons, memory)
    - Updated `hooks.json` to reduce plugin load overhead

### Fixed
- **Hook Security Audit (ADR-012)**
    - Applied word-splitting protections (quoted subshells) in `memory-diff-check.sh`
    - Validated strict avoidance of `eval`, network requests, and code-altering operations in all hooks
    - Ensured MEMORY.md limits conform exactly to ADR-004 logic (2,000 token limit)

### Documentation
- Created `ADR-012: Hook Security Model` defining rules for plugin script execution
- Added non-Claude platform instructions to `GETTING-STARTED.md` and `COMMAND-GUIDE.md`
- Fixed lingering references to legacy namespace in `NAVIGATION-INDEX.md` and UI test files

## [0.0.8.7-alpha] - 2026-02-22

### Added
- **Manual Documentation Updates & Security Fixes**
    - ROADMAP version history table: Complete chronological record v0.0.1-alpha through v0.0.8.6-alpha
    - ROADMAP footer: Updated to reflect v0.0.8.6-alpha current release

### Fixed
- **Security: npm audit vulnerabilities → 0 vulns**
    - Fixed ajv ReDoS vulnerability (GHSA-2g4f-4pwh-qvx6) in MCP server dependencies
    - Fixed hono timing comparison hardening (GHSA-gq3j-xvxp-8hrf) in MCP server dependencies
    - Rebuilt mcp-server/dist/ with patched packages
    - Updated mcp-server/package-lock.json with fixed versions

### Documentation
- Removed hardcoded version numbers to prevent docs becoming stale:

    - Changed "22 slash commands" → "slash commands" in index.md
    - Changed "7 MCP tools" → "MCP tools" in index.md

- Added clarity to Four Pillars reference: "Learn about the Four Pillars this project was built on"
- Simplified GETTING-STARTED.md heading format (removed "Path A" prefix)
- Updated Getting Started card: Specified "local IDE CLI coding assistant" for clarity on platform scope

**Branch**: `v0.0.8.7-alpha-manual-updates`
**Commits**:

- `ca59e184` - Docs: Remove hardcoded version numbers + clarifications
- `9830f8aa` - Build: Fix npm security vulnerabilities
- `949b04c1` - Docs: ROADMAP version history table
- `0f8c19b7` - Docs: ROADMAP MkDocs customization section
- `4e91d8e7` - Docs: CHANGELOG backfill v0.0.7-alpha through v0.0.8.4-alpha
- `c92e9f7e` - Docs: Getting Started card "local IDE CLI coding assistant"

## [0.0.8.6-alpha] - 2026-02-22

### Added
- **MkDocs Material Theme Customization (Phases 1-3)**
    - Material theme v9.7.0+ with 10+ navigation features enabled
    - Dark mode (slate scheme) as default with light mode fallback
    - Sticky navigation tabs (`navigation.tabs.sticky`)
    - Breadcrumbs above page titles (`navigation.path`)
    - Footer navigation with Next/Previous buttons (`navigation.footer`)
    - Integrated Table of Contents in left sidebar (`toc.integrate` + `toc.follow`)
    - Copy buttons on all code blocks (`content.code.copy`)
    - Search plugin configuration with autocomplete, highlighting, and sharing

- **Custom CSS Styling (400+ lines)**
    - Typography: Inter and JetBrains Mono from Google Fonts
    - Dark mode colors: Navy primary (#1a1a2e), cyan accent (#00d2ff)
    - Light mode colors: Blue primary (#003d82), orange accent (#ff6b35)
    - Glassmorphism header effect with backdrop blur (dark mode only)
    - WCAG AA contrast compliance for all color combinations
    - Enhanced code blocks, tables, admonitions, and search box styling
    - Print media support (hides navigation for exports)

- **Page Restructuring & Visual Enhancements**
    - Grid cards on index.md and GETTING-STARTED.md for visual navigation
    - Tabbed interface in COMMAND-GUIDE.md (6 command categories)
    - Mermaid diagrams: "Knowledge Capture Pipeline" (GETTING-STARTED.md)
    - Mermaid diagrams: "Four Pillars Relationships" (CONCEPTS.md)
    - All diagrams include accessibility attributes (accTitle, accDescr)
    - Neutral mermaid theme for proper rendering in both color schemes

- **Additional Experience Plugins**
    - `mkdocs-git-revision-date-localized-plugin` — "Last updated" timestamps on all pages
    - `mkdocs-glightbox` — Lightbox image/diagram viewing
    - `mkdocs-minify-plugin` — Asset compression for snappy performance
    - `mkdocs-roamlinks-plugin` — WikiLink support for knowledge entries

- **Social Links & Copyright**
    - GitHub: https://github.com/technomensch
    - LinkedIn: https://www.linkedin.com/in/marckaplan/
    - Copyright: "Staying in Sync"

### Fixed
- Mermaid diagram rendering in dark mode (removed hardcoded colors, adopted neutral theme)
- Light mode header styling (restored Material theme defaults)
- Grid card links accessibility (ensured descriptive text, no "click here")

### Documentation
- Updated STYLE-GUIDE.md with blockquote vs. admonition format guidance
- Moved FAQ under Commands section in mkdocs.yml navigation
- Added comprehensive Section 508 compliance documentation in STYLE-GUIDE.md

### Technical
- Updated `requirements.txt` with mkdocs-material>=9.7.0 and 4 plugins
- mkdocs.yml: 15+ navigation features, plugin configuration, theme palette setup
- Custom stylesheet: docs/stylesheets/extra.css (400+ lines)
- No core document rewrites or file splitting (MkDocs rendering enhancements only)

**Version**: 0.0.8.4-alpha → 0.0.8.6-alpha

## [0.0.6-alpha] - 2026-02-17

### Added
- Root `package.json` with `files` allowlist — implements npm-standard distribution
  hygiene so marketplace-installed plugin excludes developer-only content:
    - `docs/` (plugin developer's knowledge graph: decisions, lessons, KG entries)
    - `tests/` (internal test suite)
    - Root development files (ROADMAP.md, etc.)
  `docs/` directory remains in git unchanged; no path changes to commands or scripts.

### Fixed
- Stale `kg-config.json` path: `knowledge-graph-plugin/docs` → `knowledge-graph/docs`
  (repo was renamed in v0.0.3 but local config was never updated)
- Stale GitHub URLs: updated `knowledge-graph-plugin` → `knowledge-graph` in CHANGELOG
  footer, ROADMAP feedback links, README install example, tests/README, and scripts

### Documentation
- Added developer vs. distribution table to README.md
- Updated ROADMAP.md with v0.0.6-alpha section

**Version**: 0.0.5-alpha → 0.0.6-alpha

## [0.0.5-alpha] - 2026-02-17

### Added
- `/kmgraph:start-issue-tracking` command (19th command) — Full issue initialization
  workflow, fully ported from prior project and sanitized for cross-project portability
  and LLM-platform-agnostic use. Features:
    - Auto-detects parent branch, version from git tag, issue type, and next issue number
    from existing `issues/` directory
    - Smart defaults reduce interactive prompts to 1 (issue description only)
    - Creates structured directory under `{active_kg_path}/issues/{number}-{slug}/`
    - Generates `issue.md` with full metadata (title, type, branch, version, date, scope)
    - Git branch creation: `git checkout -b issue/{number}-{slug}`
    - Knowledge graph synchronization via `/kmgraph:update-issue-plan`
    - Integrates with `/kmgraph:link-issue` and `/kmgraph:meta-issue`
    - No project-specific dependencies; uses KG config for all path resolution

### Fixed
- `.gitignore` inline comments on pattern lines (3 paths were silently not being ignored
  because git does not support inline comments on pattern lines)
- Truncated marketplace slug `stayinginsync-knowledge-grap` (missing trailing `h`) in
  `.claude/settings.json` and plugin cache `settings.json` — caused plugin-not-found
  errors on every session start
- Dangling `/kmgraph:start-issue-tracking` references in `commands/update-issue-plan.md`
  (lines ~61 and ~203) now resolve to the newly created command
- First `SessionStart` hook entry (check-memory.sh) missing `comment` field
- Session-summary command markdown template embedded as raw prose instead of fenced
  code block, causing visual ambiguity between instruction and template content
- Standardized command frontmatter: removed `name` field from `recall.md`, `list.md`,
  and `session-summary.md` for consistency with all other 16 commands

### Removed
- Empty `mcp-server/.claude-plugin/` artifact directory (leftover from refactoring,
  risked being parsed as a nested plugin by plugin discovery tools)
- Orphaned root-level `node_modules/` directory (no root `package.json` exists;
  packages were installed by mistake at an earlier point)

### Documentation
- Added `docs/lessons-learned/architecture/.gitkeep` and
  `docs/lessons-learned/patterns/.gitkeep` to preserve empty tracked directories
- Updated ROADMAP.md with v0.0.5-alpha section
- Updated README.md version, status line, and command count (18 → 19)
- Added implementation plan: `docs/plans/v0.0.5-alpha-plan.md`

**Version**: 0.0.4-alpha → 0.0.5-alpha

## [0.0.4-alpha] - 2026-02-16

### Added
- **`/kmgraph:restore-memory` Command** - Restore archived MEMORY.md entries
    - Fuzzy search by entry title using `fuzzy-search-archive.sh` helper script
    - Restore by entry ID/index with `--id` flag
    - List all archived entries with `--list` flag
    - Preview entry content before restoring
    - Target section selection with `--section` flag (auto-detect or user-specified)
    - Dry-run mode with `--dry-run` flag for previewing without writing
    - Token limit checking (blocks if would exceed 2,000 tokens, warns if > 1,500)
    - Archive log restoration tracking (marks entries as "Restored: YYYY-MM-DD")
    - Commits both MEMORY.md and MEMORY-archive.md with descriptive message
- **Fuzzy Search Script** - `scripts/fuzzy-search-archive.sh`
    - Four-tier ranking strategy: exact match, starts-with, contains-all words, contains-any word
    - Case-insensitive search with word-based fuzzy matching
    - Returns ranked list of matching entry IDs and titles
- **Architecture Decision Record** - `docs/decisions/ADR-005-defer-memory-rules-engine.md`
    - Documents decision to defer rules engine and smart summarization to v0.0.5-alpha
    - Analyzes three options: rules+restore (medium scope), full automation (all features), restore only (minimal scope)
    - Rationale: Archive without restore is incomplete UX, rules need real-world patterns, maintain velocity

### Changed
- **Version**: 0.0.3-alpha → 0.0.4-alpha
- **Command Count**: 17 → 18 (added restore-memory)
- **`/kmgraph:archive-memory` Command** - Enhanced with restoration tracking
    - Archive log now shows restoration timestamps: "[Restored: YYYY-MM-DD]"
    - Restored entries remain in archive for historical record
    - Documents restore workflow and manual restoration process
- **knowledge-graph-usage skill** - Added restore workflow documentation
    - When to restore archived entries (context needed for current work)
    - Restore vs archive decision criteria
    - Integration with archive-memory command

### Documentation
- Added implementation plan: `docs/plans/v0.0.4-alpha-plan.md`
    - Complete 3-phase implementation breakdown
    - 27 verification checkboxes across 4 categories
    - Timeline estimation (2-3 days)
- Updated ROADMAP.md with v0.0.4-alpha section
- Updated README.md command count and status

### Deferred
- **MEMORY.md auto-sync rules engine** (deferred to v0.0.5-alpha)
    - YAML-based pattern matching for automated sync decisions
    - Global defaults + per-KG overrides
    - Confidence scoring system
- **Smart summarization** (deferred to v0.0.5-alpha)
    - LLM-powered entry consolidation
    - Batch processing or on-demand
    - Merge similar entries strategy

## [0.0.3-alpha] - 2026-02-16

### Added
- **`/kmgraph:archive-memory` Command** - Archive stale MEMORY.md entries to prevent bloat
    - Token-based staleness detection (90-day threshold, customizable)
    - Moves stale entries to MEMORY-archive.md with archive log
    - Shows tokens freed and current size after archival
    - Dry-run mode for previewing without writing
- **Autonomous Triggering in Knowledge-Graph-Usage Skill**
    - After lesson capture: Suggests `/kmgraph:update-graph` immediately
    - After significant commits: Detects fix/debug/pattern keywords, suggests capture within 30 minutes
    - Before problem-solving: Suggests `/kmgraph:recall` to check existing knowledge
- **Post-Commit Hook Template** - Detects lesson-worthy commits
    - Located in `core/examples-hooks/post-commit-lesson-suggestion`
    - Triggers on keywords: fix, solved, debug, implement, refactor, pattern, architecture
    - Optional installation via `/kmgraph:init` wizard (default: no)
- **SessionStart Hooks** - Three hooks for enhanced context
    - `recent-lessons.sh` - Displays lessons modified in last 7 days
    - `memory-diff-check.sh` - Notifies of MEMORY.md changes since last session
    - Both scoped to active KG, silent when no changes
- **Duplicate Detection Pre-Flight** - Step 1.1 in capture-lesson
    - Searches for similar lessons before content gathering
    - Offers merge (update existing), link (create with reference), or proceed (new)
    - Prevents knowledge fragmentation

### Changed
- **Version**: 0.0.2-alpha → 0.0.3-alpha
- **Command Count**: 16 → 17 (added archive-memory)
- **MEMORY.md Limits**: Line-based (250/300) → Token-based (1,500/2,000)
    - Token estimation: word_count × 1.3
    - Soft limit: 1,500 tokens (warning, sync continues)
    - Hard limit: 2,000 tokens (blocks MEMORY.md updates, suggests archive)
    - Replaced all line-based references in update-graph.md Step 7 and sync-all.md
- **capture-lesson.md Step 4.6** - Structured choice UI
    - "Extract now (recommended)" - Inline update-graph execution
    - "Manual later" - Deferred extraction
    - "Skip" - Batch via sync-all
- **update-graph.md** - Enhanced `--auto` flag behavior
    - Returns structured quality feedback when called from capture-lesson
    - Added `--edit-entry` flag for user review before saving
- **knowledge-graph-usage skill** - Added duplicate detection guidance (~150 words)
    - Search strategy before capturing
    - Merge vs create new decision criteria

### Fixed
- Token-based size limits more accurate than line-based (short vs long lines)
- MEMORY.md bloat prevention via archival system
- Knowledge fragmentation via duplicate detection

### Documentation
- Plan: `docs/plans/v0.0.3-alpha-plan.md` (257 lines, consolidated from 1,174)
- ROADMAP: v0.0.3-alpha section added with 3-phase breakdown
- Verification: All Phase 1, 2, 3 checkboxes marked complete

### Deferred to v0.0.4-alpha
- MEMORY.md auto-sync rules engine (YAML rules, confidence scoring)
- Smart summarization (LLM-powered entry consolidation)
- `/kmgraph:restore-memory` command (restore archived entries by ID)
- Per-KG config directories with `memory-sync-rules.yaml`

## [0.0.2-alpha] - 2026-02-16

### Added
- **Knowledge Graph Usage Skill** - Autonomous guidance for knowledge capture
    - 1,900-word lean SKILL.md with progressive disclosure
    - 5,800-word capture-patterns.md reference (problem-solution, architectural, meta-issue patterns)
    - 6,200-word command-workflows.md reference (10 detailed workflow patterns)
    - Triggers on phrases: "documenting lessons", "institutional memory", "we solved this before"
    - Proactive recognition of recurring problems and valuable insights
- **Plugin Knowledge Graph** - Plugin now documents itself (dogfooding)
    - Initialized KG in `docs/` with categories: architecture, debugging, patterns
    - Selective git strategy (commit shareable, gitignore personal notes)
    - First lesson captured: namespace-visibility-shadow-command-failure.md
    - Master index with chronological and tag-based navigation
- **Marketplace Branding** - Changed identifier from "(knowledge)" to "(tm-sis)"
    - Represents "technomensch-stayinginsync" publisher identity
    - Updated marketplace.json with new branding
    - README documentation of marketplace strategy

### Changed
- **Version**: 0.0.1-alpha → 0.0.2-alpha
- **Command Filenames**: Removed `knowledge-` prefix from all 16 command files
    - `knowledge-status.md` → `status.md` (all commands renamed)
    - Marketplace installation shows namespace correctly regardless of filename
    - Cleaner, more maintainable filenames
    - Git history preserved via rename detection
- **README**: Corrected command count from 17 to 16 (accurate count)
- **README**: Updated namespace documentation to reflect marketplace behavior
    - Documents two-location sync requirement for local testing
    - Explains Distribution Mode namespace handling
    - References captured lessons for detailed workflow
- **.gitignore**: Added selective KG strategy rules
    - Gitignore: docs/plans/, docs/sessions/, docs/chat-history/, docs/lessons-learned/debugging/
    - Commit: docs/lessons-learned/architecture/, docs/lessons-learned/patterns/, docs/lessons-learned/process/

### Fixed
- Filename typo: `knowledge-updat-issue-plan.md` → `knowledge-update-issue-plan.md`

### Documentation
- **Lesson 1**: Shadow command strategy failed with Gemini (cross-LLM incompatibility)
    - File: `docs/lessons-learned/debugging/namespace-visibility-shadow-command-failure.md`
    - Documented file prefix workaround as cross-LLM compatible solution
    - Updated with marketplace discovery (namespace works correctly regardless of prefix)
    - Cross-references local marketplace testing workflow lesson
- **Lesson 2**: Local marketplace testing requires two-location sync
    - File: `docs/lessons-learned/process/local-marketplace-testing-workflow.md`
    - Documents development directory vs marketplace cache locations
    - Provides rsync automation script for sync workflow
    - Explains Distribution Mode namespace behavior
- **Master Index**: Updated with 2 lessons total (debugging + process categories)
    - Chronological index with date-based navigation
    - Tag index with 9 unique tags (#testing, #marketplace, #plugin-development, etc.)
- Updated plugin validation criteria checklist in v0.0.2-validate-plugin.md plan

### Validation
- Plugin-validator: PASS with 0 critical issues
- All 16 commands validated
- Skill validated with proper progressive disclosure
- MCP server validated (7 tools, 2 resources)

## [0.0.1-alpha] - 2026-02-16

### Added

- Initial alpha release of Knowledge Plugin for Claude Code
- 16 commands for knowledge capture, recall, sync, and management
- Multi-KG support with per-category git strategies
- Git metadata tracking in lesson/ADR YAML frontmatter
- MCP server (7 tools + 2 resources) for cross-platform use
- Platform-agnostic core for non-Claude users (Cursor, Continue.dev, Aider, local LLMs)
- ~30 generalized examples + 10 documentation files
- SessionStart hook for MEMORY.md staleness detection
- Python chat extraction scripts (Claude + Gemini)
- Meta-issue tracking system for complex multi-attempt problems
- Bidirectional KG ↔ MEMORY.md synchronization
- Privacy-focused sanitization tools and documentation

### Changed

- **ARCHITECTURAL DECISION**: Migrated from `skills/` to `commands/` directory
    - Commands provide manual invocation (not autonomous)
    - Full workflow loading (not lazy-loaded)
    - Better suited for deterministic knowledge operations
- Updated plugin metadata (version 0.0.1-alpha, email, repository, license, keywords)
- Updated README with commands vs skills architecture documentation
- All command `name:` fields now include `knowledge:` namespace prefix for autocomplete

### Commands (renamed to "kmgraph" in v.0.0.10-alpha)

- `/kmgraph:init` - Initialize new knowledge graph with wizard
- `/kmgraph:list` - Display all configured knowledge graphs
- `/kmgraph:switch` - Change active knowledge graph
- `/kmgraph:add-category` - Add category to existing KG
- `/kmgraph:configure-sanitization` - Set up pre-commit hooks for sensitive data
- `/kmgraph:check-sensitive` - Scan KG for potentially sensitive information
- `/kmgraph:link-issue` - Link lesson to GitHub issue with bidirectional references
- `/kmgraph:status` - Display active KG status and quick reference
- `/kmgraph:capture-lesson` - Document lessons with git metadata
- `/kmgraph:recall` - Search across all KG systems
- `/kmgraph:update-graph` - Extract insights from lessons to KG
- `/kmgraph:sync-all` - Automated knowledge sync pipeline
- `/kmgraph:update-issue-plan` - Sync KG → plan → issue → GitHub
- `/kmgraph:session-summary` - Auto-document work sessions
- `/kmgraph:extract-chat` - Extract chat history from Claude/Gemini logs
- `/kmgraph:meta-issue` - Initialize meta-issue tracking for complex problems

### MCP Tools
- `kg_config_init` - Create KG directory structure + config entry
- `kg_config_list` - Read and return all KGs from config
- `kg_config_switch` - Update active KG in config
- `kg_config_add_category` - Add category directory + update config
- `kg_search` - Full-text search across KG files
- `kg_scaffold` - Create file from template with variable substitution
- `kg_check_sensitive` - Scan files against regex patterns

### MCP Resources
- `kg://config` - Current kg-config.json contents (read-only)
- `kg://templates/{name}` - Template files from core/templates/

## [Features under consideration for Future Release]

### Added
- Initial release of Knowledge Plugin for Claude Code
- 16 skills for knowledge capture, recall, sync, and management
- Multi-KG support with per-category git strategies
- Git metadata tracking in lesson/ADR YAML frontmatter
- MCP server (7 tools + 2 resources) for cross-platform use
- Platform-agnostic core for non-Claude users (Cursor, Continue.dev, Aider, local LLMs)
- ~30 generalized examples + 10 documentation files
- SessionStart hook for MEMORY.md staleness detection
- Python chat extraction scripts (Claude + Gemini)
- Meta-issue tracking system for complex multi-attempt problems
- Bidirectional KG ↔ MEMORY.md synchronization
- Privacy-focused sanitization tools and documentation

### Planned Features (v1.0.0)
- TBD

[Unreleased]: https://github.com/technomensch/knowledge-graph/compare/v0.2.1-beta...HEAD
[0.2.1-beta]: https://github.com/technomensch/knowledge-graph/compare/v0.2.0-beta...v0.2.1-beta
[0.2.0-beta]: https://github.com/technomensch/knowledge-graph/compare/v0.1.2-beta...v0.2.0-beta
[0.1.2-beta]: https://github.com/technomensch/knowledge-graph/compare/v0.1.1-beta...v0.1.2-beta
[0.1.1-beta]: https://github.com/technomensch/knowledge-graph/compare/v0.1.0-beta...v0.1.1-beta
[0.1.0-beta]: https://github.com/technomensch/knowledge-graph/compare/v0.0.11-alpha...v0.1.0-beta
[0.0.1-alpha]: https://github.com/technomensch/knowledge-graph/releases/tag/v0.0.1-alpha
