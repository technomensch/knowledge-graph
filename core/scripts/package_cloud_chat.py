#!/usr/bin/env python3
"""Package the cloud export for download: one file as-is, several as a zip mirroring chat-history/."""
import argparse, glob, os, shutil, sys, zipfile
from datetime import datetime

README = """These files hold unredacted chat text and are NOT encrypted. Keep them private.

Put them in your project's knowledge/chat-history/ folder on your computer (unzip there; the folders
inside already match that layout). Cloud files are named YYYY-MM-DD-claude-cloud-<export time>.md, so they
never overwrite a local day, and exporting the same day again is safe: every export is its own file. Then run your usual
local command with your usual project, for example /kmgraph:kmg-extract-chat --project <name>: it removes any message you
already have locally from these files and never changes your local day files.
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("staging")
    ap.add_argument("--out-dir", required=True)
    a = ap.parse_args()
    files = sorted(p for p in glob.glob(os.path.join(a.staging, "**", "*-claude-cloud*.md"), recursive=True)
                   if not os.path.basename(p).startswith("."))
    if not files:
        print("nothing to package", file=sys.stderr)
        sys.exit(1)
    os.makedirs(a.out_dir, exist_ok=True)
    if len(files) == 1:
        dest = os.path.join(a.out_dir, os.path.basename(files[0]))
        shutil.copy2(files[0], dest)
        print(f"package: {dest}")
        return
    stamp = datetime.now().strftime('%Y%m%d%H%M%S')
    dest = os.path.join(a.out_dir, f"claude-cloud-chat-{stamp}.zip")
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for p in files:
            z.write(p, os.path.relpath(p, a.staging))
        z.writestr(f"README-claude-cloud-{stamp}.txt", README)
    print(f"package: {dest}")


if __name__ == "__main__":
    main()
