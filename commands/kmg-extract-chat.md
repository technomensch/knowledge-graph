
<!-- Updated: 2026-06-12 -->

# Extract Chat History

Automates the extraction of chat history from local Claude (.jsonl), Gemini (.json/.jsonl/.pb), and Codex CLI (.jsonl) log files.

---

## Delegation Option

For multi-session history extraction (10+ sessions or 100+ KB chat logs), consider delegating to the `knowledge-extractor` subagent:

```bash
/kmgraph:kmg-extract-chat --delegate knowledge-extractor
```

The `knowledge-extractor` subagent reads and parses the raw chat logs so they never consume your main context; the coordinator session then runs `run_extraction.py` to archive the parsed output into `chat-history/`. This command does **not** extract lessons or decisions — for that, run `/kmgraph:kmg-backfill` afterward.

---

## Usage

```bash
/kmgraph:kmg-extract-chat [-claude | -gemini]
/kmgraph:kmg-extract-chat --source codex
/kmgraph:kmg-extract-chat --source all
/kmgraph:kmg-extract-chat --output-dir=<path>
/kmgraph:kmg-extract-chat -claude --output-dir=<custom-path>
/kmgraph:kmg-extract-chat -claude 2026-02-20 through 2026-02-21
/kmgraph:kmg-extract-chat --today
/kmgraph:kmg-extract-chat --project=knowledge-graph
/kmgraph:kmg-extract-chat --source codex --after=2026-01-01
```

---

## Options

**Source selection:**
- `-claude`: Extract only Claude Code session history (shorthand for `--source claude`)
- `-gemini`: Extract only Antigravity/Gemini session history (shorthand for `--source gemini`)
- `--source codex`: Extract only Codex CLI sessions from `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`; outputs `YYYY-MM-DD-codex.md`
- `--source all`: Extract Claude and Gemini sessions; does **not** include Codex (use `--source codex` explicitly)
- (no option): Extract all available Claude and Gemini history (same as `--source all`)

