import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { walkDir } from "../src/utils.js";
import { collectMarkdownFiles } from "../src/tools/extract.js";
import { hashDirectory } from "../src/graph-compare.js";

// v0.7.12: chat-history/backups/ holds full copies of chat-history. Search, the FTS index,
// the sensitive-data scan, kg_extract and kg_compare_graphs must not treat those copies as live files.
describe("directory walkers skip chat-history/backups", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-backups-walk-"));
    const live = path.join(root, "chat-history", "2026-03");
    const copy = path.join(root, "chat-history", "backups", "test-kg-2026-12-20-120000", "2026-03");
    fs.mkdirSync(live, { recursive: true });
    fs.mkdirSync(copy, { recursive: true });
    fs.writeFileSync(path.join(live, "2026-03-10-claude.md"), "live\n");
    fs.writeFileSync(path.join(copy, "2026-03-10-claude.md"), "copy\n");
    fs.mkdirSync(path.join(root, "decisions"), { recursive: true });
    fs.writeFileSync(path.join(root, "decisions", "ADR-001.md"), "adr\n");
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("walkDir returns the live day and the other folders, never the backup copy", () => {
    const files = walkDir(root, ".md").map((p) => path.relative(root, p).split(path.sep).join("/")).sort();
    expect(files).toEqual(["chat-history/2026-03/2026-03-10-claude.md", "decisions/ADR-001.md"]);
  });

  it("collectMarkdownFiles skips the backups folder inside chat-history", () => {
    const files = collectMarkdownFiles(path.join(root, "chat-history")).map((p) => path.relative(root, p).split(path.sep).join("/"));
    expect(files).toEqual(["chat-history/2026-03/2026-03-10-claude.md"]);
  });

  it("hashDirectory skips the backups folder inside chat-history", () => {
    const rel = hashDirectory(root).map((e) => e.relPath).sort();
    expect(rel).toEqual(["chat-history/2026-03/2026-03-10-claude.md", "decisions/ADR-001.md"]);
  });

  it("a folder named backups elsewhere is still walked", () => {
    fs.mkdirSync(path.join(root, "decisions", "backups"), { recursive: true });
    fs.writeFileSync(path.join(root, "decisions", "backups", "keep.md"), "x\n");
    const files = walkDir(root, ".md").map((p) => path.relative(root, p).split(path.sep).join("/"));
    expect(files).toContain("decisions/backups/keep.md");
  });
});
