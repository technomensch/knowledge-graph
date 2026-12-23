# Related Issues, ENHs & PRs

Links between this meta-issue and the enhancement specs / PRs it tracks.

**Last Updated:** 2026-12-22

---

## Tracking ENH

All six bugs below are tracked under one umbrella: [ENH-038](../../../enhancements/ENH-038/ENH-038-specification.md). Consolidated 2026-07-09 — this saga previously had six separate ENH numbers for one feature area, which the user flagged as working against the repo's own purpose of keeping related content findable in one place. Each bug's full original spec is preserved verbatim, not deleted — only the top-level ENH directory is retired.

## Per-Bug Specs (now under `attempts/`, not `enhancements/`)

### ENH-038: Subagent message loss + Gemini format-drift + Codex audit
- **File:** [../attempts/001-enh-038/specification.md](../attempts/001-enh-038/specification.md)
- **Relationship:** Origin of the saga. Fixed in v0.6.16.
- **Attempts Referenced:** Attempt 001.

### ENH-043: No rebuild mode; pre-fix files stay corrupted
- **File:** [../attempts/002-enh-043/specification.md](../attempts/002-enh-043/specification.md)
- **Relationship:** Second defect — incremental-append uuid-dedup permanence prevents re-flattening existing output. `--rebuild` added; real-data repair run (9 recovered / 42 unrecoverable). Same file/subsystem, different root cause from ENH-047.
- **Attempts Referenced:** Attempt 002.

### ENH-044: Gemini `--project` filter silently ignored
- **File:** [../attempts/005-enh-044/specification.md](../attempts/005-enh-044/specification.md)
- **Relationship:** Cross-project contamination — confirmed real (`career-prism` merged into `knowledge-graph` output). **Fixed (v0.6.17).** `.json`/`.jsonl` scoping shipped first (`bf1cb51c`/`1b2269cf`); real-data testing then found `.pb`/hash-named-directory contamination was still possible, closed fail-closed per [ADR-062](../../../decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md) (`126d98ce`/`faa393d6`), re-verified against real data.
- **Attempts Referenced:** Attempt 005.

### ENH-045: Codex incremental mtime-skip bug
- **File:** [../attempts/006-enh-045/specification.md](../attempts/006-enh-045/specification.md)
- **Relationship:** Same anti-pattern already removed from Claude's extractor, never ported to Codex. Fixed in v0.6.17.
- **Attempts Referenced:** Attempt 006.

### ENH-046: Gemini `.pb` extractor dated sessions by file mtime
- **File:** [../attempts/007-enh-046/specification.md](../attempts/007-enh-046/specification.md)
- **Relationship:** Sibling — same failure *class* (date-derivation reliability) but in the Gemini extractor. Resolved in v0.6.17.
- **Attempts Referenced:** Attempt 007.

### ENH-047: Multi-day date-bucketing defect (Claude)
- **File:** [../attempts/008-enh-047/specification.md](../attempts/008-enh-047/specification.md)
- **Relationship:** Newest and most impactful defect in this saga — whole session file dated by its first message. **Unfixed.**
- **Attempts Referenced:** Attempt 004.

## Pre-Existing Specs (Predate This Saga)

### ADR-044: Split oversized daily chat-history files (2026-04-23)
- **File:** [../../../decisions/ADR-044-split-oversized-chat-history-files.md](../../../decisions/ADR-044-split-oversized-chat-history-files.md)
- **Relationship:** Original spec for when/how a daily output file gets split into `-part1.md`/`-part2.md`/… (900 KB / 30,000-line threshold). Not part of this saga's bug list, but every fix here that touches `chat_extractor_base.py`'s output-path/dedup logic must stay compatible with it. ENH-038 found and fixed an incompatibility (dedup scanning only the last split part); ENH-047 was verified against a split-day fixture for the same reason (`tests/test-extraction-multiday.sh` Step 4).

## Decisions Produced By This Saga

### ADR-062: Gemini .pb/hash-dir project scoping fails closed (2026-07-10)
- **File:** [../../../decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md](../../../decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md)
- **Relationship:** Records the fail-closed decision that closed ENH-044's remaining `.pb`/hash-dir contamination vector — leaking foreign content in is a trust-boundary violation, excluding unattributable own content is benign and recoverable.

---

## Pull Requests

### PR #160: v0.6.16 subagent extraction fix
- **URL:** https://github.com/technomensch/knowledge-graph/pull/160 (verify org/repo)
- **ENH:** ENH-038
- **Outcome:** Merged.

---

## Branches

- `v0.6.16-update-claude-extract-chat-for-sub-agents` (merged) — ENH-038.
- `v0.6.17-fix-extract-chat-rebuild` (merged, PR #162, `8c56070a`, 2026-07-10) — ENH-043 / ENH-044 / ENH-045 / ENH-046 / ENH-047.
- `v0.6.18-*` (not yet branched) — post-merge regression findings (rebuild data-loss, Gemini fail-open hex-dir leak, etc.) — see meta-issue README "Post-Merge Regression Findings" section.

---

## Continuous Tracking

- v0.6.17 merged 2026-07-10. Post-merge Fable review of the merged diff (same day) found 6 new findings, targeted for v0.6.18 — see meta-issue README.
- Keep the per-bug status table in [ENH-038's spec](../../../enhancements/ENH-038/ENH-038-specification.md) in sync with these files.

## Third wave (2026-12): typed prompts dropped
### GitHub issue #270: Claude extractor drops plain-string user messages
- **File:** [../attempts/010-issue-270/specification.md](../attempts/010-issue-270/specification.md)
- **Relationship:** Third wave of the saga. Claude Code stores a typed prompt as a plain string, which the extractor read one character at a time and dropped silently; the first fix then let in records Claude Code writes itself. Fixed on branch `v0.7.12-fix-extraction-string-content` (PR pending).
- **Attempts Referenced:** Attempt 010.
- **Decision record:** [ADR-074](../../../decisions/ADR-074-safe-chat-history-repair-backups-and-separate-cloud-files.md).
### ENH-066: Export Claude Code cloud sessions as downloadable chat files
- **File:** [../../../enhancements/ENH-066/ENH-066-specification.md](../../../enhancements/ENH-066/ENH-066-specification.md)
- **Relationship:** Built on the same branch (a cloud session has no local log, so extraction run there produced nothing). Cloud files are separate time-stamped `-claude-cloud` files; chat history is never committed from the cloud.