**Output:**
- `--output-dir=<path>`: Override output directory (default: active KG's chat-history/)

**Date filtering:**
- `--today`: Extract only today's sessions (convenience flag)
- `--date=YYYY-MM-DD`: Extract only sessions from a specific date
- `--after=YYYY-MM-DD`: Extract sessions from this date onwards (inclusive)
- `--before=YYYY-MM-DD`: Extract sessions up to and including this date

**Filtering:**
- `--project=<fragment>`: Filter to sessions from a specific project (path fragment match against `~/.claude/projects/<name>/`)
- `--confirm-unscoped`: Required whenever `--project` is omitted (ENH-061 / [ADR-062](../knowledge/decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md)'s amendment). Omitting `--project` merges chat-history sessions from **every project on the machine**, not just the current repo — the extractor now fails closed and refuses to run without either `--project=<name>` or this explicit acknowledgment. Applies to all four `--source` values (`claude`/`gemini`/`codex`/`all`), since the unscoped-merge failure mode is structural to every extractor's session-directory glob, not Claude-specific. Interactive terminals get a y/N prompt instead of a hard refusal; Claude Code's own invocations (no tty attached) always need the flag.
- **Worktree note (Claude only):** a git worktree gets its own separate `~/.claude/projects/` directory (naming conventions for this are inconsistent — don't rely on the directory name). If `--project=<name>` matches both a repo's main checkout and one or more of its worktrees, the run proceeds (you did explicitly scope something) but prints a composition notice — "N session file(s) from `<cwd>`" per distinct working directory matched — so a multi-worktree merge is never silent. Re-run with a worktree's own specific name to scope to just that one.

**Rebuild:**
- `--rebuild`: Force a clean overwrite/flatten of every date in scope, ignoring existing incremental state — repairs pre-fix corrupted output (ENH-043). **Claude-only.** `--rebuild --source gemini` or `--source codex` prints a warning and is otherwise ignored; `--rebuild --source all` (or the default, no `--source`) only rebuilds the Claude portion — Gemini remains incremental (in practice this matters little, since Gemini's extractor already fully overwrites each date's output on every normal run). Prior content at a rebuilt date is backed up aside (dot-hidden, timestamped, up to 3 most recent kept), never deleted before the new content is confirmed written. An existing split `YYYY-MM-DD/` subfolder is moved aside whole only when it holds nothing but this date's Claude parts; the folder is shared with Gemini, Codex and cloud files, so when anything else is in it only the Claude parts are moved aside. A plain `--rebuild` also takes a verified full backup of `chat-history/` into `chat-history/backups/` first (newest 5 kept) and stops if it cannot; afterwards it prints a per-day check against that backup (safe / lost N messages / can't verify) and never restores or deletes anything by itself — `check_extraction_health.py --restore-day DATE BACKUP CHAT` puts a day back. A shell loop that rebuilds one date at a time makes one full copy per call, so use a single `--after/--before` run.

**Cloud sessions (run inside a Claude Code cloud session):**
- `--project`, `--date`, `--after`, `--before` and `--today` select your cloud sessions, and the output is a download (one `.md`, or a zip) instead of files in `chat-history/`. `--output-dir`, `--rebuild`, `--source gemini|codex|all`, `--confirm-unscoped` and `--delegate` are not available there. See "Cloud sessions" under Execution Steps.

---

## How it works

The workflow runs the centralized Python extraction script located at `${CLAUDE_PLUGIN_ROOT}/core/scripts/run_extraction.py`.

### Claude Extraction

1. **Scans:** `~/.claude/projects/` for activity logs (.jsonl files)
2. **Merges:** By date into `YYYY-MM-DD-claude.md`
3. **Output:** `{output_dir}/YYYY-MM-DD-claude.md`

**Example output paths:**
- Active KG: `{active_kg_path}/chat-history/2026-02-12-claude.md`
- Custom: `/custom/path/2026-02-12-claude.md`

### Gemini Extraction

1. **Scans:** `~/.gemini/tmp/` for session logs — both `session-*.json` (pre-0.42.0, single JSON object per file) and `session-*.jsonl` (0.42.0+, line-delimited streaming format; the Gemini CLI switched formats mid-session on 2026-05-13) — plus `~/.gemini/antigravity/conversations/` for `.pb` files
2. **Merges:** By date into `YYYY-MM-DD-gemini.md`
3. **Output:** `{output_dir}/YYYY-MM-DD-gemini.md`

**Protobuf support:**
- Requires `blackboxprotobuf` library (optional)
- Falls back to JSON-only if protobuf library not installed
- **`.pb` session dating (ENH-046):** with `blackboxprotobuf` installed, a `.pb` session is dated from a plausible timestamp found inside its own decoded content, not the file's mtime (mtime is unreliable for a `.pb` file that's been copied, moved, or restored from backup after the conversation happened). Whenever content-based dating isn't available for a session — the library isn't installed, decoding fails, or no plausible timestamp is found in the decoded content — extraction prints a loud, counted warning and falls back to file mtime; it does not fail silently.

**`--project` scoping and `.pb`/hash-named directories (fail-closed, ADR-062):** `.pb` files under `~/.gemini/antigravity/conversations/` carry no per-project path — nothing can positively attribute one to a project. Hash-named directories under `~/.gemini/tmp/` (opaque names matching `^[0-9a-fA-F]{16,}$`, case-insensitive) are detected and excluded *before* any `--project` substring match runs, so a hex-valued `--project` filter can never accidentally fragment-match one into the results. So whenever `--project=<name>` is set, **all** `.pb` sessions and **all** hash-named-directory sessions are excluded from output — never leaked in as unattributed guesses — with a visible skip notice (count + reason) printed every time, never silently. Unscoped extraction (no `--project`) is unaffected and includes everything as before. See [ADR-062](../knowledge/decisions/ADR-062-gemini-pb-project-scoping-fail-closed.md).

### Codex CLI Extraction

1. **Scans:** `~/.codex/sessions/YYYY/MM/DD/` for `rollout-*.jsonl` files
2. **Parses:** UTC timestamps in each turn, converted to local date and time
3. **Merges:** By local date into `YYYY-MM-DD-codex.md`
4. **Output:** `{output_dir}/YYYY-MM-DD-codex.md`

**Notes:**
- Codex is not included in `--source all` pending date-semantics validation across platforms — use `--source codex` explicitly
- System injection turns (internal Codex context) are filtered out of the output
- Large file splitting and incremental append behavior apply the same as Claude/Gemini extraction

---

## Execution Steps

### Cloud sessions (when `CLAUDE_CODE_REMOTE_SESSION_ID` is set)

`CLAUDE_CODE_REMOTE_SESSION_ID` is set inside a Claude Code cloud container and is not set in a local CLI session, even one under Remote Control. **If it is set, follow only this section and skip Step 0, Step 0.5, the Gemini note and every other local step below** (a cloud container has no `~/.claude/projects` logs and chat history is never committed from the cloud). If it is not set, nothing in this section applies.

Check that `${CLAUDE_PLUGIN_ROOT}/core/scripts/extract_claude_cloud.py` exists. If it does not, stop and say: "The kmgraph plugin isn't available in this cloud environment; install or update it there and run this again." Do not improvise a replacement.

1. **Options.** Supported: `--project`, `--date`, `--after`, `--before`, and `--today` (means `--date` with today's date; `--date D` and `--today` both mean `--after D --before D`). Anything else stops with a message naming it: `--output-dir`, `--rebuild`, `--source gemini|codex|all`, `--confirm-unscoped`, `--delegate`, and the "date through date" form (say: use `--after` and `--before`).
2. **Scope — ask for anything missing before reading anything; assume nothing.** `--project` is always required (a cloud run never reads every project's sessions), and at least one date option is required. If either is missing, ask for it. Never default to "everything" or to "the current repo". Create a fresh working folder for this run (`TMP=$(mktemp -d)`), so a second run in the same session never re-packages an earlier run's files.
3. **Choose the sessions.** Page `list_sessions` (limit 100) and keep sessions whose `updated_at` is on or after `--after` and whose `created_at` is on or before `--before`. For each, call `get_session` and match `--project`: case-insensitive, the value must appear in `session_context.sources[0].git_repository.url` or `session_context.outcomes[0].git_repository.git_info.repo`. If nothing matches, list the repository names found and ask which one; do not guess. A session with no repository information (a Remote Control session shows only a model) cannot be matched: list those and ask whether to include them. The session you are running in is listed too, marked "this session"; ask whether to include it. **Project threads are not in `list_sessions`.** If this environment has a tool that lists a project's threads (entries carry `thread_id`, `session_id`, `title`, `created_at`, `last_activity_at`), page it too and apply the same date test (`last_activity_at` on or after `--after`, `created_at` on or before `--before`). A thread has no repository information, so list the threads and ask which to include, as for Remote Control sessions. Read a thread's events with `list_events`, passing its `session_id` exactly as the thread list gives it; if the tool refuses that id, say so and stop. If no thread-list tool exists, say that project threads could not be checked. Then show the chosen sessions and threads (title, dates) and ask the user to confirm before reading any events. (Listing and `get_session` read only metadata; no messages are read until the user confirms.)
4. **Read the events.** For each confirmed session, page `list_events` backward from the newest (`limit` 100; use the `kinds` option for `user` and `assistant` only if the tool has it) until `has_more` is false or absent, or the oldest message `timestamp` is before `--after`. **Size guard:** after 40 pages for one session (about 4,000 events) stop and ask whether to continue or narrow the dates. Save each page's `{"ccr": ...}` JSON object (the response without its leading text notice) to `$TMP/events/<session-number>/<page-number>.json`, writing exactly what the tool returned and editing nothing. If the tool returns a rendered text view instead of raw JSON (rows marked "start only", indented lines), stop and tell the user the cloud tool's output is not raw JSON; do not convert it.
5. **Convert, package, deliver.**
   1. `python3 ${CLAUDE_PLUGIN_ROOT}/core/scripts/extract_claude_cloud.py "$TMP/events" --output-dir "$TMP/out"` with the same `--date/--after/--before` the user gave.
   2. `python3 ${CLAUDE_PLUGIN_ROOT}/core/scripts/package_cloud_chat.py "$TMP/out" --out-dir "$TMP/download"`. If it exits 1 ("nothing to package"), tell the user "No messages were found for these options." and stop.
   3. Deliver the printed file with whichever tool exists: `SendUserFile`, else the thread-reply attach option. If neither exists, say so plainly; do not paste file contents into the chat unless the user asks. Never write into the repository and never commit.
   4. Tell the user: "Done: {N} messages on {D} days from {S} sessions. Download: {file}. On your computer put it in your project's `knowledge/chat-history/` folder (the folder your local runs write to): a zip already has the right folders inside, and a single `.md` goes in that folder's `YYYY-MM/` subfolder. Then run your usual local command with your usual project, for example `/kmgraph:kmg-extract-chat --project <name>`: it removes any message you already have locally and never changes your local day files."
   5. If a Remote Control session was in the export, add: "its cloud copy can start a few minutes after the real start, so your local file stays the complete one."

Exporting the same day again is safe: every export is its own time-stamped `-claude-cloud` file, and the next local run removes messages that are already saved.

---

### Step 0: Resolve Target Graph

**Skip this step entirely** if `--output-dir` is present in the user's invocation. When the
user has named an output folder, intent is unambiguous — proceed directly to Step 1. A
`--project`-only invocation still resolves the graph here, because Step 0.5 needs `$kg_path`
and `$kg_name`.

Otherwise, resolve the graph directly from the current working directory:

```
kg_resolve
```

There is no separate "active" pointer left to disagree with cwd (issue-41: this step
previously read `.active`, derived a project root from it, and compared that against
`pwd` — the pre-ADR-067 `KG_MISMATCH` pattern; `kg_resolve` derives the graph from cwd
directly, so there's nothing left to mismatch). Take the returned `path` as `$kg_path`
and its `name` as `$kg_name`, for Step 0.5 and Step 1.

**If `kg_resolve` errors** (no graph registered for this directory): tell the user and
offer `/kmgraph:kmg-init` to create one, or suggest `--output-dir` to name an output
folder explicitly. Do not run `mkdir` or the extraction script until resolved.

---

### Step 0.5: First-Run Repair Check (ENH-043; extended in v0.7.12)

**Skip this step entirely** if any of `--date`, `--after`, `--before`, `--output-dir` or `--rebuild` is present, if `--source` is `gemini` or `codex`, or if `${kg_path}/chat-history` does not exist — a targeted run shouldn't trigger a global repair check. A `--project`-only run does **not** skip this step: it uses its `--project` value as the scope below. (`$kg_path` and `$kg_name` come from Step 0.)

```bash
chat_history="${kg_path}/chat-history"
```

**Scope.** Everything below runs scoped to the project the history was built with — an unscoped run would mix other repos' chats into a day. Resolve `$scope` in this order: `project_filter` from `${chat_history}/.kmg-extract-state.json`; else the `--project` value given; else propose a default and ask the user to confirm or change it. Default: take the repo that contains `$kg_path`, turn every non-alphanumeric character of its path into `-` (this is how Claude Code names folders under `~/.claude/projects`), and offer the last two path parts joined with `-` (for example `GitHub-career-ops`); check it against `ls ~/.claude/projects` and list the matches if there are several. Always pass it as `--project="$scope"` (a value starting with `-` breaks argument parsing in the two-argument form).

**Two checks, evaluated together.** If neither holds, call `write_last_extract_version(chat_history, installed_version)` and continue to Step 1 silently.

- **Check A (ENH-043, detection unchanged):** read the installed plugin version (`.claude-plugin/plugin.json`'s `.version`) and the stamped one (`read_last_extract_version(chat_history)`, default `"0.0.0"`). Compare **numerically, not as strings** (so `0.6.9 < 0.6.17`). A holds when the installed version is ≥ 0.6.17, the stamped version is < 0.6.17, and `python3 ${CLAUDE_PLUGIN_ROOT}/core/scripts/check_extraction_health.py --dates-only "$chat_history" --source-root ~/.claude/projects` lists at least one date.
- **Check B (v0.7.12):** `${chat_history}/.kmg-extract-state.json` does not have `refilter_0712_done` set to `true` or `"skipped"` (`"backed-up"` still counts as pending), and `chat-history/` holds a local Claude day file (`YYYY-MM-DD-claude.md` or `-claude-part-NN.md`) outside `backups/`.

**If either holds, run one script, dry run first. Never loop `--rebuild` per date.** The backup is taken by the `--apply` run itself, only when there is something to repair, so a run that finds nothing to do copies nothing.

1. **Dry run:** `python3 ${CLAUDE_PLUGIN_ROOT}/core/scripts/repair_chat_history.py "$chat_history" --project="$scope" --kg-name "$kg_name"` (read-only, no backup yet) prints `repair summary: rebuild=A merge=B current=C skip=D` and lists the untouched days. `nothing to repair; stamped done` → continue silently. `nothing repairable; not stamped` → show the list of untouched days with options (3) and (4) only (option (4) is offered here too, since there is no repair to run first). Exit 2 → tell the user the scope matched no sessions, ask for a different scope, and stamp nothing. Exit 1 → show the error.
2. **Notice** (fill in the counts; if Check A also held, add: "An older version also dropped some messages when a conversation used background sub-agent helpers; the same repair covers that."):

   > Heads up — an earlier version of this extractor skipped messages you typed as plain text, so some days in your Claude chat history are missing your side of the conversation. I can add them back. First I'll copy your chat-history folder into `chat-history/backups/`. Then, for each day: if rebuilding it loses nothing already saved, I rebuild it; if some of that day's session logs have since been rotated away by Claude Code, I add only the missing messages (they appear in an "Incremental Update" block at the end of that day); days with no source logs, or older files I can't verify, I leave untouched and list for you. Scope: **{scope}**. Want me to: **(1)** do it now · **(2)** tell me more first · **(3)** skip for now?

3. **(1)** → run the same command with `--apply`. It takes a verified backup into `chat-history/backups/` first (exit 1 → stop, show the error, nothing was changed), then repairs. Exit 3 prints the days it restored from the backup because a saved message would have been lost — show them; nothing is stamped, so it can be retried. **(3)** → rerun with `--mark-skipped`. **(2)** → explain, then re-offer (1) and (3):

   > Claude Code stores a prompt you typed in a different form than the one this extractor used to read, so those prompts were dropped without any error, and normal re-runs could never add them back. The newest version reads them. For each saved day I compare what's saved with a fresh extraction: if the fresh one has everything that's saved, I replace the day; if some of the day's session logs are gone, I only add what's missing; if I can't tell, I leave it alone. Claude Code also rotates out old session logs on its own — that's not something you did wrong — which is why some days can only be partly repaired, and why I copy your folder first.

4. **Option (4) — use a backup of the session logs:** offered after (1) finished (or at once when nothing was repairable), and only if the dry run listed untouched days. Tell the user the exact folder to look for — derive `<repo-name>` from the actual project path (do not hardcode): "Look for a backup of `~/.claude/projects/-Users-<you>-GitHub-<repo-name>/` from around the affected dates — Time Machine, Backblaze, or any full-disk backup would have it. If you find one, tell me the restored path." Then rerun the `--apply` command with `--source-root "<restored-path>"` (it takes a fresh backup of the current state first). It never runs before (1), so days whose logs are still live are repaired first.
5. **Finish:** call `write_last_extract_version(chat_history, installed_version)` once (it keeps the other state keys), then continue to Step 1.

This replaces Check A's old per-date `--rebuild` loop, which had no shrink guard and whose calls exited 1 from Claude Code (they passed no `--project` and no `--output-dir`). Legacy day files with no message markers are now listed as untouched instead of rebuilt, because rebuilding them could shrink a day.

**Gemini gets a separate, different notice — not this flow.** When `--source gemini` or `--source all` is used **without `--project`**, and none of `--date`, `--after`, `--before`, `--output-dir` or `--rebuild` is present, print this one-line note before extraction runs, then continue normally:

> Your Gemini history may mix in other projects' conversations (a known scoping gap, ENH-044). Re-run with `--project=<name>` for clean, scoped output going forward.

No backup guidance for Gemini — nothing is lost, so recovery framing would be misleading; the fix is forward-looking (`--project` scoping on the next run), not a rebuild of past output.

---

### Step 1: Determine Output Directory

**Default behavior (no --output-dir):**

If `$kg_path` is already set (Step 0 ran and resolved it — it always does here, since
Step 0 is skipped only for `--output-dir`), reuse it — no need to re-resolve. If it is
somehow unset, resolve it now:

```
kg_resolve
```

```bash
# Use the resolved graph's chat-history/ subdirectory
output_dir="${kg_path}/chat-history"
```

**If --output-dir provided:**
```bash
# Use custom path
output_dir="$custom_path"
```

**Create directory if needed:**
```bash
mkdir -p "$output_dir"
```

### Step 2: Determine Source Flag

```bash
# Parse user input
case "$input" in
  *-claude* | *--source\ claude*)
    source_flag="claude"
    ;;
  *-gemini* | *--source\ gemini*)
    source_flag="gemini"
    ;;
  *--source\ codex*)
    source_flag="codex"
    ;;
  *)
    source_flag="all"
    ;;
esac
```

### Step 2.5: Parse Date Range from User Input

Translate any date constraints from the user's invocation into `$date_flags`:

| User input | Resulting flags |
|------------|----------------|
| `--today` | `--today` |
| `--date=2026-02-20` | `--date=2026-02-20` |
| `--after=2026-02-20` | `--after=2026-02-20` |
| `2026-02-20` (bare date) | `--date=2026-02-20` |
| `2026-02-20 through 2026-02-21` | `--after=2026-02-20 --before=2026-02-21` |
| `2026-02-20 to 2026-02-21` | `--after=2026-02-20 --before=2026-02-21` |
| `--project=knowledge-graph` | `--project=knowledge-graph` |
| (no date) | (empty — extracts all) |

Store results as `$date_flags` variable.

### Step 3: Run Python Extraction Script

**Execute with environment variable for output directory:**

```bash
# Set output directory via environment variable
export KG_OUTPUT_DIR="$output_dir"

# Run extraction
python3 ${CLAUDE_PLUGIN_ROOT}/core/scripts/run_extraction.py --source $source_flag $date_flags
```

**The Python script:**
- Reads `KG_OUTPUT_DIR` environment variable
- Raises `RuntimeError` at import time if neither `KG_OUTPUT_DIR` nor `--output-dir` is set — chat extraction must not silently write into the plugin's own directory
- Uses `--output-dir` CLI arg if provided (highest priority)

---

## Output Format

### Claude History Files

```markdown
# Chat History: YYYY-MM-DD (Claude)

## Session 1: Project Name (HH:MM - HH:MM)

**User:**
[Message content]

**Assistant:**
[Response content]

---

## Session 2: Another Project (HH:MM - HH:MM)

[...]
```

### Gemini History Files

```markdown
# Chat History: YYYY-MM-DD (Gemini)

## Conversation 1: Topic (HH:MM - HH:MM)

**User:**
[Message content]

**Model:**
[Response content]

---

## Conversation 2: Another Topic (HH:MM - HH:MM)

[...]
```

### Codex History Files

```markdown
# Chat History: YYYY-MM-DD (Codex)

## Session 1 (HH:MM - HH:MM)

**User:**
[Message content]

**Assistant:**
[Response content]

---

## Session 2 (HH:MM - HH:MM)

[...]
```

---

## Large File Splitting

Obsidian crashes on files larger than ~1 MB or ~34,000 lines. When a daily output file exceeds either threshold, it is automatically split into numbered part files inside a `YYYY-MM-DD/` subfolder:

**Normal output (under limit):**
```
chat-history/YYYY-MM/YYYY-MM-DD-claude.md
```

**Split output (over limit):**
```
chat-history/YYYY-MM-DD/YYYY-MM-DD-claude-part-01.md
chat-history/YYYY-MM-DD/YYYY-MM-DD-claude-part-02.md
```

Each part file is a valid standalone markdown document with its own header (annotated `— Part N`). Splits occur at message block boundaries so no message is cut mid-block.

Incremental appends automatically target the last part file. If appending causes the last part to exceed the limit, a new part is created.

**`--rebuild` and split content:** a `--rebuild` of a date that already has a split `YYYY-MM-DD/` subfolder does not delete that subfolder before writing the fresh flat file. The old split content is renamed aside to a dot-hidden, timestamped backup (invisible to normal file routing, so it never shadows the new output) once the fresh write is confirmed complete, not before — the old good state is never destroyed ahead of a successful replacement. Up to 3 most recent backups per date are kept; older ones are pruned automatically.

---

## Incremental Append Behavior

**Script behavior:**
- Checks if output file for date already exists
- If exists: appends new sessions to end (does NOT overwrite)
- If not exists: creates new file
- Tracks last processed file to avoid duplicates

**Example:**
```bash
# First run (morning)
/kmgraph:kmg-extract-chat -claude
# Creates: 2026-02-12-claude.md (2 sessions)

# Second run (evening)
/kmgraph:kmg-extract-chat -claude
# Appends to: 2026-02-12-claude.md (now 5 sessions total)
```

---

## Integration with Active KG

When using the default output directory (active KG):
1. Extracts to `{active_kg_path}/chat-history/`
2. Files are automatically included in `/kmgraph:kmg-recall` searches
3. Session summaries can reference chat history
4. Chat history can be analyzed for lesson extraction

---

## Multi-KG Support

When multiple knowledge graphs are configured:
- Operates on `{kg_path}` (see § Step 0: Resolve Target Graph above), or `--output-dir` if overridden
- Each KG maintains its own chat-history/
- Use `--output-dir` to extract to specific KG manually

---

## Python Dependencies

**Required:**
- Python 3.7+ (standard library only)

**Optional:**
- `blackboxprotobuf` — For Gemini protobuf file support
  ```bash
  pip install blackboxprotobuf
  ```

**Graceful degradation:**
- If `blackboxprotobuf` not installed, Gemini extraction still works for JSON files
- Protobuf files are skipped with warning

---

## Troubleshooting

### Problem: No chat history found

**Solution:**
- Verify log directories exist:
  ```bash
  ls ~/.claude/projects/
  ls ~/.gemini/tmp/
  ls ~/.codex/sessions/
  ```
- Check if the relevant tool has been used recently
- Logs may be cleared on app updates

### Problem: Codex extraction returns no sessions

**Solution:**
- Verify the sessions directory structure: `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`
- Check that `--source codex` was used (Codex is not included in `--source all`)
- Confirm Codex CLI has been used since the directory was created

### Problem: Protobuf extraction fails

**Solution:**
```bash
# Install optional dependency
pip install blackboxprotobuf

# Or skip protobuf files (JSON extraction still works)
/kmgraph:kmg-extract-chat -gemini  # Will warn about .pb files
```

### Problem: Permission denied

**Solution:**
```bash
# Check permissions on output directory
ls -ld {active_kg_path}/chat-history/

# Create manually if needed
mkdir -p {active_kg_path}/chat-history/
chmod 755 {active_kg_path}/chat-history/
```

### Problem: Output directory not found

**Solution:**
- Ensure active KG is configured: `/kmgraph:kmg-status`
- Verify KG path exists: `ls {active_kg_path}`
- Use `--output-dir` with absolute path as workaround

---

## Examples

### Example 1: Extract all history to active KG

```bash
/kmgraph:kmg-extract-chat
```

**Output:**
```
Extracting chat history...
✅ Claude: Found 3 sessions (2026-02-12)
✅ Gemini: Found 2 conversations (2026-02-12)

Saved to:
- {active_kg_path}/chat-history/2026-02-12-claude.md
- {active_kg_path}/chat-history/2026-02-12-gemini.md
```

### Example 2: Extract only Claude history

```bash
/kmgraph:kmg-extract-chat -claude
```

**Output:**
```
Extracting Claude history only...
✅ Found 3 sessions (2026-02-12)

Saved to: {active_kg_path}/chat-history/2026-02-12-claude.md
```

### Example 3: Extract to custom directory

```bash
/kmgraph:kmg-extract-chat --output-dir=/Users/name/archive/chat-logs
```

**Output:**
```
Extracting to custom directory: /Users/name/archive/chat-logs
✅ Claude: 3 sessions
✅ Gemini: 2 conversations

Saved to:
- /Users/name/archive/chat-logs/2026-02-12-claude.md
- /Users/name/archive/chat-logs/2026-02-12-gemini.md
```

### Example 4: Extract a date range

```bash
/kmgraph:kmg-extract-chat -claude 2026-02-20 through 2026-02-21
```

**Output:**
```
Extracting Claude history (2026-02-20 to 2026-02-21)...
✅ Found sessions for 2 dates

Saved to:
- {active_kg_path}/chat-history/2026-02-20-claude.md
- {active_kg_path}/chat-history/2026-02-21-claude.md
```

### Example 5: Extract today only

```bash
/kmgraph:kmg-extract-chat --today
```

**Output:**
```
Extracting today's sessions (2026-02-21)...
✅ Claude: 4 sessions
✅ Gemini: 1 conversation

Saved to:
- {active_kg_path}/chat-history/2026-02-21-claude.md
- {active_kg_path}/chat-history/2026-02-21-gemini.md
```

### Example 6: Extract sessions for a specific project

```bash
/kmgraph:kmg-extract-chat --project=knowledge-graph
```

**Output:**
```
Extracting Claude history (project filter: knowledge-graph)...
✅ Found 3 sessions matching project

Saved to: {active_kg_path}/chat-history/2026-02-21-claude.md
```

### Example 7: Extract Codex CLI sessions

```bash
/kmgraph:kmg-extract-chat --source codex
```

**Output:**
```
Extracting Codex CLI history...
✅ Codex: Found 4 sessions (2026-06-12)

Saved to: {active_kg_path}/chat-history/2026-06-12-codex.md
```

### Example 8: Extract Codex sessions from a date onwards

```bash
/kmgraph:kmg-extract-chat --source codex --after=2026-01-01
```

**Output:**
```
Extracting Codex CLI history (from 2026-01-01)...
✅ Codex: Found sessions for 12 dates

Saved to: {active_kg_path}/chat-history/2026-01-*.codex.md (12 files)
```

---

## Non-Claude Code Usage

**For users without Claude Code:**

1. **Copy scripts:**
   ```bash
   cp -r ${CLAUDE_PLUGIN_ROOT}/core/scripts/ ~/my-project/
   ```

2. **Run directly:**
   ```bash
   cd ~/my-project/scripts
   python3 run_extraction.py --source all --output-dir ../chat-history/
   ```

3. **See:** `${CLAUDE_PLUGIN_ROOT}/core/README.md` for manual workflows

---

**Created:** 2026-02-12
**Updated:** 2026-06-12
**Version:** 1.1 (Added Codex CLI extraction — ENH-024)
**Integration:** Works with active KG, `/kmgraph:kmg-recall`, session summaries
**Related Skills:** /kmgraph:kmg-session-summary, /kmgraph:kmg-capture-lesson
