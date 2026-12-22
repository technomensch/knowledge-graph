#!/usr/bin/env python3
"""Repair Claude chat history saved before v0.7.12 (plain-prompt fix) without ever shrinking a day.

Dry run by default. --apply backs up the chat-history folder (into chat-history/backups/) unless
--use-backup points at a backup taken just before, then for each saved day: rebuild / merge /
current / skip (check_extraction_health.day_safety), and re-checks that no saved uuid was lost;
a day that lost one is restored from the backup and reported (exit 3, no stamp).
Exit codes: 1 failure, 2 scope matched no sessions, 3 days were restored.
"""
import argparse, glob, json, os, re, shutil, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from check_extraction_health import (day_files, day_safety, _uuids_in, _in_backups, is_local_claude_file,
                                     make_backup, BACKUPS, remove_day, copy_day)  # no extract_claude / base import

STATE = ".kmg-extract-state.json"


def read_state(chat):
    try:
        with open(os.path.join(chat, STATE), encoding="utf-8") as f:
            s = json.load(f)
        return s if isinstance(s, dict) else {}
    except (OSError, ValueError):
        return {}


def update_state(chat, **kv):
    state = read_state(chat)
    state.update(kv)
    os.makedirs(chat, exist_ok=True)
    with open(os.path.join(chat, STATE), "w", encoding="utf-8") as f:
        json.dump(state, f)


def saved_dates(chat):
    dates = set()
    for p in glob.glob(os.path.join(chat, "**", "*-claude*.md"), recursive=True):
        if _in_backups(p, chat) or not is_local_claude_file(p):
            continue
        m = re.search(r'(\d{4}-\d{2}-\d{2})', os.path.basename(p))
        if m:
            dates.add(m.group(1))
    return sorted(dates)


def run_extract(project, out_dir, source_root, *extra):
    cmd = [sys.executable, os.path.join(HERE, "run_extraction.py"), "--source", "claude",
           f"--project={project}", "--output-dir", out_dir, *extra]
    if source_root:
        cmd += ["--claude-projects-dir", source_root]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(f"extraction failed: {(r.stderr or r.stdout).strip()}", file=sys.stderr)
        sys.exit(1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("chat_history")
    ap.add_argument("--project", required=True)
    ap.add_argument("--kg-name", required=True)
    ap.add_argument("--source-root", default=None)
    ap.add_argument("--backup-root", default=None)
    ap.add_argument("--use-backup", default=None, help="reuse a backup taken just before (--apply only)")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--apply", action="store_true")
    g.add_argument("--backup-only", action="store_true")
    g.add_argument("--mark-skipped", action="store_true")
    a = ap.parse_args()
    if a.use_backup and not a.apply:
        ap.error("--use-backup only makes sense with --apply")
    chat = os.path.abspath(a.chat_history)
    backup_root = a.backup_root or os.path.join(chat, BACKUPS)

    if a.mark_skipped:
        update_state(chat, refilter_0712_done="skipped")
        print("marked skipped")
        return
    if a.backup_only:
        if not os.path.isdir(chat):
            print("chat-history not found; nothing to back up")
            return
        print(f"backup: {make_backup(chat, backup_root, a.kg_name)}")
        return

    tmp = tempfile.mkdtemp(prefix="kmg-repair-")
    try:
        run_extract(a.project, tmp, a.source_root)        # one extraction; the same output is copied in later
        if not glob.glob(os.path.join(tmp, "**", "*-claude*.md"), recursive=True):
            print(f"no Claude sessions found for --project={a.project}; check the scope. "
                  "Nothing was changed or stamped.", file=sys.stderr)
            sys.exit(2)
        verdicts = {d: day_safety(day_files(chat, d), day_files(tmp, d)) for d in saved_dates(chat)}
        n = {v: sum(1 for x in verdicts.values() if x == v) for v in ("rebuild", "merge", "current", "skip")}
        print(f"repair summary: rebuild={n['rebuild']} merge={n['merge']} current={n['current']} skip={n['skip']}")
        skipped = [d for d, v in verdicts.items() if v == "skip"]
        if skipped:
            print("left untouched (no source logs, or saved file has no uuid markers): " + ", ".join(skipped))
        if n["rebuild"] == 0 and n["merge"] == 0:
            if n["skip"] == 0:
                update_state(chat, refilter_0712_done=True, project_filter=a.project)
                print("nothing to repair; stamped done")
            else:
                print("nothing repairable; not stamped (the days listed above were left untouched)")
            return
        if not a.apply:
            return

        backup = a.use_backup
        if backup and (not os.path.isdir(backup) or
                       subprocess.run(["diff", "-rq", "-x", BACKUPS, chat, backup], capture_output=True).returncode != 0):
            # The live folder changed since that backup (for example an earlier --apply in the same flow): a stale
            # backup would weaken the "no saved message lost" check and restore stale content, so take a fresh one.
            print("the given backup no longer matches the live folder; taking a new one", file=sys.stderr)
            backup = None
        backup = backup or make_backup(chat, backup_root, a.kg_name)
        if not os.path.isdir(backup):
            print(f"backup folder not found: {backup}", file=sys.stderr)
            sys.exit(1)
        print(f"backup: {backup}")
        failed = []
        for d, v in verdicts.items():
            if v not in ("rebuild", "merge"):
                continue
            old_uuids = _uuids_in(day_files(backup, d))
            if v == "rebuild":
                remove_day(chat, d)
                copy_day(tmp, chat, d)
            else:
                run_extract(a.project, chat, a.source_root, "--date", d, "--incremental")
            if not old_uuids <= _uuids_in(day_files(chat, d)):      # never shrink a day
                remove_day(chat, d)
                copy_day(backup, chat, d)
                failed.append(d)
        if failed:
            print("restored from backup (a saved message would have been lost): " + ", ".join(failed), file=sys.stderr)
            sys.exit(3)                                             # no stamp: safe to retry
        update_state(chat, refilter_0712_done=True, project_filter=a.project)
        print("repair complete")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
