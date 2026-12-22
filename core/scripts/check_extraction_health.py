#!/usr/bin/env python3
"""Read-only health check for ENH-043's one-time repair run.

Scans a chat-history directory tree for `*-claude*.md` files whose header
`**Total Messages:** N` count disagrees with the actual `### Message` block
count, OR that still contain leftover pre-fix `## Session N` blocks -- both
signs the file was written by an older version of the extractor and would
benefit from a --rebuild pass, not data damage. Never writes or modifies
anything. Used by the v0.6.17 repair run (as a dry-run list of what needs
rebuilding) and exercised against synthetic fixtures by
tests/test-extraction-discovery.sh — so the health check is no longer only
ever validated against real production data.
"""
import re
import glob
import os
import argparse
import sys, shutil, subprocess, shlex
from datetime import datetime


def check_file(path):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    header_m = re.search(r'\*\*Total Messages:\*\*\s*(\d+)', text)
    header_count = int(header_m.group(1)) if header_m else None
    # Require the exact structural pattern write_message_block() emits
    # ("### Message N: User"/"### Message N: Assistant") rather than a bare
    # "### Message" prefix, which also matches quoted/example doc text like
    # "### Message N: Role" appearing inside real conversation content about
    # this very extractor's output format.
    actual_count = len(re.findall(r'^### Message \d+: (?:User|Assistant)', text, re.MULTILINE))
    # Require the exact legacy signature the pre-fix code emitted
    # ("## Session N (Started: HHMMSS)", 6-digit numeric time) rather than a
    # bare "## Session N" prefix, which also matches quoted doc-template
    # examples like "## Session 1: Project Name (HH:MM - HH:MM)" or heading
    # names like "## Session Findings"/"## Session Type" that happen to
    # start the same way but aren't the old per-file pre-fix format.
    session_blocks = len(re.findall(r'^## Session \d+ \(Started: \d{6}\)', text, re.MULTILINE))
    return header_count, actual_count, session_blocks


def find_flagged(chat_history):
    flagged = []
    for path in sorted(glob.glob(os.path.join(chat_history, "**", "*-claude*.md"), recursive=True)):
        if path.endswith(".backup"):
            continue
        if _in_backups(path, chat_history) or not is_local_claude_file(path):
            continue
        header_count, actual_count, session_blocks = check_file(path)
        if session_blocks > 0 or (header_count is not None and header_count != actual_count):
            flagged.append((path, header_count, actual_count, session_blocks))
    return flagged


def has_source_for_date(projects_dir: str, date: str) -> bool:
    """Cheap existence check: does any .jsonl under projects_dir contain at
    least one line whose timestamp falls on `date`? Mirrors extract_claude.py's
    own date derivation (first timestamp found in each file) closely enough
    for a yes/no repairability signal -- not a full re-extraction."""
    import json
    for jsonl_path in glob.glob(os.path.join(projects_dir, "**", "*.jsonl"), recursive=True):
        if os.path.getsize(jsonl_path) == 0:
            continue
        try:
            with open(jsonl_path, encoding="utf-8") as f:
                for line in f:
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    ts = obj.get("timestamp")
                    if ts and ts.startswith(date):
                        return True
        except (OSError, UnicodeDecodeError):
            continue
    return False


LOCAL_CLAUDE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}-claude(?:-part-\d+)?\.md$')


def is_local_claude_file(path):
    """A local Claude day file: DATE-claude.md or DATE-claude-part-NN.md. Never DATE-claude-cloud.md."""
    return LOCAL_CLAUDE_RE.match(os.path.basename(path)) is not None


def _in_backups(path, chat_history):
    rel = os.path.relpath(path, chat_history)
    return rel == "backups" or rel.startswith("backups" + os.sep)


def day_files(chat_history, date):
    """Every saved Claude file for one date: flat YYYY-MM/DATE-claude.md and split DATE/ parts.
    Never looks inside chat-history/backups/ (those are copies, not live output)."""
    return sorted(p for p in glob.glob(os.path.join(chat_history, "**", f"{date}-claude*.md"), recursive=True)
                  if is_local_claude_file(p) and not _in_backups(p, chat_history))


BACKUPS = "backups"
KEEP_BACKUPS = 5


