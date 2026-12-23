
"""
Master Controller for Chat History Extraction
Usage: python3 core/scripts/run_extraction.py [options]
"""
import sys
import os
import argparse
from datetime import datetime

_REBUILD = None      # (output dir, backup path) while a plain --rebuild is running; see the entry point


def main():
    global _REBUILD
    parser = argparse.ArgumentParser(description="Extract Chat History from Local Sources")
    parser.add_argument("--source", choices=['all', 'claude', 'gemini', 'codex'], default='all', help="Source to extract from (codex not included in 'all' until validated)")
    parser.add_argument("--limit", type=int, default=None, help="Limit number of samples for testing")
    parser.add_argument("--output-dir", type=str, default=None, help="Override output directory (default: auto-detect from active KG)")

    # Date filtering options
    parser.add_argument("--date", type=str, default=None, help="Extract only sessions from specific date (YYYY-MM-DD)")
    parser.add_argument("--after", type=str, default=None, help="Extract only sessions after this date (YYYY-MM-DD)")
    parser.add_argument("--today", action="store_true", help="Extract only today's sessions (convenience flag)")
    parser.add_argument("--before", type=str, default=None, help="Extract only sessions on or before this date (YYYY-MM-DD)")
    parser.add_argument("--project", type=str, default=None, help="Filter to sessions from a specific project (path fragment match against ~/.claude/projects/<name>/)")
    parser.add_argument("--incremental", action="store_true", help="Only extract new sessions (skip if file already exists and is current)")
    parser.add_argument("--rebuild", action="store_true", help="Force overwrite/flatten every date in scope, ignoring existing output state (repairs pre-fix corrupted files — see ENH-043)")
    parser.add_argument("--claude-projects-dir", type=str, default=None, help="Override the Claude session-log source directory (e.g. a restored backup) instead of ~/.claude/projects — see ENH-043")
    parser.add_argument("--confirm-unscoped", action="store_true", help="Acknowledge running without --project: merges sessions from every project on this machine (see ENH-061 / ADR-062 amendment)")

    args = parser.parse_args()

    # ENH-061 / ADR-062 amendment: an unscoped run (--project not given) merges
    # sessions from every project on the machine into whatever repo's
    # chat-history/ this happens to write to -- structural to every source's
    # unscoped path (each globs its own tmp/projects dir with no per-repo
    # boundary), not just Claude. Fail closed: refuse to read anything until
    # the user either scopes with --project or explicitly acknowledges the
    # broad run. Mirrors this codebase's existing --today interactive-prompt
    # pattern (sys.stdin.isatty()) for the human-at-a-terminal case; a
    # non-interactive caller (Claude Code itself, invoked via Bash, has no
    # tty attached) must pass --confirm-unscoped explicitly -- there is no
    # way to prompt it, and silently proceeding would defeat the point.
    if args.project is None and not args.confirm_unscoped:
        explanation = (
            "No --project given: this would merge chat-history sessions from "
            "EVERY project on this machine (every directory under "
            "~/.claude/projects/, ~/.gemini/tmp/, and Codex's session store), "
            "not just the current repo, into this run's output.\n"
            "  - To scope to one project: re-run with --project=<name>\n"
            "  - To proceed unscoped anyway: re-run with --confirm-unscoped"
        )
        if sys.stdin.isatty():
            print(explanation)
            response = input("Proceed unscoped anyway? [y/N]: ").strip().lower()
            if response not in ('y', 'yes'):
                print("Extraction cancelled -- no session content was read.")
                return
        else:
            print(f"ERROR: {explanation}", file=sys.stderr)
            sys.exit(1)

    # --rebuild is Claude-only (it exists specifically to repair the
    # ENH-047 date-bucketing corruption that was unique to the Claude
    # extractor -- see extract_claude.py). Warn explicitly instead of
    # silently no-op'ing for sources that don't support it.
    if args.rebuild:
        if args.source == 'gemini':
            print("WARNING: --rebuild is only supported for --source claude; ignored for gemini.")
        elif args.source == 'codex':
            print("WARNING: --rebuild is only supported for --source claude; ignored for codex.")
        elif args.source == 'all':
            print("NOTE: --rebuild only applies to the Claude portion of --source all; "
                  "Gemini remains incremental (see extract_gemini.py's full-overwrite-per-run "
                  "behavior, which already rebuilds each date it touches on every normal run).")

    # Handle --today convenience flag
    if args.today:
        args.date = datetime.now().strftime("%Y-%m-%d")

    # Set output directory via environment variable BEFORE importing extractors
    # This allows chat_extractor_base.py to pick up the custom output directory
    if args.output_dir:
        os.environ['KG_OUTPUT_DIR'] = args.output_dir

    # Ensure we can import from local directory
    current_dir = os.path.dirname(os.path.abspath(__file__))
    if current_dir not in sys.path:
        sys.path.append(current_dir)

    # Import AFTER setting environment variable
    from extract_claude import extract_claude_sessions
    from extract_gemini import extract_all_gemini
    from extract_codex import extract_codex_sessions
    from chat_extractor_base import get_output_path, OUTPUT_DIR, claude_output_is_fresh, stamp_refilter_done
    from check_extraction_health import make_backup

    # Interactive prompt for --today if file exists (only if running in terminal)
    if args.today and sys.stdin.isatty():
        date_str = args.date
        if args.source in ['all', 'claude']:
            filename = f"{date_str}-claude.md"
        elif args.source == 'codex':
            filename = f"{date_str}-codex.md"
        else:
            filename = f"{date_str}-gemini.md"
        output_path = get_output_path(filename)

        if os.path.exists(output_path):
            file_size = os.path.getsize(output_path)
            file_time = datetime.fromtimestamp(os.path.getmtime(output_path)).strftime("%H:%M")
            size_kb = file_size // 1024

            print(f"Found existing file: {os.path.basename(output_path)} ({size_kb}K, modified {file_time})")
            response = input("Update with latest session data? [y/N]: ").strip().lower()

            if response not in ['y', 'yes']:
                print("Extraction cancelled.")
                return
    elif args.today and not sys.stdin.isatty():
        # Non-interactive mode: just show info and proceed
        date_str = args.date
        if args.source in ['all', 'claude']:
            filename = f"{date_str}-claude.md"
        elif args.source == 'codex':
            filename = f"{date_str}-codex.md"
        else:
            filename = f"{date_str}-gemini.md"
        output_path = get_output_path(filename)
        if os.path.exists(output_path):
            file_size = os.path.getsize(output_path)
            size_kb = file_size // 1024
            print(f"Note: Updating existing file: {os.path.basename(output_path)} ({size_kb}K)")

    rebuild_backup = None
    if args.rebuild and args.source in ("claude", "all"):
        if os.path.isdir(OUTPUT_DIR) and not claude_output_is_fresh(OUTPUT_DIR):
            rebuild_backup = make_backup(OUTPUT_DIR, os.path.join(OUTPUT_DIR, "backups"), "rebuild")
            print("backup:", rebuild_backup)
    if rebuild_backup:
        _REBUILD = (OUTPUT_DIR, rebuild_backup)
    print(f"Starting Extraction... (Source: {args.source}, Limit: {args.limit})")
    print("-" * 40)
    
    results = []

    if args.source in ['all', 'claude']:
        print("Processing Claude projects...")
        fresh = claude_output_is_fresh(OUTPUT_DIR)
        claude_res = extract_claude_sessions(
            date_filter=args.date,
            after_date=args.after,
            before_date=args.before,
            project_filter=args.project,
            incremental=args.incremental,
            rebuild=args.rebuild,
            claude_projects_dir=args.claude_projects_dir
        )
        results.extend(claude_res)
        if fresh and not claude_output_is_fresh(OUTPUT_DIR):
            stamp_refilter_done(OUTPUT_DIR)      # a brand-new install: nothing old to repair
        
    if args.source in ['all', 'gemini']:
        print("Processing Gemini sessions (JSON & Protobuf)...")
        gemini_res = extract_all_gemini(
            limit=args.limit,
            date_filter=args.date,
            after_date=args.after,
            before_date=args.before,
            project_filter=args.project
        )
        results.extend(gemini_res)

    if args.source == 'codex':
        print("Processing Codex CLI sessions...")
        codex_res = extract_codex_sessions(
            date_filter=args.date,
            after_date=args.after,
            before_date=args.before,
            project_filter=args.project,
            incremental=args.incremental,
            limit=args.limit,
        )
        results.extend(codex_res)

    if args.source in ("claude", "all"):
        try:
            from dedupe_cloud_chat import dedupe_cloud_files
            dedupe_cloud_files(OUTPUT_DIR)
        except Exception as e:                      # never let this break a normal extraction
            print(f"WARNING: cloud duplicate filter skipped: {e}")
    print("-" * 40)
    print("Extraction Complete.")
    print(f"Total sessions processed: {len(results)}")
    for res in results:
        print(f"- {res}")

if __name__ == "__main__":
    try:
        main()
    except BaseException:
        if _REBUILD:
            print(f"rebuild stopped early; backup is at {_REBUILD[1]}")
        raise
    finally:
        if _REBUILD:
            from check_extraction_health import print_rebuild_check
            print_rebuild_check(*_REBUILD)
