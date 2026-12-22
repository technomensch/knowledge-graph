# Knowledge Management Graph — Installation Guide

> **How to use this file:** Paste the entire contents of this document into any AI assistant (Claude Code, Cursor, Windsurf, Continue.dev, JetBrains AI, VS Code, Copilot, Aider, or any LLM). The assistant will detect the platform, install the appropriate components, and configure everything automatically.

---

## Instructions for the AI Assistant

You are installing the **Knowledge Management Graph** — a system for capturing lessons learned, architecture decisions, and institutional knowledge. Follow the steps below in order. Do not skip steps. Ask the user questions only where indicated.

---

> **Note:** The `commands/`, `skills/`, `agents/`, and `hooks/` directories are loaded exclusively
> by the Claude Code plugin system. If you are using Cursor, Windsurf, Continue.dev, JetBrains,
> VS Code, or any other tool, do not copy these directories — they will not work outside the plugin
> system. All cross-platform functionality is available through the MCP server as `kg_*` tools.
> Non-Claude-Code users: skip to **Step 2B**.

---

### Step 0: Verify Shell Access

This installer requires shell access to your local directory. You'll need to grant
the LLM permission to:
- Run shell commands
- Read/write files in your local directory

**Claude Code:** Grant permission when prompted
**Cursor/Windsurf:** Shell access enabled by default
**Continue.dev:** Enable in settings
**Other LLMs:** Not applicable (proceed to Manual Installation section)

**Quick Test:**
```bash
echo "Shell access: OK" && node --version && git --version
```

If this fails, you don't have shell access. Skip to Manual Installation section below.

```bash
# Check node and git are available
command -v node >/dev/null 2>&1 || echo "Node.js not found"
command -v git >/dev/null 2>&1 || echo "Git not found"
```

---

## Step 0.5: Check for Previous Installation (Skip if first install)

Run the scan below. **If the output is empty, skip this step entirely and proceed to Step 1.**
Only take action if stale references are found.

```bash
# Scan for prior versions of this tool
echo "=== Claude Code extension registry ==="
claude extension list 2>/dev/null | grep -E "knowledge|kg-sis|kmgraph" || echo "None found"

echo "=== MCP config files ==="
for f in \
  ~/.cursor/mcp.json \
  ~/.codeium/windsurf/mcp_config.json \
  ~/.continue/config.json \
  "$HOME/Library/Application Support/Claude/claude_desktop_config.json" \
  "$APPDATA/Claude/claude_desktop_config.json"; do
  [ -f "$f" ] && grep -l "knowledge-graph\|kg-sis\|kmgraph" "$f" 2>/dev/null && echo "STALE: $f"
done || echo "None found"
```

**If output is empty → skip to Step 1.**

**If stale references found → clean up before proceeding:**