def make_backup(chat, backup_root, label):
    """Copy chat-history into backup_root/<label>-<YYYY-MM-DD-HHMMSS> (never copying backups/ itself),
    verify the copy, prune this label's old backups (exact name pattern, oldest by name, newest 5 kept,
    never the new one). Exits 1 and changes nothing if any step fails. Used by the repair script
    (label = graph name) and by a plain --rebuild (label = "rebuild")."""
    try:
        os.makedirs(backup_root, exist_ok=True)
    except OSError as e:
        print(f"backup failed ({e}); nothing was changed.", file=sys.stderr)
        sys.exit(1)
    base = os.path.join(backup_root, f"{label}-{datetime.now().strftime('%Y-%m-%d-%H%M%S')}")
    dest, n = base, 0
    while os.path.exists(dest):
        n += 1
        dest = f"{base}-{n}"
    try:
        shutil.copytree(chat, dest, ignore=shutil.ignore_patterns(BACKUPS))
    except OSError as e:
        shutil.rmtree(dest, ignore_errors=True)
        print(f"backup failed ({e}); nothing was changed.", file=sys.stderr)
        sys.exit(1)
    try:
        ok = subprocess.run(["diff", "-rq", "-x", BACKUPS, chat, dest], capture_output=True).returncode == 0
    except OSError as e:   # no `diff` on PATH
        shutil.rmtree(dest, ignore_errors=True)
        print(f"backup failed ({e}); nothing was changed.", file=sys.stderr)
        sys.exit(1)
    if not ok:
        shutil.rmtree(dest, ignore_errors=True)
        print("backup verification failed; nothing was changed.", file=sys.stderr)
        sys.exit(1)
    own = re.compile(rf'^{re.escape(label)}-\d{{4}}-\d{{2}}-\d{{2}}-\d{{6}}(-\d+)?$')
    mine = sorted(os.path.join(backup_root, d) for d in os.listdir(backup_root)
                  if own.match(d) and os.path.isdir(os.path.join(backup_root, d)))
    for old in mine[:-KEEP_BACKUPS]:
        if old != dest:
            shutil.rmtree(old, ignore_errors=True)
    return dest


def remove_day(chat, date):
    """Delete only this date's LOCAL Claude files. A split `DATE/` folder is shared by every source
    (Gemini, Codex, cloud), so remove just the Claude parts and the folder only if it is then empty."""
    for p in day_files(chat, date):
        if os.path.exists(p):
            os.remove(p)
    for d in glob.glob(os.path.join(chat, "**", date), recursive=True):
        if os.path.isdir(d) and not _in_backups(d, chat):
            try:
                os.rmdir(d)          # succeeds only when nothing else lives there
            except OSError:
                pass


def copy_day(src_root, dest_root, date):
    for src in day_files(src_root, date):
        dest = os.path.join(dest_root, os.path.relpath(src, src_root))
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copy2(src, dest)


def _same_files(old_files, new_files):
    """True when both sides hold the same file names with byte-identical contents."""
    def snap(files):
        out = []
        for fp in files:
            try:
                with open(fp, "rb") as f:
                    out.append((os.path.basename(fp), f.read()))
            except OSError:
                out.append((os.path.basename(fp), None))
        return sorted(out, key=lambda x: x[0])
    return snap(old_files) == snap(new_files)


def rebuild_check(chat, backup):
    """Compare every local Claude day in the live folder with the backup taken just before a rebuild.
    Returns (safe, lost, moved, unverifiable): dates whose saved messages all survived (or whose files are
    byte-identical); {date: saved uuids that are in NO live day}; {date: saved uuids now saved under a
    different day}; dates that cannot be verified (no uuid markers, or a block without one)."""
    live = [p for p in glob.glob(os.path.join(chat, "**", "*-claude*.md"), recursive=True)
            if is_local_claude_file(p) and not _in_backups(p, chat)]
    live_all = _uuids_in(live)
    dates = sorted({m.group(1) for p in glob.glob(os.path.join(backup, "**", "*-claude*.md"), recursive=True)
                    if is_local_claude_file(p) for m in [re.search(r'(\d{4}-\d{2}-\d{2})', os.path.basename(p))] if m})
    safe, lost, moved, unverifiable = [], {}, {}, []
    for d in dates:
        old_files, new_files = day_files(backup, d), day_files(chat, d)
        if _same_files(old_files, new_files):
            safe.append(d)
            continue
        old = _uuids_in(old_files)
        if not old or _has_unmarked_block(old_files):
            unverifiable.append(d)
            continue
        gone = old - _uuids_in(new_files)
        nowhere = gone - live_all
        if nowhere:
            lost[d] = len(nowhere)
        if gone & live_all:
            moved[d] = len(gone & live_all)
        if not nowhere:
            safe.append(d)          # everything is still saved (possibly under another day)
    return safe, lost, moved, unverifiable


def print_rebuild_check(chat, backup):
    """Warn-only report after a plain --rebuild. Never restores or deletes anything by itself."""
    safe, lost, moved, unverifiable = rebuild_check(chat, backup)
    print(f"rebuild check: {len(safe)} days safe, {len(lost)} days lost messages, {len(unverifiable)} days can't be verified")
    if lost:
        print("  lost messages (not in the rebuilt output: their logs are gone, or the new rules filter them): "
              + ", ".join(f"{d} (-{n})" for d, n in sorted(lost.items())))
        script = shlex.quote(os.path.abspath(__file__))
        print(f"  to put a day back: python3 {script} --restore-day DATE {shlex.quote(backup)} {shlex.quote(chat)}")
        print("  then add the recovered prompts back with: run_extraction.py --date DATE --incremental")
        print("  note: this backup is pruned after 5 more rebuilds; copy it elsewhere to keep it")
    if moved:
        print("  moved to another day (still saved): " + ", ".join(f"{d} ({n})" for d, n in sorted(moved.items())))
    if unverifiable:
        print("  can't verify (no message markers, or a block without one): " + ", ".join(unverifiable))
    print(f"backup kept: {backup} (this check changed nothing)")


