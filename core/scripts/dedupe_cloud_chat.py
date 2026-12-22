#!/usr/bin/env python3
"""Drop from every `YYYY-MM-DD-claude-cloud[-STAMP][-part-NN].md` the messages already saved in a local Claude day,
in an earlier cloud export (names sort oldest first), or earlier in the same cloud file. Local day files are only read, never changed. Idempotent."""
import argparse, glob, os, re, shutil, sys
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from check_extraction_health import is_local_claude_file, _uuids_in, _in_backups

CLOUD_RE = re.compile(r'^\d{4}-\d{2}-\d{2}-claude-cloud(?:-\d{14})?(?:-part-\d+)?\.md$')
BLOCK_START = re.compile(r'(?=^### Message \d+: (?:User|Assistant)\n)', re.MULTILINE)
UUID_RE = re.compile(r'<!-- uuid: (.+?) -->')


def _dedupe_file(path, local_uuids):
    with open(path, encoding="utf-8") as f:
        parts = BLOCK_START.split(f.read())
    header, blocks = parts[0], parts[1:]
    kept, dropped, seen = [], 0, set()
    for b in blocks:
        m = UUID_RE.search(b)
        u = m.group(1) if m else None
        if u and (u in local_uuids or u in seen):
            dropped += 1
            continue
        if u:
            seen.add(u)
        kept.append(b)
    if dropped == 0:
        return 0, len(kept), seen
    aside = os.path.join(os.path.dirname(path),
                         f".{os.path.basename(path)}.dedup-bak-{datetime.now().strftime('%Y%m%dT%H%M%S')}")
    shutil.copy2(path, aside)                         # hidden copy; the original is replaced below
    if not kept:
        os.remove(path)
        return dropped, 0, seen
    kept = [re.sub(r'^### Message \d+:', f'### Message {i}:', b, count=1, flags=re.MULTILINE)
            for i, b in enumerate(kept, 1)]
    header = re.sub(r'(\*\*Total Messages:\*\* )\d+', lambda m: f"{m.group(1)}{len(kept)}", header)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(header + "".join(kept))
    os.replace(tmp, path)
    return dropped, len(kept), seen


def dedupe_cloud_files(chat_history):
    local = [p for p in glob.glob(os.path.join(chat_history, "**", "*-claude*.md"), recursive=True)
             if is_local_claude_file(p) and not _in_backups(p, chat_history)]
    known = _uuids_in(local)            # saved locally, or kept by an earlier cloud export
    total = files = emptied = 0
    for p in sorted(glob.glob(os.path.join(chat_history, "**", "*-claude-cloud*.md"), recursive=True), key=os.path.basename):
        if _in_backups(p, chat_history) or not CLOUD_RE.match(os.path.basename(p)):
            continue
        dropped, left, kept_uuids = _dedupe_file(p, known)
        known |= kept_uuids
        if dropped:
            files += 1
            total += dropped
            emptied += 1 if left == 0 else 0
    if total:
        print(f"cloud dedupe: dropped {total} duplicate messages in {files} file(s); {emptied} file(s) removed (hidden copy kept)")
    return total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("chat_history")
    dedupe_cloud_files(os.path.abspath(ap.parse_args().chat_history))


if __name__ == "__main__":
    main()