| Location | Action |
|----------|--------|
| Claude Code (`settings.local.json` `enabledPlugins`) | Run `claude extension uninstall kmgraph` (current name) and/or `claude extension uninstall knowledge` / `claude extension uninstall kg-sis` (legacy names) |
| `~/.cursor/mcp.json` | Remove `"knowledge-graph"` or `"kg-sis"` server entry (do NOT overwrite the whole file) |
| `~/.codeium/windsurf/mcp_config.json` | Remove stale server entry |
| `~/.continue/config.json` | Remove stale server entry |
| `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) | Remove stale server entry |
| `%APPDATA%/Claude/claude_desktop_config.json` (Windows) | Remove stale server entry |
| `.vscode/mcp.json` (workspace) | Remove stale server entry |
| `~/.kmgraph/kg-config.json` | Update repo path if repo was renamed/moved |

After cleanup, re-run the scan to confirm zero results, then proceed to Step 1.

**Note:** Claude Code may cache the extension registry between sessions — restart Claude Code
after uninstalling before verifying.

**If using Claude Code — also check for manually-copied command files:**

```bash
echo "=== Manual command file conflicts (Claude Code only) ==="
COMMANDS_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/commands"
REPO_DIR="$(git rev-parse --show-toplevel 2>/dev/null || echo .)"
conflicts=0
for f in "$REPO_DIR/commands"/*.md; do
  [ -f "$f" ] || continue
  name=$(basename "$f" .md)
  [ -f "$COMMANDS_DIR/$name.md" ] && echo "CONFLICT: $COMMANDS_DIR/$name.md" && conflicts=$((conflicts+1))
done
[ $conflicts -eq 0 ] && echo "None found"
```

**If output is empty → skip to Step 1.**

**If conflicts found:**

These files were manually copied without the `kmgraph:` namespace prefix and will conflict with your existing commands. They are safe to remove — the plugin install does not touch `~/.claude/commands/` and existing commands will not be affected.

To fix:
```bash
# Remove each conflicting file (replace with actual paths from output above)
rm ~/.claude/commands/<name>.md

# Then install via the plugin system (commands are auto-namespaced as /kmgraph:*)
claude plugin install kmgraph
```

---

## Step 0.6: Upgrading from a Previous Version (Skip if first install)

If you have an existing KMGraph installation, **do not follow the full install steps below**. The upgrade path runs entirely through the init wizard.

### How to upgrade

**Claude Code users:**
```
/kmgraph:kmg-init
```
The wizard detects your existing knowledge graph and presents an upgrade menu:
```
A knowledge graph named "[name]" already exists at [path].
  1. See what's new — review improvements in this version, then decide what to apply
  2. Create a new, separate knowledge graph
  3. Re-initialize "[name]"
  4. Cancel
```
Choose **option 1**. The wizard inspects your actual install state and shows only what is missing or upgradeable for your specific setup — nothing is applied yet.

**MCP IDE users** (Cursor, Windsurf, Continue.dev, VS Code, JetBrains):
Use the `kg_upgrade` MCP tool to inspect and apply upgrades without leaving your IDE. See Step 3 for tool usage.

---

### What the upgrade wizard checks

The inspector runs four checks in order and reports what it finds before asking you to apply anything:

| Check | What it looks for |
|-------|-------------------|
| **a. Directories** | Missing subdirectories (`knowledge/`, `decisions/`, `sessions/`, etc.) |
| **b. Config fields** | Missing fields in `~/.kmgraph/kg-config.json` introduced in newer versions |
| **c. Templates** | Template files that have been updated or added since your install |
| **d. Platform split** | Claude-specific tool directives in `knowledge/rules.md` that belong in `CLAUDE.md` |
| **e. Wiki pass** | Bare `ADR-NNN`, `ENH-NNN`, `#NNN`, and lesson filename references not yet converted to `[[wiki links]]` — runs once per KG, skipped on re-run if already complete |

> **Re-running the wizard:** `/kmgraph:kmg-init` is safe to re-run at any time. It skips
> steps already complete (wiki pass, platform config, post-commit hook) and only
> offers items that are still pending for your install.

---

### Previewing changes before applying

**You are never committed until you confirm.** After the inspection report is shown, you choose how to proceed:

```
Apply all, pick individually, or skip?
  1. Apply all
  2. Let me choose which ones to apply
  3. Skip — my setup is already how I want it
```

**To preview all changes at once before anything is written:** choose **option 0** at the Apply/Choose/Skip menu, or invoke the command with the `--preview` flag:
```
/kmgraph:kmg-init --preview
```
The preview shows dirs that would be created, config field diffs, template diffs (line-by-line), and section-d lines with their target location — then prints "X changes would be applied. Nothing was written." and returns to the Apply/Choose/Skip menu.

**To preview each change individually:** choose option 2. Each upgrade item is presented as a separate yes/no prompt — you see what it will do before it runs.

**For the platform-split migration (check d) specifically:** even after choosing "Apply all", the wizard shows you the exact lines it detected in `rules.md` and offers three options before touching any file:
```
  a. Relocate automatically — move exactly the lines shown above to CLAUDE.md
  b. Show me the lines — I'll handle the edit manually
  s. Skip — leave both files unchanged
```
Option **b** lets you review and act on your own — nothing is written.

> **Full dry-run mode** is available: run `/kmgraph:kmg-init --preview`, or choose **option 0** at the Apply/Choose/Skip menu. The preview shows exactly what would change for each item — no files are written until you choose option 1 or 2 and confirm.

---

### What gets backed up

Before any content migration runs, the wizard archives the affected files to a timestamped restore point at `{KG_PATH}/.kg-archive-YYYYMMDD-HHMMSS/`. If anything goes wrong, you can restore manually from that directory. Run `/kmgraph:kmg-migration rollback <id>` to restore from any archive. Use `/kmgraph:kmg-migration list` to see available restore points.

---

### After migration: cleaning up leftover docs/ directories

After a successful docs/ → knowledge/ migration, empty subdirectories may remain under `docs/`. The upgrade wizard removes them automatically (step 4 of check e). To verify manually:

```bash
find docs/{decisions,enhancements,lessons-learned,issues,chat-history} -name "*.md" -type f 2>/dev/null | wc -l
```

If this returns `0`, all content has been migrated. Any empty dirs that remain can be safely deleted:

```bash
for subdir in decisions enhancements lessons-learned issues chat-history; do
  if [ -d "docs/$subdir" ]; then
    if find "docs/$subdir" -name "*.md" -type f | grep -q .; then
      echo "docs/$subdir/ still has .md files — do not delete"
    else
      rm -rf "docs/$subdir" && echo "Removed empty: docs/$subdir/"
    fi
  fi
done
```

---

### Upgrade path by version

| From version | What to expect |
|---|---|
| **v0.2.x** | Check d may offer to move tool directives from `rules.md` → `CLAUDE.md`. Checks a/b/c may add missing dirs, config fields, and new templates. |
| **v0.3.0–v0.3.4** | Check d only (if `rules.md` still has Claude-specific lines). All other checks are likely already satisfied. |
| **v0.3.5–v0.4.0** | No upgrade action required for a clean install in this range. Bug fixes, template/skill additions automatic after plugin reload. |
| **v0.4.1** | Security patch — no upgrade action required. Dependency overrides (`hono >=4.12.12`, `follow-redirects >=1.16.0`) are applied automatically on install. |
| **v0.4.2** | Bug fix — `triggers.md` now seeded during init. Run `/kmgraph:kmg-init` to add `triggers.md` to any KG initialized before this version. |
| **v0.5.1** | Tier abstraction — run `/kmgraph:upgrade` to add `platforms[]` tier_map to your `me.md` (fast/standard/powerful tier labels for platform-agnostic model selection). |
| **v0.5.2** | Shared tier resolver — no upgrade action required. `ai-model-tier-resolver` module is auto-used by all dispatchers after plugin reload. Run `/kmgraph:kmg-init` to add the `platforms[]` example block to your project `me.md` if missing. |
| **v0.5.3–v0.5.7** | No upgrade action required. Bug fixes and behavioral improvements (extract-chat, update-doc, profile auto-load, Stop hook dedup keying, sync-all/rules-capture/session-wrap, PreToolUse hook overrides) are automatic after plugin reload. |
| **v0.5.7.1** | Security patch — no upgrade action required. Dependabot dependency overrides applied automatically on install. |
| **v0.5.8** | No upgrade action required. Project-specific plan-routing rules, dispatcher relay, and MEMORY.md cascade fix are automatic after plugin reload. |
| **v0.5.9** | No upgrade action required. Decision governance recall enforcement, `brainstorm-recall` skill, and post-plan validation checklist are automatic after plugin reload. Optionally run `/kmgraph:upgrade` to add the "Recall in Plan Mode" rule to your `~/.kmgraph/plan-rules.md` if you have a split rules file. |
| **v0.5.9.2** | No upgrade action required. `start-issue-tracking` Step 5.0 (`gh issue create`) is automatic after plugin reload. `github-issue` frontmatter is now auto-populated in new issue/ENH specs. Existing specs with `github-issue: null` are not retroactively updated — create GitHub issues manually for those if needed. |
| **v0.5.9.3** | No upgrade action required. Three new advisory hooks (plan docs-impact check, pre-push version-sync, pre-push docs-scan gate, inline recommendation gate) are automatic after plugin reload. Optionally add `## Docs Impact` sections to existing plan files to silence the Gate 1 advisory. |
| **v0.5.10** | No upgrade action required. `start-issue-tracking` Step 1.2 improved UX and `continues_from` handoff field are automatic after plugin reload. |
| **v0.5.10.1** | No upgrade action required. Session summary operational sections, zone structure, one-file-per-day enforcement, and reduced handoff package are automatic after plugin reload. Run `/reload-plugins` to activate. Note: `--skip-sessions` flag for `/kmgraph:kmg-handoff` has been removed (SESSION-COMPILATION no longer generated). |
| **v0.5.10.2** | Codex CLI marketplace support added — no upgrade action required for existing Claude Code installs. Codex users: run `codex plugin marketplace add technomensch/knowledge-graph` then `codex plugin add kmgraph@knowledge-management-graph`. Security: `shell-quote` dependency pinned to `>=1.8.4` automatically on `npm install`. |
| **v0.5.10.3–v0.5.10.6** | No upgrade action required. Bug fixes and improvements are automatic after plugin reload. |
| **v0.5.10.7** | **⚠️ Breaking change (Tier 3 manual installers only):** Two renames in the plugin distribution. (1) `core/templates/` → `core/default-templates/`. (2) `core/default-templates/knowledge/` → `core/default-templates/concepts/`. Update any copy instructions that reference these paths. Plugin/marketplace users (Tier 1/2) unaffected — these paths are internal to the plugin distribution; your `knowledge/` directory is untouched. Existing installs: run `/kmgraph:kmg-init` (option 1 — Verify/upgrade) to auto-migrate starters and any `knowledge/knowledge/` nesting. |
| **v0.5.10.8–v0.5.11** | No upgrade action required. Security fix (esbuild HIGH in mcp-server) is automatic after plugin reload. |
| **v0.6.0** | Breaking change: all skill/command names now require the `kmg-` prefix. Search and replace `kmgraph:` to `kmgraph:kmg-` in existing personal `rules.md`, `triggers.md`, and config files. See ADR-053 for the full migration guide. |
| **v0.6.5–v0.6.17** | No upgrade action required. Bug fixes and improvements (init wizard directory scaffolding, upgrade inspector, POSIX hook compatibility, template handling, FTS5 indexing) and chat-extraction reliability fixes (message-loss, format-drift, gemini project-scoping, rebuild safety) are automatic after plugin reload. |
| **v0.6.18–v0.6.19** | No upgrade action required. `KG_CONFIG_PATH` hook behavior change (v0.6.18) and docs-site link fixes plus the completed `~/.kmgraph/` config-path migration across commands/agents/scripts (v0.6.19, no runtime behavior change beyond what v0.6.18 already introduced) are automatic after plugin reload. **⚠️ Advisory (v0.6.18):** if you ran `tests/test-hooks.sh` or `tests/test-stop-hook.sh` before v0.6.18 and the process was interrupted, check for unexpected `test-kg` entries with placeholder timestamps — the file to check is `~/.kmgraph/kg-config.json` if you've already upgraded past v0.6.19, or `~/.claude/kg-config.json` (legacy path) if not; the v0.6.19 migration carries stray entries forward rather than dropping them. Re-register your graphs via `/kmgraph:kmg-init` if needed. |
| **v0.6.20** | **⚠️ Advisory if you use cowork mode or global-topic KGs.** Cowork mode is retired from new setups (not reachable through real Claude Cowork's plugin surface — no runtime removal of your existing data). Global-topic KGs relocate from `~/.claude/knowledge-graphs/<name>/` to `~/.kmgraph/knowledge-graphs/<name>/`. Run the upgrade inspector (`/kmgraph:kmg-init`, option — Verify/upgrade) to detect existing cowork or legacy global-topic content and offer a one-time archive/copy-forward; nothing is silently moved or dropped. No action needed otherwise. |
| **v0.7.0** | **⚠️ Breaking: `.active`-based KG switching retired (ADR-067).** Graph resolution now derives from your current working directory (`resolveGraph`) instead of a global `active` pointer in `kg-config.json`; `kmg-switch` and `kg_config_switch` are gone. Run `kg_upgrade` (or `/kmgraph:kmg-init`, option — Verify/upgrade) to migrate: both the primary and any leftover legacy config are backed up to `~/.kmgraph/backups/` first, every graph with a reachable path is migrated to the new `status`/`statusChangedAt`/`graphId` schema, and the legacy `~/.claude/kg-config.json` file is removed as part of the same step (with confirmation). Graphs with an unreachable path are left unmigrated and listed under "Needs attention" rather than silently activated. See [Upgrading to v0.7.0](docs/troubleshooting/index.md#upgrading-to-v070-cwd-derived-resolution--config-schema-migration) for full detail. |
| **v0.7.1** | No upgrade action required. Fixes `handoff-file-tracing-gate.sh` hard-blocking every session that read a handoff package (relative-vs-absolute path mismatch) — automatic after plugin reload. |
| **v0.7.1.1** | No upgrade action required. Fixes `handoff-file-tracing-gate.sh` hard-blocking sessions run inside a git worktree (`CLAUDE_PROJECT_DIR` resolves to the main checkout; `REPO_ROOT` now resolved worktree-aware via `git rev-parse --show-toplevel` at the session cwd) — automatic after plugin reload. |
| **v0.7.1.2** | No upgrade action required. Fixes `handoff-file-tracing-gate.sh` still hard-blocking worktree sessions when the handoff package itself (gitignored `handoff-packages/`) was generated in a different checkout — automatic after plugin reload. |
| **v0.7.1.3** | No upgrade action required. `kmg-update-profile` now requires explicit approval before writing any profile file; `kmg-extract-chat` now requires `--project=<name>` or `--confirm-unscoped` (fails closed instead of silently merging every project's sessions) — automatic after plugin reload. |
| **v0.7.1.4** | No upgrade action required. `kmg-paperwork-audit` gains a new Step 5 — a mechanical check for meta-issue "Attempts" paperwork drift (folder↔log-header invariant, README entry size guardrail) — automatic after plugin reload. |
| **v0.7.2** | Three new retroactive `kg_upgrade` backfix categories — run them if you are affected: `plan-status-drift` (plans in `knowledge/plans/` whose Safety Header `STATUS` was frozen at "STOPPED"; mirror drift against the `~/.claude/plans/` copy is auto-repaired, inferring status from branch-merge history is report-only and never auto-applied), `diff-blank-reconstruction` (session summaries left with a permanently blank "files changed" section by the `main`-hardcoding bug fixed in the same release), and `capture-corruption` (files already written with a doubled filename/ADR-number prefix or a doubled `---` frontmatter block). Run `kg_upgrade` (or `/kmgraph:kmg-init`, option — Verify/upgrade) to apply; every backfix that rewrites existing files now passes through one shared `confirmBackfixCategory()` consent gate first, and the wizard can now reach every category instead of only the original 6. **⚠️ Behavior change:** `kg_capture` now rejects an already-prefixed title with a validation error before writing — update any caller that sends one. Everything else (`kmg-create-adr`/`create-adr-agent` dispatch collapse, plan Safety Header lifecycle states, default-branch detection for `git diff main...HEAD`, `kg_capture` frontmatter/filename guard gaps, dependency bumps, stale `docs/plans/` reference fixes) is automatic after plugin reload. |
| **v0.7.3** | No upgrade action required. Prompt-hardening pass on shipped instruction files in `commands/`, `skills/`, and `agents/` (bare rule-word absolutes rewritten as if-then statements, agent-mechanics and internal-file-name disclosure wording harmonized across five sibling skills, an explicit correction/redaction path added to the session-summary Accumulated Narrative zone) — instruction wording only, no runtime behavior change, automatic after plugin reload. See [ADR-069](knowledge/decisions/ADR-069-prompt-hardening-project-instruction-files.md). |
| **v0.7.4** | **⚠️ Upgrade action needed if either migration applies to you — neither happens automatically.** Two new opt-in `kg_upgrade` categories: `stale-fts5-index-format` rebuilds a project-local search index still sitting at the pre-v0.7.4 name-only path (project-local FTS5 index files moved from `~/.kmgraph/index/projects/<name>.db` to `~/.kmgraph/index/projects/<name>-<pathHash>.db` as part of the `kg_search` same-name index-collision fix; until it is rebuilt an old index is no longer read and `kg_search` falls back to a correct but slower linear scan — plain `kg_fts5_rebuild` does the same job). `stale-handoff-packages-location` migrates any leftover `./handoff-packages/<date>/` folders into `knowledge/handoffs/<date>/` following the `kmg-handoff` default-path fix. Run `kg_upgrade apply` with the category you want (or `/kmgraph:kmg-init`, option — Verify/upgrade). Both are non-destructive, fire only when there is something to migrate, and need no `confirmBackfix`; neither fires for the personal graph, whose index path (`~/.kmgraph/index/personal.db`) is unchanged. Ask `kg_fts5_status` for a graph's authoritative index path rather than reconstructing the filename by hand. Remaining fixes (dead `docs/issue-tracker.md` reference, `kmg-handoff` auto-invoking `session-summary-agent` when the day has no summary, `kmgraph:recall` → `/kmgraph:kmg-recall` in hook-injected instructions) are automatic after plugin reload. |
| **v0.7.4.2** | Upgrade action available, not required: new opt-in `kg_upgrade` category `connect-unregistered-graph` registers an existing unregistered folder in place (no re-scaffold, no template writes) — the way out if `kg_config_init` ever refused to scaffold over a folder you already had `decisions/`/`lessons-learned/` content in. Reuses an orphaned `.kmgraph-id` marker's existing `graphId` when present (preserves continuity); otherwise derives a unique name from the directory basename. Not yet reachable from the `/kmgraph:kmg-init` wizard — run `kg_upgrade` with `apply: ["connect-unregistered-graph"]` directly (MCP or CLI). Goes through the same registration hard-block/broad-ancestor-warning guard as `kg_config_init` and the CLI's `runInit`. Remaining fixes (scaffold template routing corrected to match the wizard exactly, a scaffold-then-refuse file leak closed on both the MCP-native and CLI init paths) are automatic after plugin reload. |
| **v0.7.10** | No upgrade action required. Docs-build broken-link checking is now hard-fail (`onBrokenLinks: 'throw'`) — relevant only if you maintain a fork of this repo's own docs site, not to consumer projects using the plugin. |
| **v0.7.11** | Upgrade action available, not required: the new `kg_upgrade` category `frontmatter-schema` migrates relationship fields in your knowledge graph's frontmatter to flat, unambiguous wikilinks and adds `status_category`. It is inspect-first and needs your approval step by step (steps 1–4 are approved separately); a `.bak` copy is kept beside every rewritten file. New entries written by `kg_capture` and `/kmgraph:kmg-start-issue-tracking` use the new shape automatically, and both `github_issue` and the older `github-issue` spelling are read for one release. |
| **v0.7.12** | Upgrade action available, not required: the new `kg_upgrade` category `chat-history-refilter` copies `chat-history/` into `chat-history/backups/` and marks itself done, so it runs once. Older Claude chat history is missing the messages you typed as plain text; the repair itself runs the next time you use `/kmgraph:kmg-extract-chat`, which shows a notice, asks which project the history belongs to, and changes nothing until you say yes. A plain `--rebuild` now makes its own full backup first. New: run `/kmgraph:kmg-extract-chat` inside a Claude Code cloud session to download your cloud chats as `-claude-cloud` files (see CHANGELOG.md). |
| **v0.7.5–v0.7.8** | No upgrade action required. See [CHANGELOG.md](CHANGELOG.md) for full per-version detail; v0.7.8 was never released under its own version number (rolled into v0.7.9's release, below). |
| **v0.7.9** | Upgrade action available, not required: if your `rules.md` has the `<!-- kmgraph-defaults -->` block from a version before ADR-037's content fix, `kg_upgrade` (or the new standalone `/kmgraph:kmg-upgrade` command) now offers an additive-only retrofit that appends the missing Knowledge Governance section into your existing block — never touches anything else you've written, and refuses (reports, doesn't guess) if your file has duplicate, orphaned, or malformed markers. Also new: a per-tool-call warning inside the MCP server itself if your session's process is still running older code than what's installed on disk (closes issue-32) — no action needed, just reload when told to. Everything else (standalone `/kmgraph:kmg-upgrade` command, Claude Code/Gemini CLI session-start upgrade nudges, `checkVersionMismatch` downgrade-wording fix, `lastAppliedVersion` auto-advance on a clean inspect) is automatic after plugin reload. |

After the wizard completes, your existing lessons, ADRs, sessions, and chat history are untouched.

---

## Step 0.7: First Install, Pre-Existing `knowledge/` Folder (read even if you skipped Step 0.6)

**This is for you if:** you have never installed KMGraph before, but you landed in a
repo where `knowledge/` (or another registered KG path) is already populated —
`decisions/`, `lessons-learned/`, `sessions/` checked in by someone else's KMGraph
use. Step 0.6 above is labeled "skip if first install" — that label is about *your*
prior install, not about content that's already there. If this is your situation,
keep reading before proceeding to Step 1.

**How you'd know:** a `README.md` at the root of that folder, written by KMGraph
itself, explaining that the folder is a KMGraph knowledge graph and naming the
plugin and the `/kmgraph:kmg-init` command — that's what leads a reader here.
(Graphs created before that README existed get one via the opt-in
`missing-root-readme` `kg_upgrade` category — run `kg_upgrade apply` with that
category, or `/kmgraph:kmg-init`, option — Verify/upgrade. It is not applied
automatically.)

**Will installing here overwrite or merge with what's already there?** No — nothing
blindly re-scaffolds over existing content:

- **Claude Code users:** `/kmgraph:kmg-init`'s existing-graph detection (the same
  mechanism described in Step 0.6) also fires on disk content alone. Finding
  `decisions/` or `lessons-learned/` under the target path routes the wizard into
  the same Verify/Upgrade flow used for version upgrades instead of scaffolding
  fresh — even though this is the first time *you* have run the wizard against
  this folder. That refusal-to-overwrite is real, but Verify/Upgrade's own
  parameters are documented as coming from an existing `kg-config.json` registry
  entry, which a first-time, genuinely unregistered folder does not have. **This
  is a known gap, not a self-service fix:** the wizard reliably detects and
  refuses to overwrite, but it does not currently complete an automated connect
  for this exact case either — treat the refusal as protection against
  scaffolding over someone else's content, not as a pointer to a working
  automated connect flow.
- **MCP IDE users** (Cursor, Windsurf, Continue.dev, VS Code, JetBrains): the
  `kg_config_init` tool refuses to scaffold when it finds `decisions/` or
  `lessons-learned/` content that isn't already registered on your machine. Its
  error message names `kg_upgrade` as the next step — as of v0.7.4.2 that's a
  real, working path, not a dead end: run `kg_upgrade` with
  `apply: ["connect-unregistered-graph"]` (see the v0.7.4.2 row in the table
  above) to register the folder in place, with no re-scaffold and no template
  writes. It isn't automatic — you have to name the category explicitly, and
  `kg_config_init` still won't do it for you — but it's a self-service fix now,
  not just a refusal.

Proceed to Step 1 below — the rest of the install walks you through this
automatically once you reach the init step (Step 3).

---

### Step 1: Detect Platform


Check which AI coding environment is active by running these detection commands:

```bash
# Check for Claude Code
which claude 2>/dev/null && echo "PLATFORM=claude-code"

# Check for Codex CLI
which codex 2>/dev/null && echo "PLATFORM=codex"

# Check for platform-specific directories
[ -d ".cursor" ] && echo "PLATFORM=cursor"
[ -d ".windsurf" ] && echo "PLATFORM=windsurf"
[ -d ".continue" ] && echo "PLATFORM=continue"
[ -d ".idea" ] && echo "PLATFORM=jetbrains"
[ -f ".vscode/mcp.json" ] && echo "PLATFORM=vscode-claude"

# Check for Claude Desktop config
[ -f "$HOME/Library/Application Support/Claude/claude_desktop_config.json" ] && echo "PLATFORM=claude-desktop"
[ -f "$APPDATA/Claude/claude_desktop_config.json" ] && echo "PLATFORM=claude-desktop"
```

**If Claude Code is detected**, go to **Step 2A** (fast path).
**If Codex CLI is detected**, go to **Step 2A-Codex** (marketplace path).
**If any MCP-capable IDE is detected** (Cursor, Windsurf, Continue.dev, JetBrains, VS Code, Claude Desktop), go to **Step 2B** (MCP path).
**If no IDE is detected**, ask the user which platform they use. If it supports MCP, go to **Step 2B**. Otherwise, go to **Step 2C** (template-only path).

---

### Step 2A: Claude Code Installation (Fast Path)

Claude Code supports full plugin installation with all 22 commands, hooks, agents, and MCP tools.

**Ask the user:**

```
How would you like to install the Knowledge Management Graph?

1. Marketplace install (recommended) — installs from the plugin registry
2. Local install — clone the repo and load from disk
```

**If marketplace install (option 1):**

```bash
claude plugin install knowledge
```

**If local install (option 2):**

```bash
git clone https://github.com/technomensch/knowledge-graph.git
cd knowledge-graph/mcp-server && npm install && npm run build && cd ..
```

Then instruct the user to launch Claude Code with the plugin directory:

```bash
claude --plugin-dir /path/to/knowledge-graph
```

**After installation, go to Step 2A.1 (Optional: install context-mode), then Step 3.**

#### Step 2A.1: Install context-mode (Optional — Claude Code only)

context-mode is a companion plugin that keeps the conversation cleaner when syncing large knowledge graphs. When installed, `kmg-backfill` offloads file reading to a background process — only a short summary returns to the conversation. Nothing changes if it is not installed.

Ask the user:

```
Would you like to install context-mode for cleaner conversations during large syncs? (y/N)
```

**If yes:**

```bash
claude plugin install context-mode
```

After installing, restart Claude Code. No further configuration is needed — kmgraph detects context-mode automatically.

---

### Step 2A-Codex: Codex CLI Marketplace Installation

Codex supports full plugin installation with all 22 commands, skills, and MCP tools via the marketplace.

```bash
codex plugin marketplace add technomensch/knowledge-graph
codex plugin add kmgraph@knowledge-management-graph
```

Skills and MCP tools activate immediately after install. **After installation, go to Step 3.**

> **Note:** If you also use Claude Code, the same knowledge graph and MCP server are shared — no separate configuration needed.

#### If Stale After Update

If you update the plugin and commands or tools appear stale, clear the local plugin cache:

```bash
rm -rf ~/.codex/plugins/cache/knowledge-management-graph/kmgraph/
codex plugin uninstall kmgraph
codex plugin marketplace add technomensch/knowledge-graph
codex plugin add kmgraph@knowledge-management-graph
```

Then restart Codex.

---

### Step 2B: MCP IDE Installation (Cursor, Windsurf, Continue.dev, JetBrains, VS Code, Claude Desktop)

This path installs the MCP server, which provides every `kg_*` tool for knowledge management: `kg_config_init`, `kg_config_list`, `kg_config_add_category`, `kg_resolve`, `kg_search`, `kg_scaffold`, `kg_check_sensitive`, `kg_relationship_scan` (read-only scan for issue/enhancement notes that share a file but declare no relationship), and `kg_fts5_rebuild` (build or refresh a search index for faster, relevance-ranked results) among others. Builds a dual-DB index stored at `~/.kmgraph/index/personal.db` (personal KG) or `~/.kmgraph/index/projects/<name>-<pathHash>.db` (project KG — the path digest keeps two projects that share a KG name from sharing one index file). Run `kg_fts5_status` to see the exact path for a given graph.

#### 2B.1: Check Prerequisites

```bash
git --version    # Requires git
node --version   # Requires Node.js 18+
npm --version    # Requires npm
```

**If Node.js is not installed or below version 18:**

Tell the user:
```
Node.js 18+ is required for the MCP server. Install it from https://nodejs.org/
After installing Node.js, run this installation again.
```

If the user cannot install Node.js, go to **Step 2C** (template-only path).

#### 2B.2: Clone and Build

```bash
git clone https://github.com/technomensch/knowledge-graph.git
cd knowledge-graph/mcp-server
npm install
npm run build
```

Verify the build succeeded:

```bash
[ -f dist/index.js ] && echo "BUILD_SUCCESS" || echo "BUILD_FAILED"
```

If the build failed, show the error output and ask the user to resolve it before proceeding.

#### 2B.3: Configure IDE

Determine the absolute path to the MCP server entry point:

```bash
echo "$(cd knowledge-graph/mcp-server && pwd)/dist/index.js"
```

Store this as `MCP_SERVER_PATH`.

**Write the MCP configuration to the correct location based on the detected platform:**

**Cursor** — Write to `~/.cursor/mcp.json`:
```json
{
  "mcpServers": {
    "knowledge-graph": {
      "command": "node",
      "args": ["MCP_SERVER_PATH"]
    }
  }
}
```

⚠️ **After modifying MCP config, restart your IDE** for changes to take effect.

**Windsurf** — Write to `~/.codeium/windsurf/mcp_config.json`:
```json
{
  "mcpServers": {
    "knowledge-graph": {
      "command": "node",
      "args": ["MCP_SERVER_PATH"]
    }
  }
}
```

⚠️ **After modifying MCP config, restart your IDE** for changes to take effect.

**Continue.dev** — Add to `~/.continue/config.json` under the `mcpServers` key:
```json
{
  "mcpServers": [
    {
      "name": "knowledge-graph",
      "command": "node",
      "args": ["MCP_SERVER_PATH"]
    }
  ]
}
```

⚠️ **After modifying MCP config, restart your IDE** for changes to take effect.

**JetBrains** — Instruct the user:
```
Open Settings → Tools → AI Assistant → MCP Servers → Add Server:
  Name: knowledge-graph
  Command: node
  Args: MCP_SERVER_PATH
```

⚠️ **After modifying MCP config, restart your IDE** for changes to take effect.

**VS Code (Claude extension)** — Write to `.vscode/mcp.json` in the workspace:
```json
{
  "servers": {
    "knowledge-graph": {
      "command": "node",
      "args": ["MCP_SERVER_PATH"]
    }
  }
}
```

⚠️ **After modifying MCP config, restart your IDE** for changes to take effect.

**Claude Desktop** — Add to the config file:
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "knowledge-graph": {
      "command": "node",
      "args": ["MCP_SERVER_PATH"]
    }
  }
}
```

**Important:** Replace `MCP_SERVER_PATH` with the actual absolute path from the earlier step. If the config file already exists, merge the `knowledge-graph` entry into the existing `mcpServers` object — do not overwrite the file.

**After configuration, go to Step 3 (Initialize Knowledge Graph).**

---

### Step 2C: Template-Only Installation (No MCP Support)

For platforms that do not support MCP (Aider, GitHub Copilot, local LLMs, or environments without Node.js), install the templates and directory structure directly.

#### 2C.1: Clone Repository

```bash
git clone https://github.com/technomensch/knowledge-graph.git
```

#### 2C.2: Create Knowledge Graph Directory Structure

**Ask the user:**

```
Where should the knowledge graph be stored?

1. Current project directory (./docs/) — for project-specific knowledge
2. Home directory (~/.kmgraph/) — for cross-project knowledge
3. Custom path — enter a path
```

Store the chosen path as `KG_PATH`.

```bash
mkdir -p "$KG_PATH/knowledge"
mkdir -p "$KG_PATH/lessons-learned/architecture"
mkdir -p "$KG_PATH/lessons-learned/process"
mkdir -p "$KG_PATH/lessons-learned/patterns"
mkdir -p "$KG_PATH/decisions"
mkdir -p "$KG_PATH/sessions"
mkdir -p "$KG_PATH/chat-history"
```

#### 2C.3: Copy Templates

```bash
REPO_PATH="./knowledge-graph"

# Knowledge templates
for f in patterns.md gotchas.md concepts.md architecture.md workflows.md index.md; do
  [ -f "$REPO_PATH/core/default-templates/concepts/$f" ] && cp "$REPO_PATH/core/default-templates/concepts/$f" "$KG_PATH/knowledge/"
done

# Lesson templates
for f in README.md lesson-template.md; do
  [ -f "$REPO_PATH/core/default-templates/lessons-learned/$f" ] && cp "$REPO_PATH/core/default-templates/lessons-learned/$f" "$KG_PATH/lessons-learned/"
done

# ADR templates
for f in README.md ADR-template.md; do
  [ -f "$REPO_PATH/core/default-templates/decisions/$f" ] && cp "$REPO_PATH/core/default-templates/decisions/$f" "$KG_PATH/decisions/"
done

# Session template
[ -f "$REPO_PATH/core/default-templates/sessions/session-template.md" ] && cp "$REPO_PATH/core/default-templates/sessions/session-template.md" "$KG_PATH/sessions/"
```

#### 2C.4: Create Configuration

```bash
mkdir -p "$HOME/.kmgraph" 2>/dev/null
cat > "$HOME/.kmgraph/kg-config.json" << 'CONFIGEOF'
{
  "version": "1.0.0",
  "graphs": {
    "KG_NAME": {
      "name": "KG_NAME",
      "path": "KG_PATH",
      "type": "project-local",
      "categories": [
        { "name": "architecture", "prefix": null, "git": "commit" },
        { "name": "process", "prefix": null, "git": "commit" },
        { "name": "patterns", "prefix": null, "git": "commit" }
      ],
      "createdAt": "TIMESTAMP",
      "status": "active",
      "statusChangedAt": "TIMESTAMP",
      "graphId": "GRAPH_ID"
    }
  },
  "sanitization": {
    "enabled": false,
    "patterns": [],
    "action": "warn"
  }
}
CONFIGEOF
```

Replace `KG_NAME` with the user's chosen name, `KG_PATH` with the actual path, and `TIMESTAMP` with the current ISO 8601 timestamp (use the same value for `createdAt` and `statusChangedAt`). Replace `GRAPH_ID` with a freshly generated UUID (e.g. `uuidgen` or `python3 -c "import uuid; print(uuid.uuid4())"`) — it's this graph's permanent identity, used to detect duplicate registrations. `status` should be `"active"` so the graph is writable; `kg_config_init` uses this same status/statusChangedAt/graphId shape when it creates a config for you.

#### 2C.5: Create Instructions File

Write a `.kg-instructions.md` file to the KG directory root so the user's AI assistant knows how to work with the knowledge graph:

```markdown
# Knowledge Graph Instructions

This directory contains a knowledge graph for capturing lessons learned,
architecture decisions, and institutional knowledge.

## Directory Structure

- `knowledge/` — Core knowledge files (patterns, concepts, architecture)
- `lessons-learned/` — Problem/solution pairs organized by category
- `decisions/` — Architecture Decision Records (ADRs)
- `sessions/` — Session summaries
- `chat-history/` — Extracted chat logs

## How to Capture a Lesson

Create a new markdown file in `lessons-learned/<category>/` using this pattern:

**Filename:** `Lessons_Learned_<Topic>.md`

**Template:**
- Title: Descriptive title of the lesson
- Problem: What went wrong or needed solving
- Solution: How it was resolved
- Root Cause: Why the problem occurred
- Prevention: How to prevent recurrence
- Tags: Relevant keywords

## How to Create an ADR

Create a new file in `decisions/` following the `ADR-template.md` pattern.

## Configuration

The knowledge graph config is stored at `~/.kmgraph/kg-config.json`.
```

**After creating the instructions file, go to Step 3 (Initialize Knowledge Graph).**

---

### Step 3: Initialize Knowledge Graph

**For Claude Code (Step 2A):**

Run the initialization command:
```
/kmgraph:kmg-init
```

This will prompt for KG name, location, and categories. Follow the wizard.

**For MCP IDEs (Step 2B):**

Use the MCP tool to initialize:
```
Call the kg_config_init tool with:
  name: (ask user for a name, e.g., "my-project")
  kgPath: (ask user for a path, e.g., "./docs" or "~/.kmgraph")
```

**For template-only installations (Step 2C):**

The configuration was already created in Step 2C.4. Verify it exists:

```bash
cat "$HOME/.kmgraph/kg-config.json"
```

---

### Step 4: Verify Installation

Run these checks to confirm everything is working:

**Check config exists:**
```bash
[ -f "$HOME/.kmgraph/kg-config.json" ] && echo "CONFIG_OK" || echo "CONFIG_MISSING"
```

**Check directory structure:**

Call the `kg_resolve` MCP tool to get the graph's path (issue-41: this previously read
`c.graphs[c.active]` via a raw `node -e` one-liner — a pre-ADR-067 pattern that no longer
reflects how any graph is actually selected; `kg_resolve` resolves from the current
directory instead). Take the returned `path` as `$KG_PATH`, then check its subdirectories:

```bash
[ -d "$KG_PATH/knowledge" ] && echo "DIRS_OK" || echo "DIRS_MISSING"
[ -d "$KG_PATH/lessons-learned" ] && echo "LESSONS_OK" || echo "LESSONS_MISSING"
[ -d "$KG_PATH/decisions" ] && echo "DECISIONS_OK" || echo "DECISIONS_MISSING"
```

**For MCP IDEs, verify the MCP server responds:**
```
Call the kg_config_list tool. It should return the knowledge graph created in Step 3.
```

**If any check fails**, review the steps above and correct the issue before proceeding.

---

### Step 5: Capture First Lesson

The knowledge graph is ready. Encourage the user to try it immediately:

**For Claude Code:**
```
Try capturing your first lesson now. Think of a problem you recently solved — a bug fix,
a configuration issue, or a design decision. Run:

/kmgraph:kmg-capture-lesson

The wizard will walk you through documenting it.
```

**For MCP IDEs:**
```
Try creating your first lesson now. Think of a problem you recently solved.
Use the kg_scaffold tool:

  template: "lessons-learned/lesson-template.md"
  outputPath: "<your-kg-path>/lessons-learned/architecture/Lessons_Learned_My_First_Lesson.md"
  variables: { "TITLE": "My First Lesson", "CATEGORY": "architecture" }

Then open the generated file and fill in the Problem, Solution, and Root Cause sections.
```

**For template-only installations:**
```
Try creating your first lesson now. Copy the lesson template:

cp <kg-path>/lessons-learned/lesson-template.md \
   <kg-path>/lessons-learned/architecture/Lessons_Learned_My_First_Lesson.md

Open the new file and fill in:
- Title: A descriptive title
- Problem: What went wrong
- Solution: How you fixed it
- Root Cause: Why it happened
- Prevention: How to avoid it next time
```

---

## Platform Capabilities Reference

| Capability | Claude Code | MCP IDEs | Template-Only |
|-----------|-------------|----------|--------------|
| Capture lessons | Full wizard | MCP scaffold tool | Manual template |
| Search knowledge | Full-text recall | MCP search tool | Manual grep |
| Create ADRs | Full wizard | MCP scaffold tool | Manual template |
| Auto-link lessons to ADRs | Automatic | Manual | Manual |
| Session summaries | Full wizard | MCP scaffold tool | Manual template |
| Sensitive data scanning | Command + MCP | MCP tool | Not available |
| 22 slash commands | All available | Not available | Not available |
| Hooks and agents | All available | Not available | Not available |

---

## Manual Installation (No Shell Access Required)

If you don't have shell access, follow these steps manually:

### 1. Download the repository
- Clone or download as ZIP from [GitHub repo](https://github.com/technomensch/knowledge-graph)
- Extract to preferred location (e.g., `~/tools/knowledge-graph/`)
- Note the full path

### 2. (Claude Code only) Install as Extension

- Open Claude Code marketplace
- Search for "kmgraph" or "knowledge graph"
- Install and enable

### 3. (MCP Platforms) Configure MCP Server

**For Cursor:**
- Open `.cursor/mcp.json` in text editor
- Add entry for this tool (see [COMMAND-GUIDE.md](docs/COMMAND-GUIDE.md) for config format)
- Restart Cursor

**For Windsurf:**
- Open `~/.codeium/windsurf/mcp_config.json` in text editor
- Add entry for this tool
- Restart Windsurf

**For Continue.dev:**
- Open `~/.continue/config.json` in text editor
- Add entry under `mcpServers`
- Restart Continue.dev

**For VS Code:**
- Open `.vscode/mcp.json` in workspace
- Add entry for this tool
- Restart VS Code

**For Claude Desktop:**
- macOS: Open `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: Open `%APPDATA%/Claude/claude_desktop_config.json`
- Add entry under `mcpServers`
- Restart Claude Desktop

**For JetBrains:**
- Open Settings → Tools → AI Assistant → MCP Servers → Add Server
- Restart JetBrains IDE

### 4. Available Commands

Commands are available as reference documentation. Copy their content into your LLM:

- `/kmgraph:kmg-init` — Initialize a new knowledge graph
- `/kmgraph:kmg-capture-lesson` — Capture a lesson learned
- `/kmgraph:kmg-recall` — Search across all knowledge
- `/kmgraph:kmg-session-summary` — Generate session summary
- `/kmgraph:kmg-create-adr` — Create architecture decision record

See [COMMAND-GUIDE.md](docs/COMMAND-GUIDE.md) for complete command reference.

---

## Troubleshooting


**MCP server won't start:**
- Verify Node.js 18+: `node --version`
- Verify build succeeded: `ls knowledge-graph/mcp-server/dist/index.js`
- Check for build errors: `cd knowledge-graph/mcp-server && npm run build`

**IDE doesn't see MCP tools:**
- Restart the IDE after adding MCP config
- Verify the path in the config file is absolute (not relative)
- Check IDE-specific MCP documentation for additional setup steps

**Config file not found:**
- Verify `~/.kmgraph/kg-config.json` exists
- Run the init step again if needed

**Templates not copied:**
- Verify the repo was cloned successfully: `ls knowledge-graph/core/default-templates/`
- Copy templates manually if needed

---

## Links

- **Repository:** https://github.com/technomensch/knowledge-graph
- **Documentation:** See `docs/` directory in the repository
- **MCP Server:** See `mcp-server/` directory for the Model Context Protocol integration

## Credits

- This installation approach is inspired by the [Mintlify `install.md` standard](https://mintlify.com/docs/quickstart) — a self-contained markdown file that any AI assistant can parse and execute for automated setup.
- Tier 1 installation is powered by the [Claude Code Plugin System](https://docs.anthropic.com/en/docs/claude-code/plugins), which provides the richest experience with full command, hook, and agent support.