def restore_day(date, backup, chat):
    """Put one day back from a backup. Refuses (exit 1, nothing changed) when the backup has no files
    for that date or BACKUP is the same folder as CHAT; keeps the replaced live day in a dot folder."""
    if os.path.abspath(backup) == os.path.abspath(chat) or not day_files(backup, date):
        print(f"refusing: no {date} files in {backup} (or BACKUP equals CHAT); nothing changed.", file=sys.stderr)
        sys.exit(1)
    safety = os.path.join(chat, f".{date}.restore-bak-{datetime.now().strftime('%H%M%S')}")
    os.makedirs(safety, exist_ok=True)
    for src in day_files(chat, date):
        shutil.copy2(src, os.path.join(safety, os.path.relpath(src, chat).replace(os.sep, "__")))
    remove_day(chat, date)
    copy_day(backup, chat, date)
    print(f"restored {date} from {backup} (the replaced live day was kept in {safety})")


def _expand(path):
    if os.path.isfile(path):
        return [path]
    if os.path.isdir(path):
        return sorted(p for p in glob.glob(os.path.join(path, "**", "*.md"), recursive=True) if is_local_claude_file(p))
    return []


def _uuids_in(files):
    found = set()
    for fp in files:
        try:
            with open(fp, encoding="utf-8") as f:
                found.update(re.findall(r'<!-- uuid: (.+?) -->', f.read()))
        except (OSError, UnicodeDecodeError):
            continue
    return found


def _has_unmarked_block(files):
    """True when some `### Message N:` block has no uuid marker (a rebuild would drop it).
    Counted per block, not total blocks vs unique uuids: the same message saved twice is harmless
    (19 of 92 marked files here and 11 of 37 in career-ops have identical duplicate markers)."""
    for fp in files:
        try:
            with open(fp, encoding="utf-8") as f:
                text = f.read()
        except (OSError, UnicodeDecodeError):
            continue
        blocks = re.split(r'^### Message \d+: (?:User|Assistant)', text, flags=re.MULTILINE)[1:]
        if any('<!-- uuid: ' not in b for b in blocks):
            return True
    return False


def day_safety(old_files, new_files):
    """skip: cannot prove anything (nothing saved, a legacy file with no uuid markers, a message block
    without a marker, or no new output). current: saved uuids equal new uuids. rebuild: new has every
    saved uuid and more. merge: the saved day has uuids the new extraction lacks."""
    old, new = _uuids_in(old_files), _uuids_in(new_files)
    if not old or not new or _has_unmarked_block(old_files):
        return "skip"
    if old == new:
        return "current"
    return "rebuild" if old < new else "merge"


def main():
    ap = argparse.ArgumentParser(description="Discover chat-history files needing --rebuild (ENH-043)")
    ap.add_argument("chat_history", nargs="?", help="Path to the chat-history directory to scan")
    ap.add_argument("--day-safety", nargs=2, metavar=("OLD", "NEW"),
                    help="Print rebuild / merge / current / skip for one day (OLD and NEW are a file, a directory or a missing path)")
    ap.add_argument("--restore-day", nargs=3, metavar=("DATE", "BACKUP", "CHAT"),
                    help="Put one day back from a backup (refuses a missing backup or BACKUP equal to CHAT)")
    ap.add_argument("--dates-only", action="store_true",
                    help="Print just the sorted, de-duplicated YYYY-MM-DD list the repair loop consumes")
    ap.add_argument("--source-root", type=str, default=None,
                    help="Claude session-log source directory (e.g. ~/.claude/projects or a restored "
                         "backup) to check each flagged date's repairability against. Omit to keep the "
                         "plain flagged-file/date output unchanged (additive, backward-compatible).")
    args = ap.parse_args()
    if args.day_safety:
        old, new = args.day_safety
        print(day_safety(_expand(old), _expand(new)))
        return
    if args.restore_day:
        restore_day(*args.restore_day)
        return
    if not args.chat_history:
        ap.error("chat_history is required")

    flagged = find_flagged(args.chat_history)

    seen = set()
    for path, *_ in flagged:
        m = re.search(r'(\d{4}-\d{2}-\d{2})', os.path.basename(path))
        if m:
            seen.add(m.group(1))
    dates = sorted(seen)

    if args.dates_only:
        if args.source_root:
            for d in dates:
                status = "repairable" if has_source_for_date(args.source_root, d) else "needs-backup"
                print(f"{d}\t{status}")
        else:
            for d in dates:
                print(d)
    else:
        print(f"=== {len(flagged)} files flagged for rebuild ===")
        for path, hdr, act, blocks in flagged:
            print(f"{path}: header={hdr} actual={act} session_blocks={blocks}")


if __name__ == "__main__":
    main()
