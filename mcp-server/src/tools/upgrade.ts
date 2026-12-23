import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { execFileSync } from "child_process";
import {
  readConfig,
  writeConfig,
  getPluginRoot,
  CONFIG_PATH,
  mintGraphId,
  writeGraphIdMarker,
  readGraphIdMarker,
  checkGraphPathHealth,
  GraphConfig,
  PathHealth,
  getIndexDir,
  KgConfig,
} from "../utils.js";
import { registerGraphConfig, resolveRegistrationGuard } from "./config.js";
import { computeDbPath, rebuildIndex } from "./fts5.js";
import { resolveGraph, resolvePersonalGraph, PersonalScopeSession, confirmPersonalScopeAccess } from "../resolution.js";
import {
  resolveInteractionMode,
  STUB_ASK_TIMEOUT_MS,
  stubAsk,
  gate,
  requireInput,
  InteractionMode,
  InputRequiredError,
} from "../interaction.js";
import { resolveEffectiveCwd } from "../platform-cwd.js";
import { handleVersion } from "./version.js";
import { applyFrontmatterSchema, checkFrontmatterSchema } from "../lib/frontmatter/index.js";

// ── Types ────────────────────────────────────────────────────────────────────

interface UpgradeItem {
  category: string;
  description: string;
  details?: string;
}

interface WarningItem {
  category: string;
  description: string;
  flaggedLines?: string[];
}

interface InspectResult {
  upgrades: UpgradeItem[];
  warnings: WarningItem[];
}

const APPLY_ORDER = [
  "status-schema",      // ADR-067 Task 8.1: reconcile old .active/legacy schema before anything else touches the registry
  "config-location",   // must run before anything else reads config from the new path
  "plan-status-drift",   // issue-49 backfix: graph-independent like status-schema/config-location above, order-independent of everything else
  "connect-unregistered-graph",   // Task A: registers an unregistered-but-populated cwd. Structurally unlike every entry below -- its real work runs during target resolution, BEFORE this loop starts (there's no resolved graph yet to act on) -- placed first among the graph-dependent categories purely so its status message reports before anything that then runs against the graph it just registered.
  "directories",
  "config",
  "starter-relocation",   // must run BEFORE templates
  "templates",
  "stray-knowledge-dir",
  "capture-corruption",   // issue-46 backfix: content repair, order-independent of the others
  "diff-blank-reconstruction",   // issue-47 backfix: content repair, order-independent of the others
  "stale-fts5-index-format",   // issue-55 backfix: search-index relocation, order-independent of the others
  "stale-handoff-packages-location",   // issue-56 backfix: file relocation, order-independent of the others
  "missing-root-readme",   // ENH-064 backfix: additive file backfill, order-independent of the others
  "chat-history-refilter",   // v0.7.12: backup + hand-off for pre-0.7.12 Claude chat history; runs once (own stamp), order-independent
  "frontmatter-schema",   // ENH-062: schema migration; own consent flag, never shares confirmBackfix
  "platform-split",
];

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Task A -- closes the kg_config_init <-> kg_upgrade dead end: kg_config_init
 * refuses to scaffold over a folder that already has decisions/lessons-
 * learned content (or an orphaned .kmgraph-id marker) and points the user at
 * kg_upgrade to register it, but until now kg_upgrade had no way to register
 * a graph that isn't already in the config registry -- resolveGraph() only
 * matches cwd against already-registered paths (resolution.ts), so an
 * unregistered-but-populated cwd always fell straight into handleUpgrade's
 * generic "No knowledge graph resolved" dead end.
 *
 * True iff `cwd` looks like an existing (but unregistered) knowledge graph:
 * either of the two content directories kg_config_init's own scaffold
 * creates is already present, or a .kmgraph-id marker survives from a prior
 * registration that's since been lost from the registry.
 */
function hasUnregisteredGraphContent(cwd: string): boolean {
  return (
    fs.existsSync(path.join(cwd, "decisions")) ||
    fs.existsSync(path.join(cwd, "lessons-learned")) ||
    readGraphIdMarker(cwd) !== null
  );
}

/**
 * Task A -- kg_config_init never auto-derives a name from a path (callers
 * always supply one explicitly and a collision is just a flat error, "use a
 * different name"); kg_upgrade's connect flow has no name parameter at all
 * (HandleUpgradeParams, below), so it derives one from the directory's own
 * basename and disambiguates against the registry itself rather than
 * bouncing the call back to the caller for a name that was never asked for.
 */
function deriveUniqueGraphName(config: KgConfig, cwd: string): string {
  const base = path.basename(cwd) || "graph";
  if (!config.graphs[base]) return base;
  let suffix = 2;
  while (config.graphs[`${base}-${suffix}`]) suffix++;
  return `${base}-${suffix}`;
}

/**
 * Task A -- registers `cwd` as a new graph, reusing an orphaned marker's
 * existing graphId when one is present rather than minting a fresh one.
 *
 * Deliberately different from handleConfigInit's own marker handling
 * (config.ts): that path treats ANY pre-existing marker on a fresh-scaffold
 * target as a hard conflict and refuses (config.test.ts's "Opus review SF-4"
 * test covers exactly this -- an orphaned marker there is never reused,
 * because kg_config_init might be about to scaffold blank content over a
 * directory secretly tracked under a different identity). This function
 * never scaffolds anything -- callers only reach it after confirming real
 * content already exists at `cwd` -- so a marker found here is presumptively
 * that same content's own prior identity, and reusing it preserves
 * continuity instead of minting a second, orphaned identity for one folder.
 *
 * Does NOT call scaffoldGraphDirectory: the whole premise of this category is
 * that the content is already there, so there is nothing to scaffold.
 */
function connectUnregisteredGraph(config: KgConfig, cwd: string): { name: string; graph: GraphConfig } {
  const existingMarker = readGraphIdMarker(cwd);
  const graphId = existingMarker ?? mintGraphId();
  // Idempotent no-op when `graphId` is the marker's own existing value
  // (utils.ts's writeGraphIdMarker); only actually writes when there was no
  // marker at all yet.
  writeGraphIdMarker(cwd, graphId);
  const name = deriveUniqueGraphName(config, cwd);
  const graph = registerGraphConfig(config, {
    name,
    kgPath: cwd,
    // Personal graphs already have their own scope:"user" resolution path
    // (resolvePersonalGraph) and never reach this branch -- see the
    // `params.scope === "user"` split in handleUpgrade.
    type: "project-local",
    categories: [],
    graphId,
  });
  return { name, graph };
}

/**
 * Parse YAML frontmatter from a file and return key-value pairs.
 * Only reads the first 30 lines to keep it cheap.
 */
function parseFrontmatter(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const lines = fs.readFileSync(filePath, "utf-8").split("\n");
  const result: Record<string, string> = {};
  if (lines[0]?.trim() !== "---") return result;
  for (let i = 1; i < Math.min(lines.length, 30); i++) {
    const line = lines[i];
    if (line.trim() === "---") break;
    const match = line.match(/^(\w[\w-]*):\s*(.*)$/);
    if (match) {
      result[match[1]] = match[2].trim();
    }
  }
  return result;
}

// issue-46 backfix: existing users' knowledge/ may already contain files
// corrupted by the filename-double-prepend / frontmatter-double-embed bugs
// (fixed going forward in capture.ts and the agent templates, but already-
// written files stay broken until migrated). This section detects and
// repairs both signatures. Conservative by design (ADR-063/ADR-040 precedent
// in this file, see applyStrayKnowledgeDir above): only merges frontmatter
// blocks when there is no field disagreement between them; a real conflict
// (same key, different value) is reported for manual review, never guessed.

interface RawFrontmatterBlock {
  /** 0-indexed line of the opening `---` */
  startLine: number;
  /** 0-indexed line of the closing `---` */
  endLine: number;
  /** top-level key -> its raw source lines (key line + any indented continuation lines) */
  fields: Map<string, string[]>;
  /** insertion order of keys, for stable output */
  order: string[];
  /**
   * True iff every non-blank line in the block is a `key:` line or an
   * indented continuation of one — i.e. the block plausibly IS frontmatter,
   * not prose that merely happens to contain a colon-prefixed line (e.g. a
   * "Note: ..." or "TODO: ..." line at column 0). Fable review (2026-08-18)
   * found `order.length > 0` alone still false-positives on exactly this
   * shape: a single stray `key:`-looking prose line among otherwise
   * non-matching lines was enough to pass the old guard.
   */
  looksLikeYaml: boolean;
}

function parseFrontmatterBlockRaw(lines: string[], startIdx: number): RawFrontmatterBlock | null {
  if (lines[startIdx]?.trim() !== "---") return null;
  let end = -1;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") { end = i; break; }
  }
  if (end === -1) return null;
  const fields = new Map<string, string[]>();
  const order: string[] = [];
  let currentKey: string | null = null;
  let looksLikeYaml = true;
  for (let i = startIdx + 1; i < end; i++) {
    const line = lines[i];
    const topMatch = line.match(/^([A-Za-z_][\w-]*):(.*)$/);
    if (topMatch) {
      currentKey = topMatch[1];
      fields.set(currentKey, [line]);
      order.push(currentKey);
    } else if (currentKey && /^\s/.test(line)) {
      fields.get(currentKey)!.push(line);
    } else if (line.trim() !== "") {
      // A non-blank line that's neither a `key:` nor an indented
      // continuation of one — real frontmatter never contains this; it's
      // prose. Once seen, this block can never look like YAML, even if a
      // later line happens to also match the key: pattern.
      currentKey = null;
      looksLikeYaml = false;
    } else {
      currentKey = null; // a blank line ends continuation eligibility
    }
  }
  return { startLine: startIdx, endLine: end, fields, order, looksLikeYaml };
}

/**
 * True only when the line immediately after block1's closing `---` is
 * itself a bare `---` (the doubled-frontmatter signature) AND the region
 * between that opening line and the next `---` actually parses as YAML in
 * full — every non-blank line is a `key:` field or an indented
 * continuation, not just "at least one" (see `looksLikeYaml`). A single
 * frontmatter block followed by a `---` used as a body horizontal rule
 * (e.g. a session snapshot that opens its body with a divider before a
 * "## Section" heading, possibly containing a "Note: ..."-shaped prose
 * line) has the same zero-gap shape but isn't real YAML — that's prose,
 * not a second frontmatter block, and must never be treated as one
 * (confirmed live data-loss bug, issue-46 backfix hardening: see
 * knowledge/sessions/2026-05/2026-05-25-*.md for a real-world example of
 * this exact shape).
 */
function detectDoubledFrontmatter(lines: string[]): { block1: RawFrontmatterBlock; block2: RawFrontmatterBlock } | null {
  const block1 = parseFrontmatterBlockRaw(lines, 0);
  if (!block1) return null;
  const block2 = parseFrontmatterBlockRaw(lines, block1.endLine + 1);
  if (!block2) return null;
  if (block2.order.length === 0 || !block2.looksLikeYaml) return null;
  return { block1, block2 };
}

/**
 * Union-merge two frontmatter blocks. Matching keys with identical raw text
 * are deduped; matching keys with different raw text are a genuine
 * disagreement (e.g. two different `status:` or `date:` values) and abort
 * the merge for this file rather than silently picking one — same
 * never-guess-on-real-conflict rule as applyStrayKnowledgeDir.
 */
function mergeFrontmatterBlocks(
  block1: RawFrontmatterBlock,
  block2: RawFrontmatterBlock
): { mergedLines: string[] } | { conflicts: string[] } {
  const conflicts: string[] = [];
  const fields = new Map<string, string[]>();
  const order: string[] = [];
  for (const key of block1.order) {
    fields.set(key, block1.fields.get(key)!);
    order.push(key);
  }
  for (const key of block2.order) {
    const incoming = block2.fields.get(key)!;
    if (fields.has(key)) {
      const existing = fields.get(key)!.join("\n");
      if (existing !== incoming.join("\n")) conflicts.push(key);
      continue;
    }
    fields.set(key, incoming);
    order.push(key);
  }
  if (conflicts.length > 0) return { conflicts };
  const out: string[] = ["---"];
  for (const key of order) out.push(...fields.get(key)!);
  out.push("---");
  return { mergedLines: out };
}

/** Exact-duplicate date prefix only, e.g. `2026-08-06-2026-08-06-main.md` ->
 *  `2026-08-06-main.md`. A near-duplicate (midnight rollover, e.g.
 *  `2026-07-12-2026-07-11-main.md`) is a different date, not a clean strip —
 *  those are reported for manual review rather than guessed at. */
const DOUBLED_DATE_FILENAME = /^(\d{4}-\d{2}-\d{2})-\1-(.+\.md)$/;
/** Looser signature (any two adjacent YYYY-MM-DD segments) used only to
 *  surface a manual-review note for the rollover case above — never renamed
 *  automatically. */
const NEAR_DOUBLED_DATE_FILENAME = /^(\d{4}-\d{2}-\d{2})-(\d{4}-\d{2}-\d{2})-(.+\.md)$/;
/** Same doubling, ADR side: `ADR-046-adr-046-{slug}.md` -> `ADR-046-{slug}.md`.
 *  `\2` requires the second ADR number to exactly match the first — without
 *  it, a file legitimately referencing a *different* ADR in its slug (e.g.
 *  `ADR-050-adr-046-followup-fix.md`) would be wrongly treated as doubled
 *  and stripped of that reference. */
const DOUBLED_ADR_FILENAME = /^(ADR-(\d+))-adr-\2-(.+\.md)$/i;

/** De-doubles a filename via whichever pattern matches, or null if neither does. */
function deDoubledFilename(entry: string): string | null {
  const dateMatch = entry.match(DOUBLED_DATE_FILENAME);
  if (dateMatch) return `${dateMatch[1]}-${dateMatch[2]}`;
  const adrMatch = entry.match(DOUBLED_ADR_FILENAME);
  if (adrMatch) return `${adrMatch[1]}-${adrMatch[3]}`;
  return null;
}

/** statSync().isDirectory() that answers false instead of throwing for an
 *  entry that can't be stat'ed at all -- a dangling symlink, a
 *  permission-denied entry, or one that vanished between readdir and stat.
 *  Same fail-safe posture plan-status-drift's scan already takes (Opus
 *  review, 2026-08-19): one bad directory entry must never crash an entire
 *  inspect/apply call and discard every result accumulated before it. */
function isDirectorySafe(fullPath: string): boolean {
  try {
    return fs.statSync(fullPath).isDirectory();
  } catch {
    return false;
  }
}

/** As above, for the isFile() side. */
function isFileSafe(fullPath: string): boolean {
  try {
    return fs.statSync(fullPath).isFile();
  } catch {
    return false;
  }
}

function captureCorruptionDirs(kgPath: string): string[] {
  const dirs: string[] = [];
  const sessionsRoot = path.join(kgPath, "sessions");
  if (fs.existsSync(sessionsRoot)) {
    for (const ym of fs.readdirSync(sessionsRoot)) {
      const full = path.join(sessionsRoot, ym);
      if (isDirectorySafe(full)) dirs.push(full);
    }
  }
  const decisionsRoot = path.join(kgPath, "decisions");
  if (fs.existsSync(decisionsRoot)) dirs.push(decisionsRoot);
  const lessonsRoot = path.join(kgPath, "lessons-learned");
  if (fs.existsSync(lessonsRoot)) {
    for (const cat of fs.readdirSync(lessonsRoot)) {
      const full = path.join(lessonsRoot, cat);
      if (isDirectorySafe(full)) dirs.push(full);
    }
  }
  return dirs;
}

/**
 * Check g — issue-46 backfix. Scans sessions/decisions/lessons-learned for
 * files already corrupted by the filename-double-prepend and
 * frontmatter-double-embed bugs (fixed prospectively elsewhere; this is the
 * retroactive repair for files written before the fix).
 */
function checkCaptureCorruption(kgPath: string): UpgradeItem[] {
  let doubledFrontmatter = 0;
  let doubledFilenames = 0;
  let nearDoubledFilenames = 0;

  for (const dir of captureCorruptionDirs(kgPath)) {
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith(".md")) continue;
      if (deDoubledFilename(entry)) doubledFilenames++;
      else if (NEAR_DOUBLED_DATE_FILENAME.test(entry)) nearDoubledFilenames++;
      const full = path.join(dir, entry);
      if (!isFileSafe(full)) continue;
      try {
        const lines = fs.readFileSync(full, "utf-8").split("\n");
        if (detectDoubledFrontmatter(lines)) doubledFrontmatter++;
      } catch {
        continue; // unreadable (permissions, vanished mid-scan) -- skip, don't let one bad file break the whole inspect
      }
    }
  }

  // Stale README index links: a link may reference a doubled filename that
  // no longer exists on disk (already renamed by hand, or by a prior
  // capture-corruption apply run) — this is the exact gap found in this
  // repo's own decisions/README.md for ADR-046. Only counts as a finding
  // when the de-doubled candidate actually exists (see applyCaptureCorruption
  // pass 3); otherwise there's nothing this migration could safely do.
  let staleReadmeLinks = 0;
  for (const readmeRelPath of ["sessions/README.md", "decisions/README.md", "lessons-learned/README.md"]) {
    const readmePath = path.join(kgPath, readmeRelPath);
    if (!fs.existsSync(readmePath)) continue;
    const content = fs.readFileSync(readmePath, "utf-8");
    for (const m of content.matchAll(/\]\(([^)]+\.md)\)/g)) {
      const linkTarget = m[1];
      const base = path.basename(linkTarget);
      const target = deDoubledFilename(base);
      if (!target) continue;
      const dedoubledLink = linkTarget.slice(0, linkTarget.length - base.length) + target;
      if (fs.existsSync(path.join(path.dirname(readmePath), dedoubledLink))) staleReadmeLinks++;
    }
  }

  if (doubledFrontmatter === 0 && doubledFilenames === 0 && nearDoubledFilenames === 0 && staleReadmeLinks === 0) return [];

  const parts: string[] = [];
  if (doubledFrontmatter > 0) parts.push(`${doubledFrontmatter} file(s) with a duplicated frontmatter block`);
  if (doubledFilenames > 0) parts.push(`${doubledFilenames} file(s) with an exact doubled date/ADR-number filename prefix`);
  if (nearDoubledFilenames > 0) parts.push(`${nearDoubledFilenames} file(s) with a near-doubled filename (different adjacent dates — needs manual review, not auto-renamed)`);
  if (staleReadmeLinks > 0) parts.push(`${staleReadmeLinks} README index link(s) pointing at a doubled filename`);

  return [{
    category: "capture-corruption",
    description: `issue-46: ${parts.join("; ")}`,
    details:
      `These were written before the capture.ts filename/frontmatter-ownership fix (issue-46) and stay ` +
      `corrupted until repaired. Run with apply: ["capture-corruption"], confirmBackfix: true to fix the ` +
      `unambiguous cases automatically (exact-duplicate filenames stripped; frontmatter blocks merged only ` +
      `when the two blocks don't disagree on any field). Anything ambiguous (a real field conflict, or a ` +
      `near-doubled filename from a midnight rollover) is reported, never guessed at — you'll get a list to ` +
      `resolve by hand.`,
  }];
}

/**
 * Apply g — issue-46 backfix. Conservative by construction: exact-duplicate
 * filenames are stripped (skipped with a report if the target name is
 * somehow already taken); frontmatter blocks are merged only when clean
 * (no key disagreement). Anything else is reported, not guessed.
 */
function applyCaptureCorruption(kgPath: string): string {
  let mergedCount = 0;
  let renamedCount = 0;
  const reviewNeeded: string[] = [];

  // Pass 1: frontmatter merges (in place, same filename)
  for (const dir of captureCorruptionDirs(kgPath)) {
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith(".md")) continue;
      const full = path.join(dir, entry);
      if (!isFileSafe(full)) continue;
      let raw: string;
      try {
        raw = fs.readFileSync(full, "utf-8");
      } catch {
        continue; // unreadable (permissions, vanished mid-scan) -- skip, don't let one bad file abort the whole apply
      }
      const lines = raw.split("\n");
      const doubled = detectDoubledFrontmatter(lines);
      if (!doubled) continue;
      const result = mergeFrontmatterBlocks(doubled.block1, doubled.block2);
      if ("conflicts" in result) {
        reviewNeeded.push(`${path.relative(kgPath, full)}: frontmatter fields disagree (${result.conflicts.join(", ")}) — not auto-merged`);
        continue;
      }
      const rest = lines.slice(doubled.block2.endLine + 1);
      const newContent = [...result.mergedLines, ...rest].join("\n");
      // backupOnce, NOT a bare writeFileSync (Opus review, 2026-08-19): this
      // is the same ADR-063 never-clobber-an-earlier-backup rule that
      // diff-blank-reconstruction and plan-status-drift already follow. The
      // categories share write targets under sessions/ and are applied in
      // separate runs as often as together, so an unconditional write here
      // would overwrite a .bak holding the true original with content another
      // category had already mutated -- making the original unrecoverable.
      backupOnce(full, raw);
      fs.writeFileSync(full, newContent, "utf-8");
      mergedCount++;
    }
  }

  // Pass 2: exact-duplicate filename renames (separate pass so a file
  // needing both operations gets its content fixed before its path moves).
  // Covers both the session/date pattern and the ADR-number pattern.
  for (const dir of captureCorruptionDirs(kgPath)) {
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith(".md")) continue;
      const target = deDoubledFilename(entry);
      if (!target) {
        if (NEAR_DOUBLED_DATE_FILENAME.test(entry)) {
          reviewNeeded.push(`${path.relative(kgPath, path.join(dir, entry))}: near-doubled filename (different adjacent dates, likely a midnight rollover) — not auto-renamed, resolve manually`);
        }
        continue;
      }
      const targetFull = path.join(dir, target);
      const srcFull = path.join(dir, entry);
      if (fs.existsSync(targetFull)) {
        reviewNeeded.push(`${path.relative(kgPath, srcFull)}: target filename ${target} already exists — not auto-renamed`);
        continue;
      }
      fs.renameSync(srcFull, targetFull);
      renamedCount++;
    }
  }

  // Pass 3: fix README index links pointing at a doubled filename — whether
  // that file was just renamed above, or was already renamed by hand
  // earlier (leaving only the index stale, the exact case found in this
  // repo's own decisions/README.md for ADR-046). A link is only rewritten
  // when the de-doubled target actually exists on disk; otherwise it's
  // reported, never guessed at.
  let readmeLinksFixed = 0;
  for (const readmeRelPath of ["sessions/README.md", "decisions/README.md", "lessons-learned/README.md"]) {
    const readmePath = path.join(kgPath, readmeRelPath);
    if (!fs.existsSync(readmePath)) continue;
    let content = fs.readFileSync(readmePath, "utf-8");
    let changed = false;
    content = content.replace(/\]\(([^)]+\.md)\)/g, (whole, linkTarget: string) => {
      const base = path.basename(linkTarget);
      const target = deDoubledFilename(base);
      if (!target) return whole;
      const dedoubledLink = linkTarget.slice(0, linkTarget.length - base.length) + target;
      const candidateFull = path.join(path.dirname(readmePath), dedoubledLink);
      if (!fs.existsSync(candidateFull)) {
        reviewNeeded.push(`${readmeRelPath}: link to ${linkTarget} looks doubled but ${dedoubledLink} doesn't exist — not auto-fixed`);
        return whole;
      }
      changed = true;
      readmeLinksFixed++;
      return `](${dedoubledLink})`;
    });
    if (changed) fs.writeFileSync(readmePath, content, "utf-8");
  }

  const parts = [
    // "kept" not "written": backupOnce() leaves an existing .bak in place
    // rather than overwriting it, so the guarantee is that a backup exists —
    // not that this run is the one that created it.
    `${mergedCount} frontmatter block(s) merged` + (mergedCount > 0 ? " (.bak backup kept for each)" : ""),
    `${renamedCount} filename(s) de-duplicated`,
    `${readmeLinksFixed} README link(s) repointed`,
  ];
  if (reviewNeeded.length > 0) {
    parts.push(`${reviewNeeded.length} item(s) need manual review:\n  - ${reviewNeeded.join("\n  - ")}`);
  }
  return parts.join("; ");
}

/**
 * Check a — verify required KG subdirectories exist.
 */
function checkDirectories(kgPath: string): UpgradeItem[] {
  const required = [
    "templates",        // was "knowledge" — project/knowledge/knowledge/ is nonsensical
    "lessons-learned",
    "decisions",
    "sessions",
    "chat-history",
    "tmp",
  ];
  const missing = required.filter((d) => !fs.existsSync(path.join(kgPath, d)));
  if (missing.length === 0) return [];
  return [
    {
      category: "directories",
      description: `Missing directories: ${missing.join(", ")}`,
      details: `Run with apply: ["directories"] to create them under ${kgPath}`,
    },
  ];
}

// ── issue-47 backfix: reconstruct blank "key files modified" sections ──────────

/**
 * True if `kgPath` is inside a git working tree at all. This tool's stated
 * audience includes MCP-only installs with a non-git KG -- without this
 * guard, every helper below would fail closed into "no main/master, commit
 * unresolvable" for every single blank session file, and the category would
 * mutate every one of them with a false-positive "could not be
 * reconstructed" note (found in review, 2026-08-18: verified live against a
 * non-git kgPath).
 */
function isInsideGitRepo(kgPath: string): boolean {
  try {
    execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: kgPath, stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

/**
 * True if `branch` should be treated as the resolved default branch --
 * exact match, or a descriptive-suffix variant real session files actually
 * carry (found in review, 2026-08-18, against this repo's own KG: e.g.
 * `main (post-merge; was v0.6.17-...)`). A plain string-equality check
 * misclassifies these as feature branches and flags them as bug-affected
 * when they're actually fine.
 */
function isOnDefaultBranch(branch: string, defaultBranch: string): boolean {
  return branch === defaultBranch || branch.startsWith(`${defaultBranch} `) || branch.startsWith(`${defaultBranch}(`);
}

/**
 * Resolve the repo's default branch as a local ref, same convention as
 * agents/session-summary-agent.md and skills/kmg-docs-impact-scan/SKILL.md's
 * fixed sites (c2, v0.7.2): try `main`, then `master`. Returns null if
 * neither resolves (not an error -- callers report the specific reason).
 */
function resolveDefaultBranchForGit(kgPath: string): string | null {
  for (const candidate of ["main", "master"]) {
    try {
      execFileSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${candidate}`], {
        cwd: kgPath,
        stdio: "pipe",
      });
      return candidate;
    } catch {
      // not this candidate, try the next
    }
  }
  return null;
}

/** True if `commitRef` still resolves to a real commit in local git history. */
function isCommitResolvable(kgPath: string, commitRef: string): boolean {
  try {
    execFileSync("git", ["cat-file", "-e", `${commitRef}^{commit}`], { cwd: kgPath, stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

/** `git merge-base a b`, or null if it fails (e.g. unrelated histories). */
function gitMergeBase(kgPath: string, a: string, b: string): string | null {
  try {
    return execFileSync("git", ["merge-base", a, b], { cwd: kgPath, stdio: "pipe" }).toString().trim();
  } catch {
    return null;
  }
}

/**
 * `git diff --name-only a b`. Returns null when git could not answer at all,
 * NOT an empty array (Opus review, 2026-08-19): the caller writes a factual
 * "confirmed empty via git history" claim into the user's session file on an
 * empty list, so "git ran and found no changed files" and "git failed" must
 * stay distinguishable -- collapsing them made a failed diff get recorded as
 * verified fact. Never throws.
 */
function gitDiffNameOnly(kgPath: string, a: string, b: string): string[] | null {
  try {
    const out = execFileSync("git", ["diff", "--name-only", a, b], { cwd: kgPath, stdio: "pipe" }).toString();
    return out.split("\n").filter((l) => l.trim().length > 0);
  } catch {
    return null;
  }
}

interface BlankDiffSessionFile {
  fullPath: string;
  relName: string;
  commitRef: string | null;
  reconstructable: boolean;
}

/**
 * Sentinel marking a session file as already handled by this backfix --
 * every write path below (reconstructed-with-files, reconstructed-empty,
 * AND the unresolvable note) includes this exact string in its inserted
 * comment. Checking for it (not just the file-list marker) is what makes a
 * second run idempotent: without it, the unresolvable-note and
 * reconstructed-empty paths wrote no `← modified this session` marker, so
 * every re-run re-classified the file as still-blank and appended another
 * note, unbounded (found in review, 2026-08-18 -- verified live: note count
 * went 1 -> 2 across two runs, and the destructive part -- see below --
 * made the original content unrecoverable after that).
 */
const BACKFIX_SENTINEL = "issue-47 backfix (c2";

/**
 * Walks sessions/<month>/*.md, classifying each file with a blank "key files
 * modified" section (no `← modified this session` marker AND no
 * BACKFIX_SENTINEL anywhere in the body) into: correctly blank (captured on
 * the default branch -- not a gap), reconstructable (feature branch,
 * recorded commit still resolvable), or unresolvable (feature branch,
 * commit gone). Shared by check and apply so the two never disagree on
 * classification. Returns all-empty immediately if kgPath isn't inside a
 * git repo at all -- nothing to (mis)classify without git available.
 */
function findBlankDiffSessionFiles(kgPath: string): {
  correctlyBlank: number;
  reconstructable: BlankDiffSessionFile[];
  unresolvable: BlankDiffSessionFile[];
} {
  const sessionsDir = path.join(kgPath, "sessions");
  const result = { correctlyBlank: 0, reconstructable: [] as BlankDiffSessionFile[], unresolvable: [] as BlankDiffSessionFile[] };
  if (!fs.existsSync(sessionsDir)) return result;
  if (!isInsideGitRepo(kgPath)) return result;

  const defaultBranch = resolveDefaultBranchForGit(kgPath);
  // Same fail-safe as the isInsideGitRepo guard above (Opus review,
  // 2026-08-19). Without a resolved default branch -- a repo whose default is
  // `trunk`/`develop`/`dev`, or one with no commits yet -- NOTHING here is
  // classifiable: isOnDefaultBranch() can never match, so a session file
  // captured on `trunk` and correctly blank would be misfiled as
  // `unresolvable` and have a false "could not be reconstructed" note written
  // into it, and the reconstructable test can never pass either, so EVERY
  // blank session file in the repo would be mutated. Skipping matches the
  // stated project convention for this exact case (skills/
  // kmg-docs-impact-scan/SKILL.md step 1: "if neither resolves ... report
  // skipped -- do not error").
  if (!defaultBranch) return result;

  for (const ym of fs.readdirSync(sessionsDir)) {
    const ymDir = path.join(sessionsDir, ym);
    if (isDirectorySafe(ymDir)) {
      for (const entry of fs.readdirSync(ymDir)) {
        if (!entry.endsWith(".md") || entry === "README.md") continue;
        const full = path.join(ymDir, entry);
        if (!isFileSafe(full)) continue;
        let fm: Record<string, string>;
        let body: string;
        try {
          fm = parseFrontmatter(full);
          body = fs.readFileSync(full, "utf-8");
        } catch {
          continue; // unreadable (permissions, vanished mid-scan) -- skip, don't let one bad file break the whole scan
        }
        const branch = fm["branch"];
        if (!branch) continue; // no branch recorded -- can't classify, skip rather than guess

        if (body.includes("← modified this session") || body.includes(BACKFIX_SENTINEL)) continue; // already populated or already handled by this backfix

        if (isOnDefaultBranch(branch, defaultBranch)) {
          result.correctlyBlank++;
          continue;
        }

        const commitRef = fm["as_of_commit"] || fm["commit"] || null;
        const item: BlankDiffSessionFile = { fullPath: full, relName: `${ym}/${entry}`, commitRef, reconstructable: false };
        if (commitRef && commitRef !== "TBD" && isCommitResolvable(kgPath, commitRef)) {
          item.reconstructable = true;
          result.reconstructable.push(item);
        } else {
          result.unresolvable.push(item);
        }
      }
    }
  }
  return result;
}

function checkDiffBlankReconstruction(kgPath: string): UpgradeItem[] {
  const { reconstructable, unresolvable } = findBlankDiffSessionFiles(kgPath);
  if (reconstructable.length === 0 && unresolvable.length === 0) return [];

  const parts: string[] = [];
  if (reconstructable.length > 0) parts.push(`${reconstructable.length} session file(s) with a blank "key files modified" section, reconstructable from git history`);
  if (unresolvable.length > 0) parts.push(`${unresolvable.length} session file(s) with a blank section whose recorded commit is no longer resolvable`);

  return [{
    category: "diff-blank-reconstruction",
    description: `issue-47: ${parts.join("; ")}`,
    details:
      `These were captured while HEAD equaled the default branch (pre-branch, e.g. mid ` +
      `spec-drafting), before the git-diff-base fix (issue-47) landed -- "git diff main...HEAD" ` +
      `was silently empty in that state, leaving the section blank with no explanation. Run with ` +
      `apply: ["diff-blank-reconstruction"], confirmBackfix: true to best-effort reconstruct the ` +
      `modified-file list from git history for cases where the recorded commit is still resolvable ` +
      `(via the corrected merge-base logic). Unresolvable cases (deleted branch, gc'd commit) get an ` +
      `explanatory note instead -- never a fabricated file list.`,
  }];
}

/**
 * Apply g — issue-47 backfix. Conservative by construction, mirroring
 * capture-corruption: a .bak backup is written before any rewrite, and an
 * unresolvable commit gets an honest note, never a guessed file list. A
 * reconstruction that finds the historical commit IS the default branch's
 * merge-base (nothing actually changed, even historically) still counts as
 * reconstructed -- an explained, git-verified empty list is strictly better
 * than an unexplained blank.
 */
/** Write a .bak backup only if one doesn't already exist -- never clobber an earlier, possibly-original backup with a later, already-mutated write (ADR-063). */
function backupOnce(fullPath: string, raw: string): void {
  const bakPath = `${fullPath}.bak`;
  if (!fs.existsSync(bakPath)) fs.writeFileSync(bakPath, raw, "utf-8");
}

function applyDiffBlankReconstruction(kgPath: string): string {
  const { reconstructable, unresolvable } = findBlankDiffSessionFiles(kgPath);
  const defaultBranch = resolveDefaultBranchForGit(kgPath);
  let reconstructedCount = 0;
  let notedCount = 0;
  const stamp = new Date().toISOString().slice(0, 10);

  /** The single honest-failure note shape, shared by both loops below. */
  const unresolvableNote = (reason: string): string =>
    `\n<!-- ${BACKFIX_SENTINEL}, ${stamp}): "key files modified" could not be reconstructed -- ` +
    `${reason} in local git history. -->\n`;

  for (const item of unresolvable) {
    const raw = fs.readFileSync(item.fullPath, "utf-8");
    backupOnce(item.fullPath, raw);
    // No `!defaultBranch` arm here: findBlankDiffSessionFiles now returns an
    // all-empty result when the default branch doesn't resolve, so both lists
    // are empty in that case and this loop never runs.
    const reason = !item.commitRef
      ? "no commit was recorded"
      : item.commitRef === "TBD"
        ? 'the recorded commit is still the placeholder "TBD" -- never actually filled in'
        : `recorded commit ${item.commitRef} is no longer resolvable`;
    fs.writeFileSync(item.fullPath, insertAfterExternalFilesHeading(raw, unresolvableNote(reason)), "utf-8");
    notedCount++;
  }

  for (const item of reconstructable) {
    const commitRef = item.commitRef as string; // reconstructable implies non-null
    // defaultBranch is guaranteed non-null here: findBlankDiffSessionFiles only
    // populates `reconstructable` after resolving it (isInsideGitRepo + a
    // resolved default branch are both prerequisites for reaching this branch).
    const mergeBase = gitMergeBase(kgPath, defaultBranch as string, commitRef);
    // Three distinct outcomes that must NOT collapse into one (Opus review,
    // 2026-08-19): null = git could not answer (no merge-base -- unrelated
    // histories -- or the diff itself failed), which is a failure and gets an
    // honest note; [] = git answered "nothing changed", which is a verified
    // fact and may be written as one. The old single-expression form folded
    // both git-failure paths into [] and then asserted "confirmed empty via
    // git history" over them.
    const fileList: string[] | null =
      mergeBase === null
        ? null
        : mergeBase === commitRef
          ? [] // commit IS the merge-base: genuinely nothing diverged, no diff needed
          : gitDiffNameOnly(kgPath, mergeBase, commitRef);

    const raw = fs.readFileSync(item.fullPath, "utf-8");
    backupOnce(item.fullPath, raw);
    let block: string;
    if (fileList === null) {
      const reason = mergeBase === null
        ? `no merge base between ${defaultBranch} and commit ${commitRef} could be computed (unrelated histories?)`
        : `"git diff" against the merge base of ${defaultBranch} and commit ${commitRef} failed`;
      block = unresolvableNote(reason);
      notedCount++;
    } else if (fileList.length > 0) {
      block =
        `\n<!-- ${BACKFIX_SENTINEL}, ${stamp}): reconstructed from git history (best-effort) -->\n` +
        fileList.map((f) => `- \`${f}\` ← modified this session (reconstructed)`).join("\n") + "\n";
      reconstructedCount++;
    } else {
      block =
        `\n<!-- ${BACKFIX_SENTINEL}, ${stamp}): "key files modified" confirmed empty via git ` +
        `history -- no files changed at commit ${commitRef} relative to ${defaultBranch}. -->\n`;
      reconstructedCount++;
    }
    fs.writeFileSync(item.fullPath, insertAfterExternalFilesHeading(raw, block), "utf-8");
  }

  return `${reconstructedCount} session file(s) reconstructed, ${notedCount} left with an unresolvable note.`;
}

/**
 * Insert `block` immediately after the FULL LINE containing the
 * "**External files:**" heading, if present; otherwise append it at the end
 * of the file with its own heading, so the note is never silently dropped
 * just because a file predates that section existing.
 *
 * Splicing right after the heading substring (not the end of its line) is
 * wrong when the heading has inline content on the same line -- e.g.
 * `**External files:** none this session` -- which orphans " none this
 * session" onto its own line below the inserted block (found in review,
 * 2026-08-18, verified live). Find the end of that line instead.
 */
function insertAfterExternalFilesHeading(content: string, block: string): string {
  const heading = "**External files:**";
  const idx = content.indexOf(heading);
  if (idx === -1) {
    return content.replace(/\n?$/, `\n\n**External files (issue-47 backfix):**\n${block}`);
  }
  const lineEnd = content.indexOf("\n", idx);
  const insertAt = lineEnd === -1 ? content.length : lineEnd + 1;
  return content.slice(0, insertAt) + block + content.slice(insertAt);
}

// ── issue-49 backfix: plan Safety-Header STATUS drift (plan-status-drift) ──

/**
 * Frozen Safety-Header placeholder strings this category recognizes. Both
 * Tier A's write-guard and Tier B's candidate-matcher MUST consume this
 * exact same list -- never let one tier's placeholder recognition drift
 * from the other's (c6 plan Step 2, gap #1). The pre-c7 string is always
 * recognized; c7 renames it going forward for newly-born plans to a second
 * string, recognized too, so this category doesn't silently stop working on
 * existing plans once c7 lands, and correctly covers new-shape ones.
 */
const FROZEN_PLACEHOLDERS = [
  "**STATUS:** 🔴 STOPPED (Waiting for Manual Approval of Step 1)",
  "**STATUS:** 🔴 AWAITING APPROVAL (Waiting for Manual Approval of Step 1)",
];

/**
 * Normalize a string for comparison purposes: CRLF/lone-CR -> LF, strip
 * trailing newlines entirely (not collapse to one -- "text\n" and "text"
 * must compare equal), strip a leading BOM. Both tiers of detection, and
 * Tier A's write-time re-check, must call this SAME function -- never two
 * independently written near-identical passes (c6 plan Step 2, gap #2).
 */
function normalizeForCompare(s: string): string {
  return s.replace(/^﻿/, "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
}

/**
 * Extract the first line matching `^**STATUS:**` (the Safety-Header line),
 * or null if none found. Anchored to the header line specifically -- never
 * scans the rest of the body for placeholder-shaped text (this plan's own
 * body, and c7's, both quote old/new placeholder strings verbatim in prose;
 * a whole-file substring match would mis-fire on files like these).
 */
function extractStatusLine(content: string): string | null {
  for (const line of content.split(/\r\n|\r|\n/)) {
    if (/^\*\*STATUS:\*\*/.test(line)) return line;
  }
  return null;
}

/** The STATUS value portion after the `**STATUS:**` label (e.g. `🔴 STOPPED (...)`). */
function statusValueOf(statusLine: string): string {
  return statusLine.replace(/^\*\*STATUS:\*\*\s*/, "");
}

/** True if `statusLine` is one of the recognized frozen placeholders, normalized-compared. */
function isFrozenPlaceholder(statusLine: string): boolean {
  const normalized = normalizeForCompare(statusLine);
  return FROZEN_PLACEHOLDERS.some((p) => normalizeForCompare(p) === normalized);
}

/**
 * True if `canonicalContent` and `mirrorContent` are identical apart from
 * their respective STATUS lines, after normalization. Replaces each file's
 * STATUS line with a common sentinel before comparing, so the STATUS line's
 * own content difference (the whole point of a Tier A finding) never
 * counts against "identical".
 */
function restIdenticalApartFromStatus(canonicalContent: string, mirrorContent: string, canonicalStatus: string, mirrorStatus: string): boolean {
  const strip = (content: string, statusLine: string): string => {
    const idx = content.indexOf(statusLine);
    if (idx === -1) return content;
    return content.slice(0, idx) + " STATUS " + content.slice(idx + statusLine.length);
  };
  return normalizeForCompare(strip(canonicalContent, canonicalStatus)) === normalizeForCompare(strip(mirrorContent, mirrorStatus));
}

/**
 * Replace `oldStatusLine` with `newStatusLine` inside `content`, touching
 * nothing else -- crucially, the surrounding line-terminator bytes are
 * left completely untouched (both extracted lines are terminator-free, per
 * extractStatusLine's split/rejoin), so the mirror's own line-ending
 * convention (CRLF/LF) is preserved automatically, never overwritten with
 * canonical's (c6 plan Step 2, write-side gap: splicing in canonical's raw
 * text including its own terminator would have produced a mixed-line-ending
 * file).
 */
function spliceStatusLine(content: string, oldStatusLine: string, newStatusLine: string): string {
  const idx = content.indexOf(oldStatusLine);
  if (idx === -1) return content; // defensive no-op; callers only invoke this once a finding has proven the line exists
  return content.slice(0, idx) + newStatusLine + content.slice(idx + oldStatusLine.length);
}

interface TierAFinding {
  canonicalPath: string;
  mirrorPath: string;
  canonicalStatusLine: string;
  mirrorStatusLine: string;
  // The exact mirror bytes this finding validated -- callers MUST splice
  // and write these bytes, not re-read the file, or a save landing between
  // this read and the write would be spliced/written unvalidated (Opus
  // review, 2026-08-19: the predicate was re-derived fresh, but the bytes
  // it approved and the bytes actually written were two different reads).
  mirrorContent: string;
}

/**
 * Re-derives the FULL three-clause Tier A write predicate fresh from disk
 * every time it's called -- both `checkPlanStatusDrift()` (for counting)
 * and `applyPlanStatusDrift()` (immediately before writing) call this SAME
 * function, and apply NEVER trusts a pre-computed finding list. This is
 * what makes Tier B structurally impossible to auto-apply, not merely
 * asserted: a Tier B canonical (frozen placeholder) can never satisfy
 * clause 2 below (`canonicalHasComplete`), and the AND -- not OR -- is what
 * closes the "mirror hand-annotated to something real" overwrite risk.
 *
 * The three conditions, all required:
 * 1. The two STATUS lines differ (normalized).
 * 2. The mirror's STATUS matches `^🔴` (any stopped-shaped variant) AND
 *    canonical's STATUS contains `✅ COMPLETE`.
 * 3. The rest of the file is identical apart from that line (normalized).
 */
function computeTierAFinding(canonicalPath: string, mirrorPath: string): TierAFinding | null {
  if (!fs.existsSync(canonicalPath) || !fs.existsSync(mirrorPath)) return null;
  const canonicalContent = fs.readFileSync(canonicalPath, "utf-8");
  const mirrorContent = fs.readFileSync(mirrorPath, "utf-8");
  const canonicalStatus = extractStatusLine(canonicalContent);
  const mirrorStatus = extractStatusLine(mirrorContent);
  if (canonicalStatus === null || mirrorStatus === null) return null;

  if (normalizeForCompare(canonicalStatus) === normalizeForCompare(mirrorStatus)) return null; // clause 1

  const mirrorLooksStopped = statusValueOf(mirrorStatus).startsWith("🔴");
  const canonicalHasComplete = canonicalStatus.includes("✅ COMPLETE");
  if (!(mirrorLooksStopped && canonicalHasComplete)) return null; // clause 2 (AND, not OR)

  if (!restIdenticalApartFromStatus(canonicalContent, mirrorContent, canonicalStatus, mirrorStatus)) return null; // clause 3

  return { canonicalPath, mirrorPath, canonicalStatusLine: canonicalStatus, mirrorStatusLine: mirrorStatus, mirrorContent };
}

/** True if a canonical (and, if present, its mirror) qualify as a Tier B candidate: exact-match frozen placeholder, never a fuzzy STOPPED-substring match. */
function isTierBCandidate(canonicalStatus: string, mirrorStatus: string | null): boolean {
  if (!isFrozenPlaceholder(canonicalStatus)) return false;
  return mirrorStatus === null || isFrozenPlaceholder(mirrorStatus);
}

/**
 * Best-effort branch-segment guess from a plan filename: strip `.md`, strip
 * a trailing `-plan` suffix. Stated explicitly per the plan: this rarely
 * matches a real branch name for this project's actual naming convention --
 * kept only because the `Related: Shares branch` line never discriminates
 * (all 8 in-flight v0.7.2-c* plans share one identical branch string, and
 * the 5 already-completed plans that COULD be discriminated by branch name
 * have no `Shares branch` line at all).
 */
function extractBranchCandidateFromFilename(filename: string): string {
  return filename.replace(/\.md$/, "").replace(/-plan$/, "");
}

/**
 * Extract the merged branch segment from one git merge-commit subject line,
 * or null if the subject doesn't parse (a large fraction of real merge
 * history -- ~38% in this repo -- doesn't; that's expected, not a bug: Tier
 * B is report-only, so an unparseable subject just means missing evidence,
 * never a false positive).
 *
 * 1. PR shape: everything after the FIRST `/` following the literal
 *    substring "from " -- branch names here can contain `/` themselves
 *    (e.g. `technomensch/dependabot/npm_and_yarn/...`), so first-slash, not
 *    last-slash or basename-style extraction.
 * 2. `Merge branch '<branch>'` shape (pre-PR-era / non-GitHub merges):
 *    the single-quoted segment.
 * 3. Anything else, including a subject with no branch name at all (a
 *    GitHub setting that uses the PR title as the merge subject): skip.
 */
function extractMergedBranchSegment(subject: string): string | null {
  const fromIdx = subject.indexOf("from ");
  if (fromIdx !== -1) {
    const after = subject.slice(fromIdx + "from ".length);
    const slashIdx = after.indexOf("/");
    if (slashIdx !== -1) return after.slice(slashIdx + 1).trim();
  }
  const branchMatch = subject.match(/Merge branch '([^']+)'/);
  return branchMatch ? branchMatch[1] : null;
}

/**
 * True if `branchCandidate` was ever merged into `defaultBranch`, by EXACT
 * string equality against each parsed merge-commit subject's extracted
 * segment -- never regex/substring matching, which produces real false
 * positives in this repo's own history (e.g. `v0.7.1.4-version-sync` is a
 * substring-match false-positive for `v0.7.1.4-issue-45-...`, confirmed
 * live; `git log -F --grep=...` does NOT fix this, since `-F` disables
 * regex metacharacters but does not anchor the match).
 *
 * A false `false` here means "no evidence found" (squash-merge, rebase-
 * merge, deleted branch with no surviving merge commit, or genuinely not
 * merged) -- this signal is a boolean "was this branch ever merged," not
 * uniquely identifying "the" merge commit (three branch names in this
 * repo's own history were each merged more than once).
 */
function wasBranchMerged(projectRoot: string, defaultBranch: string, branchCandidate: string): boolean {
  try {
    const out = execFileSync("git", ["log", defaultBranch, "--merges", "--format=%s"], { cwd: projectRoot, stdio: "pipe" }).toString();
    for (const subject of out.split("\n")) {
      if (!subject.trim()) continue;
      if (extractMergedBranchSegment(subject) === branchCandidate) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Walk upward from `startDir` looking for a `knowledge/plans/` directory,
 * stopping at (and returning) a `.git`-marked directory even if
 * `knowledge/plans/` doesn't exist there. Deliberately does NOT reuse
 * `resolveEffectiveCwd()` -- verified it has no git/project-root ascent
 * logic at all (`platform-cwd.ts`: `sandboxCwd ?? workspaceRootParam ??
 * process.cwd()`), so `path.join(cwd, "knowledge/plans")` against a bare
 * `process.cwd()` would silently return zero findings from any
 * subdirectory. Returns null if walked to the filesystem root and found
 * neither marker.
 */
function findProjectRoot(startDir: string): string | null {
  let dir = path.resolve(startDir);
  for (;;) {
    if (fs.existsSync(path.join(dir, "knowledge", "plans")) || fs.existsSync(path.join(dir, ".git"))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null; // reached filesystem root
    dir = parent;
  }
}

/**
 * Cheap, git-log-free count of Tier A findings only -- used by the apply
 * loop's gate decision (skip-the-ask when there's genuinely nothing to
 * repair), computed fresh via the exact same `computeTierAFinding()`
 * predicate the full scan and the write path both use, so this can never
 * diverge from what apply actually does.
 */
function countTierAFindings(projectRoot: string): number {
  const plansDir = path.join(projectRoot, "knowledge", "plans");
  if (!fs.existsSync(plansDir)) return 0;
  const mirrorDir = path.join(os.homedir(), ".claude", "plans");
  let count = 0;
  for (const f of fs.readdirSync(plansDir)) {
    if (!f.endsWith(".md")) continue;
    const canonicalPath = path.join(plansDir, f);
    try {
      if (!fs.statSync(canonicalPath).isFile()) continue;
      if (computeTierAFinding(canonicalPath, path.join(mirrorDir, f))) count++;
    } catch {
      continue; // unreadable/vanished entry (permissions, dangling symlink, race) -- skip, don't let one bad file break the count
    }
  }
  return count;
}

function checkPlanStatusDrift(cwd: string): UpgradeItem[] {
  const projectRoot = findProjectRoot(cwd);
  if (!projectRoot) return [];
  const plansDir = path.join(projectRoot, "knowledge", "plans");
  if (!fs.existsSync(plansDir)) return [];
  const mirrorDir = path.join(os.homedir(), ".claude", "plans");

  // A flat, non-recursive listing naturally excludes an archive/ subdirectory's
  // contents (per Step 1's scope note) without any special-casing.
  const planFiles = fs.readdirSync(plansDir).filter((f) => {
    if (!f.endsWith(".md")) return false;
    try {
      return fs.statSync(path.join(plansDir, f)).isFile();
    } catch {
      return false; // unreadable/vanished between readdir and stat -- skip, don't let one bad entry break the whole inspect
    }
  });

  const defaultBranch = resolveDefaultBranchForGit(projectRoot);

  let tierACount = 0;
  let tierBCount = 0;
  const tierBLines: string[] = [];

  for (const f of planFiles) {
    const canonicalPath = path.join(plansDir, f);
    const mirrorPath = path.join(mirrorDir, f);
    try {
      const canonicalContent = fs.readFileSync(canonicalPath, "utf-8");
      const canonicalStatus = extractStatusLine(canonicalContent);
      if (canonicalStatus === null) continue; // no Safety-Header STATUS line -- not a plan this category understands

      if (computeTierAFinding(canonicalPath, mirrorPath)) {
        tierACount++;
        continue; // mutually exclusive with Tier B by construction -- see computeTierAFinding's doc comment
      }

      const mirrorExists = fs.existsSync(mirrorPath);
      const mirrorStatus = mirrorExists ? extractStatusLine(fs.readFileSync(mirrorPath, "utf-8")) : null;
      if (isTierBCandidate(canonicalStatus, mirrorStatus)) {
        tierBCount++;
        const branchCandidate = extractBranchCandidateFromFilename(f);
        const merged = defaultBranch ? wasBranchMerged(projectRoot, defaultBranch, branchCandidate) : false;
        tierBLines.push(
          `${f}: candidate branch "${branchCandidate}" (filename-derived, best-effort, rarely a real match) -- ` +
          (merged
            ? "merge evidence FOUND (branch-level only -- cannot distinguish this plan from any sibling sharing the same branch string)"
            : "no merge evidence found (squash/rebase-merge produces no merge commit to find, or genuinely not yet merged)")
        );
      }
    } catch {
      continue; // unreadable file (permissions, vanished mid-scan, dangling symlink) -- skip, don't let one bad file break the whole inspect
    }
  }

  let orphanedCount = 0;
  if (fs.existsSync(mirrorDir)) {
    for (const f of fs.readdirSync(mirrorDir)) {
      if (f.endsWith(".md") && !fs.existsSync(path.join(plansDir, f))) orphanedCount++;
    }
  }

  // Orphans are informational-only by design (Step 1's scope note) and must
  // NEVER by themselves satisfy this emit gate (Opus review, 2026-08-19,
  // finding #2): an upgrades[] entry gets added to the wizard's
  // _mcp_apply[] and offered for apply, but applyPlanStatusDrift() has
  // nothing to repair for an orphan-only case (0 Tier A), so it would
  // report "0 synced" and the identical item would reappear on every future
  // inspect, forever, with no action able to clear it. (A warnings[]-routed
  // alternative was considered and rejected: kmg-upgrade-inspector.md's
  // warnings[] contract routes every entry through the platform-split
  // wizard flow, which has no handler for an unrelated informational note
  // -- reusing it here would just recreate finding #1's bug under a new
  // category. Folding the orphan count into the Tier A/B item's own
  // description below, and saying nothing when orphans are the only thing
  // found, was the reviewer's own stated alternative fix.)
  if (tierACount === 0 && tierBCount === 0) return [];

  return [{
    category: "plan-status-drift",
    description:
      `issue-49: ${tierACount} Tier A mirror-drift, auto-repairable; ${tierBCount} Tier B candidates, ` +
      `needs manual review; ${orphanedCount} orphaned mirror-only files, informational`,
    details:
      `Tier A: knowledge/plans/X.md's Safety-Header STATUS is ahead of its ~/.claude/plans/X.md mirror ` +
      `(canonical already "✅ COMPLETE", mirror still a frozen "🔴 STOPPED"/"🔴 AWAITING APPROVAL" ` +
      `placeholder, rest of the file identical) -- safe, mechanical, one-direction repair (canonical -> ` +
      `mirror).` +
      (tierACount > 0 ? ` Run with apply: ["plan-status-drift"], confirmBackfix: true to repair Tier A findings only.` : "") +
      ` Tier B: BOTH copies still show the exact frozen placeholder -- this tier only ever gathers ` +
      `best-effort branch-merge evidence for a human to review by hand; it never marks anything COMPLETE ` +
      `on its own judgment, regardless of how confident the evidence looks, and apply never touches these.` +
      (tierBLines.length > 0 ? `\nTier B candidates:\n${tierBLines.join("\n")}` : "") +
      (orphanedCount > 0 ? `\n${orphanedCount} file(s) exist in ~/.claude/plans/ with no knowledge/plans/ counterpart -- informational only, no action taken.` : ""),
  }];
}

/**
 * Only Tier A findings are ever auto-repaired -- Tier B is never touched
 * here regardless of confidence (see computeTierAFinding's doc comment for
 * why this is structurally guaranteed, not just a loop that happens not to
 * visit Tier B files). Re-derives the write predicate fresh for every plan
 * file on every call; never consumes a cached finding list.
 */
function applyPlanStatusDrift(cwd: string): string {
  const projectRoot = findProjectRoot(cwd);
  if (!projectRoot) return "No project root found -- nothing to repair.";
  const plansDir = path.join(projectRoot, "knowledge", "plans");
  if (!fs.existsSync(plansDir)) return "No knowledge/plans/ directory found -- nothing to repair.";
  const mirrorDir = path.join(os.homedir(), ".claude", "plans");

  const planFiles = fs.readdirSync(plansDir).filter((f) => {
    if (!f.endsWith(".md")) return false;
    try {
      return fs.statSync(path.join(plansDir, f)).isFile();
    } catch {
      return false; // unreadable/vanished between readdir and stat -- skip, don't abort the whole apply
    }
  });

  let repairedCount = 0;
  for (const f of planFiles) {
    const canonicalPath = path.join(plansDir, f);
    const mirrorPath = path.join(mirrorDir, f);
    let finding: TierAFinding | null;
    try {
      finding = computeTierAFinding(canonicalPath, mirrorPath);
    } catch {
      continue; // unreadable file (permissions, vanished mid-scan, dangling symlink) -- skip, don't abort other categories' already-accumulated results
    }
    if (!finding) continue; // not (or no longer) a Tier A finding -- silently skipped, not written

    // Splice and write the SAME bytes the predicate above validated -- do
    // not re-read the file here. A second, unvalidated read would be a
    // TOCTOU window: an edit landing between computeTierAFinding()'s read
    // and a fresh read here would get canonical's STATUS spliced into
    // content the predicate never actually checked.
    try {
      backupOnce(mirrorPath, finding.mirrorContent);
      fs.writeFileSync(mirrorPath, spliceStatusLine(finding.mirrorContent, finding.mirrorStatusLine, finding.canonicalStatusLine), "utf-8");
      repairedCount++;
    } catch {
      continue; // write/backup failed (permissions, disk) -- skip, don't abort other files or other apply categories
    }
  }

  return `${repairedCount} plan mirror(s) synced to canonical STATUS.`;
}

/**
 * Check b — verify required config fields are present for the active graph.
 */
function checkConfig(kgPath: string, graphName: string): UpgradeItem[] {
  const config = readConfig();
  if (!config.graphs[graphName]) return [];
  const graph = config.graphs[graphName] as unknown as Record<string, unknown>;

  const requiredFields: Array<{ field: string; defaultValue: unknown }> = [
    { field: "platforms", defaultValue: [] },
    { field: "notification", defaultValue: "none" },
    { field: "type", defaultValue: "project-local" },
  ];

  const missing = requiredFields.filter(({ field }) => graph[field] === undefined);
  if (missing.length === 0) return [];

  return [
    {
      category: "config",
      description: `Config missing fields: ${missing.map((f) => f.field).join(", ")}`,
      details: missing
        .map((f) => `  ${f.field}: ${JSON.stringify(f.defaultValue)}`)
        .join("\n"),
    },
  ];
}

/**
 * Check c — compare core/default-templates files against deployed KG files.
 * Returns items for files that differ or are missing.
 */
function checkTemplates(kgPath: string): UpgradeItem[] {
  const pluginRoot = getPluginRoot();
  const templateRoot = path.join(pluginRoot, "core", "default-templates");
  if (!fs.existsSync(templateRoot)) return [];

  const results: UpgradeItem[] = [];

  // Subdirectory mappings: template subdir → kg subdir
  const mappings: Array<{ templateSub: string; kgSub: string; files: string[] }> = [
    // Index files — stay in concepts/
    {
      templateSub: "concepts",
      kgSub: "concepts",
      files: ["entry-template.md", "kg-category-index.md"],
    },
    // Content templates — go to templates/ (was missing entirely)
    {
      templateSub: "concepts/templates",
      kgSub: "templates",
      files: ["architecture.md", "concepts.md", "gotchas.md", "patterns.md", "workflows.md"],
    },
    // entry-template.md also deployed to templates/ as starter reference (ENH-022)
    {
      templateSub: "concepts",
      kgSub: "templates",
      files: ["entry-template.md"],
    },
    // READMEs stay in live dirs
    {
      templateSub: "lessons-learned",
      kgSub: "lessons-learned",
      files: ["README.md"],
    },
    {
      templateSub: "decisions",
      kgSub: "decisions",
      files: ["README.md"],
    },
    // Starters go to templates/ (not live dirs)
    {
      templateSub: "lessons-learned",
      kgSub: "templates",
      files: ["lesson-template.md"],
    },
    {
      templateSub: "decisions",
      kgSub: "templates",
      files: ["ADR-template.md"],
    },
    {
      templateSub: "sessions",
      kgSub: "templates",
      files: ["session-template.md"],
    },
  ];

  for (const { templateSub, kgSub, files } of mappings) {
    for (const file of files) {
      const srcPath = path.join(templateRoot, templateSub, file);
      const destPath = path.join(kgPath, kgSub, file);
      if (!fs.existsSync(srcPath)) continue;

      if (!fs.existsSync(destPath)) {
        results.push({
          category: "templates",
          description: `Missing template file: ${kgSub}/${file}`,
          details: `Source exists at ${srcPath}; deploy with apply: ["templates"]`,
        });
        continue;
      }

      const srcContent = fs.readFileSync(srcPath, "utf-8");
      const destContent = fs.readFileSync(destPath, "utf-8");
      if (srcContent !== destContent) {
        // Provide a brief before/after snippet (first differing line)
        const srcLines = srcContent.split("\n");
        const destLines = destContent.split("\n");
        let diffLine = -1;
        for (let i = 0; i < Math.max(srcLines.length, destLines.length); i++) {
          if (srcLines[i] !== destLines[i]) { diffLine = i; break; }
        }
        const snippet =
          diffLine >= 0
            ? `First diff at line ${diffLine + 1}: template="${(srcLines[diffLine] ?? "").substring(0, 60)}" vs deployed="${(destLines[diffLine] ?? "").substring(0, 60)}"`
            : "Files differ (whitespace/encoding)";
        results.push({
          category: "templates",
          description: `Outdated template: ${kgSub}/${file}`,
          details: snippet,
        });
      }
    }
  }

  return results;
}

/**
 * Check d — platform-split contamination check.
 * Returns a WarningItem if rules.md contains platform-specific directives
 * and kmgraph_schema < 2.
 */
function checkPlatformSplit(kgPath: string): WarningItem | null {
  const rulesPath = path.join(kgPath, "knowledge", "rules.md");
  if (!fs.existsSync(rulesPath)) return null;

  const fm = parseFrontmatter(rulesPath);
  const schemaVersion = parseInt(fm["kmgraph_schema"] ?? "0", 10);
  if (schemaVersion >= 2) return null; // Already migrated — skip

  const content = fs.readFileSync(rulesPath, "utf-8");
  const lines = content.split("\n");

  const CONTAMINATION_PATTERN =
    /(use|prefer|avoid|never use|always use|do not use|switch to|stop using).{0,80}(\bGlob\b|\bGrep\b|context-mode|\bsubagent\b|\.jsonl)|(\bGlob\b|\bGrep\b|context-mode|\bsubagent\b|\.jsonl).{0,80}(use|prefer|avoid|instead|only|never)/i;

  const flagged: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (CONTAMINATION_PATTERN.test(lines[i])) {
      flagged.push(`line ${i + 1}: ${lines[i].substring(0, 120)}`);
    }
  }

  if (flagged.length === 0) return null;

  return {
    category: "platform-split",
    description:
      "rules.md contains platform-specific tool directives that should be migrated to CLAUDE.md",
    flaggedLines: flagged,
  };
}

// ── Apply helpers ────────────────────────────────────────────────────────────

function applyDirectories(kgPath: string): string {
  const required = [
    "templates",        // was "knowledge" — project/knowledge/knowledge/ is nonsensical
    "lessons-learned",
    "decisions",
    "sessions",
    "chat-history",
    "tmp",
  ];
  const created: string[] = [];
  for (const d of required) {
    const full = path.join(kgPath, d);
    if (!fs.existsSync(full)) {
      fs.mkdirSync(full, { recursive: true });
      created.push(d);
    }
  }
  return created.length > 0
    ? `Created directories: ${created.join(", ")}`
    : "All directories already exist";
}

function applyConfig(graphName: string): string {
  const config = readConfig();
  if (!config.graphs[graphName]) {
    return "No graph to update config for";
  }
  const graph = config.graphs[graphName] as unknown as Record<string, unknown>;
  const defaults: Record<string, unknown> = {
    platforms: [],
    notification: "none",
    type: "project-local",
  };
  const added: string[] = [];
  for (const [field, defaultValue] of Object.entries(defaults)) {
    if (graph[field] === undefined) {
      graph[field] = defaultValue;
      added.push(field);
    }
  }
  if (added.length > 0) {
    writeConfig(config);
  }
  return added.length > 0
    ? `Added missing config fields: ${added.join(", ")}`
    : "Config already up to date";
}

function applyTemplates(kgPath: string): string {
  const pluginRoot = getPluginRoot();
  const templateRoot = path.join(pluginRoot, "core", "default-templates");
  if (!fs.existsSync(templateRoot)) return "Template root not found; skipped";

  const mappings: Array<{ templateSub: string; kgSub: string; files: string[] }> = [
    // Index files — stay in concepts/
    {
      templateSub: "concepts",
      kgSub: "concepts",
      files: ["entry-template.md", "kg-category-index.md"],
    },
    // Content templates — go to templates/ (was missing entirely)
    {
      templateSub: "concepts/templates",
      kgSub: "templates",
      files: ["architecture.md", "concepts.md", "gotchas.md", "patterns.md", "workflows.md"],
    },
    // entry-template.md also deployed to templates/ as starter reference (ENH-022)
    {
      templateSub: "concepts",
      kgSub: "templates",
      files: ["entry-template.md"],
    },
    // READMEs stay in live dirs
    {
      templateSub: "lessons-learned",
      kgSub: "lessons-learned",
      files: ["README.md"],
    },
    {
      templateSub: "decisions",
      kgSub: "decisions",
      files: ["README.md"],
    },
    // Starters go to templates/ (not live dirs)
    {
      templateSub: "lessons-learned",
      kgSub: "templates",
      files: ["lesson-template.md"],
    },
    {
      templateSub: "decisions",
      kgSub: "templates",
      files: ["ADR-template.md"],
    },
    {
      templateSub: "sessions",
      kgSub: "templates",
      files: ["session-template.md"],
    },
  ];

  const copied: string[] = [];
  const skipped: string[] = [];
  for (const { templateSub, kgSub, files } of mappings) {
    for (const file of files) {
      const src = path.join(templateRoot, templateSub, file);
      const dest = path.join(kgPath, kgSub, file);
      if (fs.existsSync(src)) {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (fs.existsSync(dest)) {
          const normalize = (s: string) => s.replace(/\r\n/g, "\n");
          const srcContent = normalize(fs.readFileSync(src, "utf-8"));
          const destContent = normalize(fs.readFileSync(dest, "utf-8"));
          if (srcContent !== destContent) {
            skipped.push(`${kgSub}/${file} (user content detected — manual review required)`);
            continue;
          }
          // Identical: already up to date, skip silently
          continue;
        }
        fs.copyFileSync(src, dest);
        copied.push(`${kgSub}/${file}`);
      }
    }
  }
  const parts: string[] = [];
  if (copied.length > 0) parts.push(`Deployed: ${copied.join(", ")}`);
  if (skipped.length > 0) parts.push(`Skipped (user content): ${skipped.join(", ")}`);
  return parts.length > 0 ? parts.join(" | ") : "No templates to deploy";
}

function checkStarterRelocation(kgPath: string): UpgradeItem[] {
  const starters = [
    { dir: "decisions", file: "ADR-template.md" },
    { dir: "lessons-learned", file: "lesson-template.md" },
    { dir: "sessions", file: "session-template.md" },
  ];
  const found = starters.filter(({ dir, file }) =>
    fs.existsSync(path.join(kgPath, dir, file))
  );
  if (found.length === 0) return [];
  return [{
    category: "starter-relocation",
    description: `${found.length} starter file(s) in live dirs should move to templates/`,
    details: found.map(({ dir, file }) => `  ${dir}/${file} → templates/${file}`).join("\n"),
  }];
}

function applyStarterRelocation(kgPath: string): string {
  const starters = [
    { dir: "decisions", file: "ADR-template.md" },
    { dir: "lessons-learned", file: "lesson-template.md" },
    { dir: "sessions", file: "session-template.md" },
  ];
  fs.mkdirSync(path.join(kgPath, "templates"), { recursive: true });
  const moved: string[] = [];
  const skipped: string[] = [];
  for (const { dir, file } of starters) {
    const src = path.join(kgPath, dir, file);
    const dest = path.join(kgPath, "templates", file);
    if (!fs.existsSync(src)) continue;
    // ADR-040: never silently overwrite user-modified files
    if (fs.existsSync(dest)) {
      const srcContent = fs.readFileSync(src, "utf-8");
      const destContent = fs.readFileSync(dest, "utf-8");
      if (srcContent !== destContent) {
        skipped.push(`${dir}/${file} (already exists in templates/ with different content — manual review required)`);
        continue;
      }
      // Identical content: remove live-dir copy, dest already correct
      fs.unlinkSync(src);
      moved.push(`${dir}/${file} (duplicate removed)`);
      continue;
    }
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
    moved.push(`${dir}/${file} → templates/${file}`);
  }
  const parts: string[] = [];
  if (moved.length > 0) parts.push(`Relocated: ${moved.join(", ")}`);
  if (skipped.length > 0) parts.push(`Skipped: ${skipped.join(", ")}`);
  return parts.join(". ") || "No starters to relocate";
}

/**
 * issue-55 — old-format FTS5 index detection.
 *
 * Before v0.7.4 a project-local search index lived at
 * `~/.kmgraph/index/projects/<kgName>.db` — keyed by the graph's *name* alone,
 * so two unrelated repos that both named their graph "knowledge" silently
 * shared one index file and served each other's search results. The index
 * filename now also carries a digest of the graph's real path.
 *
 * That relocation is user-visible architecture, so it ships as an opt-in
 * upgrade category rather than happening silently: this fires only when an
 * old-format file exists AND no new-format file has been built yet, so it
 * stops firing as soon as the rebuild below has run.
 */
function checkStaleFts5IndexFormat(
  kgPath: string,
  kgName: string,
  kgType: string | undefined
): UpgradeItem[] {
  const type = kgType ?? "project-local";
  // The personal graph has always used a fixed singleton path (personal.db) —
  // it was never name-keyed and has nothing to migrate.
  if (type === "personal") return [];

  const oldPath = path.join(getIndexDir(), "projects", `${kgName}.db`);
  if (!fs.existsSync(oldPath)) return [];

  const newPath = computeDbPath(kgName, type, kgPath);
  // Already migrated (or the graph's name happens to sanitize to the same
  // literal, which computeDbPath's hash suffix makes impossible in practice).
  if (newPath === oldPath || fs.existsSync(newPath)) return [];

  return [{
    category: "stale-fts5-index-format",
    description: `Search index for "${kgName}" is in the pre-v0.7.4 name-only format (collision risk)`,
    details:
      `Found an older search index for this knowledge graph:\n  ${oldPath}\n\n` +
      `That file is named after the graph alone, so any other project whose graph is also ` +
      `called "${kgName}" would share it — and searches could quietly return the other ` +
      `project's notes, or return nothing at all. Newer indexes include a fingerprint of ` +
      `where the graph actually lives, so that can't happen.\n\n` +
      `Applying this rebuilds this graph's index at the new location:\n  ${newPath}\n\n` +
      `This is safe and non-destructive: it only re-reads your own markdown files and writes ` +
      `a fresh index. Nothing in your knowledge graph is modified, and the old index file is ` +
      `left exactly where it is — once the new one is in place the old one is inert, and you ` +
      `can delete it yourself whenever you like.`,
  }];
}

/**
 * issue-55 — rebuild this graph's index under the collision-safe filename.
 * Deliberately leaves the old file in place (ADR-063: never destroy state the
 * user didn't explicitly agree to lose); it becomes an inert orphan.
 */
function applyStaleFts5IndexFormat(
  kgPath: string,
  kgName: string,
  kgType: string | undefined
): string {
  const type = kgType ?? "project-local";
  if (type === "personal") {
    return "Personal knowledge graph uses a fixed index path; nothing to migrate";
  }

  const oldPath = path.join(getIndexDir(), "projects", `${kgName}.db`);
  const newPath = computeDbPath(kgName, type, kgPath);
  if (newPath === oldPath) return "Index already uses the current format; skipped";
  if (!fs.existsSync(oldPath) && fs.existsSync(newPath)) {
    return `Index already rebuilt at ${newPath}; skipped`;
  }

  try {
    const result = rebuildIndex(kgPath, kgName, type);
    const orphanNote = fs.existsSync(oldPath)
      ? ` Old index left in place at ${oldPath} — inert now, safe to delete whenever you like.`
      : "";
    return (
      `Rebuilt search index at ${result.db_path} ` +
      `(${result.indexed} indexed, ${result.skipped} unchanged).${orphanNote}`
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return `Error rebuilding search index: ${message}`;
  }
}

/**
 * issue-56 — stray pre-migration handoff-package directories.
 *
 * Before issue-31's fix, `/kmgraph:kmg-handoff` wrote every package to
 * `<repoRoot>/handoff-packages/<date>/` (gitignored, so `git status` never
 * surfaced it). The default now writes to `knowledge/handoffs/<date>/`
 * instead — but that fix only changed where *new* packages land; anything
 * already on disk from before the fix is a silent, undiscoverable orphan.
 * Same class of user-visible location move as stale-fts5-index-format
 * above, same treatment: an opt-in, non-destructive migration.
 *
 * repoRoot is derived as dirname(kgPath) rather than hardcoding "knowledge"
 * as the KG folder name — this only assumes handoff-packages/ is a sibling
 * of wherever the KG actually lives, which is looser (and more portable)
 * than the literal "knowledge/handoffs" path kmg-handoff.md itself hardcodes.
 */
function checkStaleHandoffPackagesLocation(
  kgPath: string,
  kgType: string | undefined
): UpgradeItem[] {
  // Same guard as stray-knowledge-dir: this is a project-repo convention
  // (handoff packages live next to the repo's own knowledge/ folder), not
  // something the personal graph has ever done.
  if ((kgType ?? "project-local") !== "project-local") return [];

  const repoRoot = path.dirname(kgPath);
  const strayDir = path.join(repoRoot, "handoff-packages");
  if (!fs.existsSync(strayDir)) return [];

  let dateDirs: string[];
  try {
    dateDirs = fs
      .readdirSync(strayDir)
      .filter((entry) => fs.statSync(path.join(strayDir, entry)).isDirectory());
  } catch {
    return [];
  }
  if (dateDirs.length === 0) return [];

  const destBase = path.join(kgPath, "handoffs");
  return [{
    category: "stale-handoff-packages-location",
    description: `${dateDirs.length} handoff package(s) found at the pre-fix ./handoff-packages/ location`,
    details:
      `Found ${dateDirs.length} dated handoff package folder(s) at:\n  ${strayDir}\n\n` +
      `These predate a fix (issue-31) that moved \`/kmgraph:kmg-handoff\`'s default output ` +
      `from that location to \`knowledge/handoffs/\`. Because \`handoff-packages/\` is ` +
      `gitignored, these never showed up in \`git status\` and were easy to forget about.\n\n` +
      `Dates found: ${dateDirs.sort().join(", ")}\n\n` +
      `Applying this moves each package's files into the equivalent dated folder under:\n  ${destBase}\n\n` +
      `This is non-destructive: a file identical to one already at the destination is ` +
      `deduplicated (the stray copy is removed); a file that differs from an existing ` +
      `destination file is left exactly where it is and reported so you can look at it ` +
      `yourself — nothing is ever overwritten. The old \`handoff-packages/<date>/\` folder ` +
      `(and \`handoff-packages/\` itself) is only removed once it's empty.`,
  }];
}

/**
 * issue-56 — move each stray dated handoff-package folder into
 * knowledge/handoffs/<date>/, file by file. Mirrors applyStrayKnowledgeDir's
 * ADR-063 dedup-or-report-conflict pattern: identical content is deduplicated
 * (stray copy removed), differing content is left untouched and reported,
 * nothing is ever silently overwritten.
 */
function applyStaleHandoffPackagesLocation(kgPath: string): string {
  const repoRoot = path.dirname(kgPath);
  const strayDir = path.join(repoRoot, "handoff-packages");
  if (!fs.existsSync(strayDir)) return "No stray handoff-packages/ directory found; skipped";

  const destBase = path.join(kgPath, "handoffs");
  const moved: string[] = [];
  const skipped: string[] = [];

  let dateDirs: string[];
  try {
    dateDirs = fs
      .readdirSync(strayDir)
      .filter((entry) => fs.statSync(path.join(strayDir, entry)).isDirectory());
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return `Error reading ${strayDir}: ${message}`;
  }

  for (const dateDir of dateDirs) {
    moveHandoffPackageDir(
      path.join(strayDir, dateDir),
      path.join(destBase, dateDir),
      dateDir,
      moved,
      skipped
    );
  }

  let remaining = 0;
  try {
    remaining = fs.readdirSync(strayDir).length;
    if (remaining === 0) fs.rmdirSync(strayDir);
  } catch {
    /* best-effort — leave it if it can't be removed */
  }

  const parts: string[] = [];
  if (moved.length > 0) parts.push(`Moved to knowledge/handoffs/: ${moved.join(", ")}`);
  if (skipped.length > 0) parts.push(`Skipped (needs manual review): ${skipped.join(", ")}`);
  if (remaining > 0) parts.push(`handoff-packages/ not removed — ${remaining} item(s) remain`);
  return parts.join(". ") || "Nothing to move";
}

function moveHandoffPackageDir(
  srcDir: string,
  destDir: string,
  label: string,
  moved: string[],
  skipped: string[]
): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(destDir, { recursive: true });

  for (const entry of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, entry);
    const dest = path.join(destDir, entry);

    if (fs.statSync(src).isDirectory()) {
      moveHandoffPackageDir(src, dest, `${label}/${entry}`, moved, skipped);
      try {
        if (fs.readdirSync(src).length === 0) fs.rmdirSync(src);
      } catch {
        /* best-effort */
      }
      continue;
    }

    if (fs.existsSync(dest)) {
      if (fs.readFileSync(src).equals(fs.readFileSync(dest))) {
        fs.unlinkSync(src);
        moved.push(`${label}/${entry} (duplicate removed)`);
      } else {
        skipped.push(
          `${label}/${entry} (differs from existing knowledge/handoffs/${label}/${entry} — neither touched)`
        );
      }
      continue;
    }

    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
    moved.push(`${label}/${entry}`);
  }

  try {
    if (fs.readdirSync(srcDir).length === 0) fs.rmdirSync(srcDir);
  } catch {
    /* best-effort */
  }
}

/**
 * ENH-064 — a graph registered before this feature shipped never got the
 * attribution README that scaffold-time init now writes (Task 4, both the
 * MCP-native path in config.ts's scaffoldGraphDirectory() and the wizard
 * path). Same class of "existing installs missed a file newer installs get
 * automatically" gap as stale-fts5-index-format/stale-handoff-packages-
 * location above, same treatment: opt-in, non-destructive, no confirmBackfix
 * (adding a file that didn't exist is purely additive).
 */
function checkMissingRootReadme(kgPath: string): UpgradeItem[] {
  const readmePath = path.join(kgPath, "README.md");
  if (fs.existsSync(readmePath)) return [];

  return [{
    category: "missing-root-readme",
    description: "Knowledge graph root is missing README.md",
    details:
      `This knowledge graph was registered before KMGraph started writing an attribution ` +
      `README.md at the graph root, so this one never got one.\n\n` +
      `Applying this copies the standard attribution README to:\n  ${readmePath}\n\n` +
      `This is safe and non-destructive: it only writes a new file when one doesn't already ` +
      `exist there — an existing README.md (including one you've edited yourself) is never ` +
      `touched.`,
  }];
}

/**
 * ENH-064 — copy core/default-templates/README-root.md to $KG_PATH/README.md.
 * The check above only fires when the file is absent, but the copy itself is
 * guarded too (defense in depth, matching this file's existing conventions
 * for the other backfill categories) so a second/racing apply can never
 * clobber a README the user has since created or edited.
 */
function applyMissingRootReadme(kgPath: string): string {
  const readmePath = path.join(kgPath, "README.md");
  if (fs.existsSync(readmePath)) {
    return "README.md already exists; skipped";
  }

  const pluginRoot = getPluginRoot();
  const srcPath = path.join(pluginRoot, "core", "default-templates", "README-root.md");
  if (!fs.existsSync(srcPath)) {
    return `Template not found at ${srcPath}; skipped`;
  }

  fs.copyFileSync(srcPath, readmePath);
  return `Copied attribution README to ${readmePath}`;
}

const CHAT_BACKUP_DIR = "backups";
const CHAT_STATE_FILE = ".kmg-extract-state.json";

function hasClaudeChatFiles(dir: string): boolean {
  if (!fs.existsSync(dir)) return false;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== CHAT_BACKUP_DIR && !entry.name.startsWith(".") && hasClaudeChatFiles(full)) return true;
    } else if (entry.isFile() && /^\d{4}-\d{2}-\d{2}-claude(-part-\d+)?\.md$/.test(entry.name)) {
      return true;
    }
  }
  return false;
}

function readChatState(chat: string): Record<string, unknown> {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(chat, CHAT_STATE_FILE), "utf-8"));
    return s && typeof s === "object" && !Array.isArray(s) ? s : {};
  } catch {
    return {};
  }
}

function chatRefilterHandled(chat: string): boolean {
  const v = readChatState(chat).refilter_0712_done;
  return v === true || v === "skipped" || v === "backed-up";
}

function checkChatHistoryRefilter(kgPath: string): UpgradeItem[] {
  const chat = path.join(kgPath, "chat-history");
  if (!hasClaudeChatFiles(chat) || chatRefilterHandled(chat)) return [];
  return [{
    category: "chat-history-refilter",
    description: "Claude chat history was extracted by a version that skipped plain-text prompts",
    details: "Apply copies chat-history into chat-history/backups/ and marks this upgrade done. The repair itself runs the next time you use /kmgraph:kmg-extract-chat, which shows a notice first.",
  }];
}

function localStamp(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function countFiles(dir: string, skipBackups: boolean): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipBackups && e.isDirectory() && e.name === CHAT_BACKUP_DIR) continue;
    n += e.isDirectory() ? countFiles(path.join(dir, e.name), false) : 1;
  }
  return n;
}

function applyChatHistoryRefilter(kgPath: string, graphName: string): string {
  const chat = path.join(kgPath, "chat-history");
  if (!fs.existsSync(chat)) return "chat-history not found; nothing to back up.";
  if (!hasClaudeChatFiles(chat)) return "No Claude chat history found; nothing to back up.";
  // Never reset a finished repair or a skip back to "pending" (a stale inspect result can still call apply).
  if (chatRefilterHandled(chat)) return "Already handled (backed up, repaired or skipped); nothing to do.";
  const backupsRoot = path.join(chat, CHAT_BACKUP_DIR);
  const dest = path.join(backupsRoot, `${graphName}-${localStamp()}`);
  fs.mkdirSync(dest, { recursive: true });
  // cpSync refuses to copy a folder into its own subfolder (verified), so copy entry by entry.
  for (const e of fs.readdirSync(chat)) {
    if (e === CHAT_BACKUP_DIR) continue;
    fs.cpSync(path.join(chat, e), path.join(dest, e), { recursive: true });
  }
  if (countFiles(chat, true) !== countFiles(dest, false)) {
    throw new Error(`backup verification failed; nothing was marked done. Backup: ${dest}`);
  }
  // Prune only this graph's own backups (exact name pattern), oldest first by name; never the one just made.
  const own = new RegExp(`^${graphName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d{4}-\\d{2}-\\d{2}-\\d{6}(-\\d+)?$`);
  const mine = fs.readdirSync(backupsRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && own.test(e.name))
    .map((e) => path.join(backupsRoot, e.name))
    .sort();
  for (const old of mine.slice(0, Math.max(0, mine.length - 5))) {
    if (old !== dest) fs.rmSync(old, { recursive: true, force: true });
  }
  const state = readChatState(chat);
  state.refilter_0712_done = "backed-up";
  fs.writeFileSync(path.join(chat, CHAT_STATE_FILE), JSON.stringify(state));
  return `Backed up chat-history to ${dest} and marked this upgrade done. The repair runs the next time you use /kmgraph:kmg-extract-chat.`;
}

function checkStrayKnowledgeDir(kgPath: string, kgType: string | undefined): UpgradeItem[] {
  if (kgType !== "project-local") return [];
  const strayDir = path.join(kgPath, "knowledge");
  if (!fs.existsSync(strayDir)) return [];
  return [{
    category: "stray-knowledge-dir",
    description: "knowledge/ subdirectory exists inside kgPath (nonsensical nesting from pre-v0.5.0 init)",
    details:
      `Found an old leftover folder: ${strayDir}\n\n` +
      `This is a small mix-up from how this knowledge graph was originally set up — a few starter files ` +
      `(patterns, gotchas, etc.) ended up nested one folder too deep instead of living in concepts/ where ` +
      `they belong.\n\n` +
      `Fixing this is safe: any file that's identical in both places just gets tidied up automatically. ` +
      `If a file is genuinely different in both places, nothing gets touched — you'll see exactly which ` +
      `files differ so you can look at them yourself and decide what to keep. Nothing is ever deleted or ` +
      `overwritten without you saying so.`,
  }];
}

/**
 * Check e — flag a kg-config.json still at the legacy ~/.claude/ location
 * when the platform-neutral ~/.kmgraph/ location hasn't been migrated to yet.
 * Skipped entirely when KG_CONFIG_PATH env var is set (explicit override in play).
 *
 * Final review finding I-1 (2026-08-02): as of ADR-067 Task 2.2, `readConfig()`
 * write-forwards the legacy file's content to `newPath` on its very first call
 * in any process. By the time `handleUpgrade()` reaches this function it has
 * already called `readConfig()` once, so `fs.existsSync(newPath)` below is true
 * on essentially every real invocation -- this category is effectively dead by
 * construction. Task 8.1 must NOT key its legacy detection off "new path
 * missing"; it must key off "does the legacy file still exist on disk"
 * (`fs.existsSync(oldPath)` alone), since that's the only thing Task 2.2 leaves
 * unresolved -- the content copy, not the leftover file.
 */
function checkConfigLocation(): UpgradeItem[] {
  if (process.env.KG_CONFIG_PATH) return [];
  const homeDir = process.env.HOME || os.homedir();
  const oldPath = path.join(homeDir, ".claude", "kg-config.json");
  const newPath = path.join(homeDir, ".kmgraph", "kg-config.json");
  if (!fs.existsSync(oldPath) || fs.existsSync(newPath)) return [];
  return [
    {
      category: "config-location",
      description: `kg-config.json still at legacy path: ${oldPath}`,
      details: `Run with apply: ["config-location"] to copy it to the platform-neutral location: ${newPath}. Old file is left in place.`,
    },
  ];
}

/**
 * Check f — ADR-067 Task 8.1: detect a registry still shaped with the
 * pre-ADR-067 schema (top-level `active` key, and/or graph entries missing
 * status/statusChangedAt/graphId), and/or a leftover legacy
 * ~/.claude/kg-config.json file still physically present on disk.
 *
 * Task 2.2 already write-forwards the legacy file's *content* into the
 * primary path on first read, so this is not a "which file is authoritative"
 * question -- it's "the shape of what's already been read" plus "the
 * physical leftover file's continued existence" (findings doc #5, final
 * review finding I-1).
 *
 * Final review finding 2 (Phase 8 final review): matches
 * checkConfigLocation()/applyConfigLocation() -- when KG_CONFIG_PATH is set,
 * readConfig() (utils.ts) deliberately does NOT write-forward legacy content
 * into the overridden path, so the legacy file at ~/.claude/kg-config.json
 * has nothing to do with that active config. Detecting/backing up/deleting
 * it here would be acting on a file that was never actually migrated into
 * the config in play. Skip legacy-file handling entirely in that case; the
 * schema-shape check for the (overridden-path) config itself still runs.
 */
function checkStatusSchema(): UpgradeItem[] {
  const config = readConfig();
  const rawConfig = config as unknown as Record<string, unknown>;
  const hasTopLevelActive = rawConfig.active !== undefined;

  const graphsNeedingMigration = Object.entries(config.graphs)
    .filter(([, g]) => {
      const graph = g as unknown as Record<string, unknown>;
      return graph.status === undefined || graph.statusChangedAt === undefined || graph.graphId === undefined;
    })
    .map(([name]) => name);

  const homeDir = process.env.HOME || os.homedir();
  const legacyPath = path.join(homeDir, ".claude", "kg-config.json");
  const legacyFileExists = !process.env.KG_CONFIG_PATH && fs.existsSync(legacyPath);

  if (!hasTopLevelActive && graphsNeedingMigration.length === 0 && !legacyFileExists) return [];

  const reasons: string[] = [];
  if (hasTopLevelActive) reasons.push("top-level 'active' key still present");
  if (graphsNeedingMigration.length > 0) {
    reasons.push(`${graphsNeedingMigration.length} graph(s) missing status/statusChangedAt/graphId: ${graphsNeedingMigration.join(", ")}`);
  }
  if (legacyFileExists) reasons.push(`legacy config file still exists at ${legacyPath}`);

  return [
    {
      category: "status-schema",
      description: `ADR-067 schema migration needed: ${reasons.join("; ")}`,
      details:
        `Run with apply: ["status-schema"] and confirmMigration: true (interactive callers will instead ` +
        `be asked to confirm) to migrate every graph to the status/graphId schema and remove the legacy ` +
        `config file. A backup of both files is written to ${path.join(path.dirname(CONFIG_PATH), "backups")} ` +
        `before any change, regardless of whether migration is ultimately confirmed.`,
    },
  ];
}

/**
 * ADR-063 pattern (see performRegistryMerge/backupConfigFromDisk in
 * tools/config.ts): backs up the real on-disk bytes of both the primary
 * config and the legacy config (if present) before any destructive step.
 * Unconditional -- runs before the consent gate below, not after.
 */
function backupStatusSchemaFiles(): { configBackupPath: string; legacyBackupPath?: string } {
  const backupDir = path.join(path.dirname(CONFIG_PATH), "backups");
  fs.mkdirSync(backupDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, "-");

  const configBackupPath = path.join(backupDir, `kg-config-${ts}.json`);
  const onDiskBytes = fs.existsSync(CONFIG_PATH)
    ? fs.readFileSync(CONFIG_PATH)
    : Buffer.from("{}", "utf-8"); // no prior config on disk yet — back up an empty placeholder rather than throw
  fs.writeFileSync(configBackupPath, onDiskBytes);

  const homeDir = process.env.HOME || os.homedir();
  const legacyPath = path.join(homeDir, ".claude", "kg-config.json");
  let legacyBackupPath: string | undefined;
  if (fs.existsSync(legacyPath)) {
    legacyBackupPath = path.join(backupDir, `kg-config-legacy-${ts}.json`);
    fs.writeFileSync(legacyBackupPath, fs.readFileSync(legacyPath));
  }

  return { configBackupPath, legacyBackupPath };
}

/**
 * Consent gate for the status-schema migration (spec §12): automated callers
 * must pass confirmMigration:true explicitly; interactive callers are asked
 * via gate(), matching every other gate() call site in this codebase. An
 * explicit confirmMigration is honored directly in either mode (mirrors
 * config.ts's confirmBroadRegistration/confirmMerge "real answer bypasses
 * the ask" pattern) so a caller that already has the user's answer never
 * hits the no-transport stubAsk() timeout.
 */
async function confirmStatusSchemaMigration(opts: {
  mode: InteractionMode;
  confirmMigration?: boolean;
  timeoutMs?: number;
}): Promise<{ confirmed: true } | InputRequiredError> {
  if (opts.confirmMigration === true) return { confirmed: true };
  if (opts.mode === "automated") {
    return requireInput("status_schema_migration", "confirmMigration");
  }
  const gated = await gate({
    mode: opts.mode,
    reason: "status_schema_migration",
    param: "confirmMigration",
    accepts: ["yes", "no"],
    timeoutMs: opts.timeoutMs,
    ask: stubAsk, // no real ask() transport yet, same pattern as every other gate() stub in this plan
  });
  if ("error" in gated) return gated;
  if (!("answer" in gated) || gated.answer !== "yes") {
    return requireInput("status_schema_migration", "confirmMigration", ["yes", "no"]);
  }
  return { confirmed: true };
}

/**
 * Shared consent gate for kg_upgrade's "backfix" categories (c5 / v0.7.2):
 * repairs applied to files already corrupted by a prior bug, as opposed to
 * routine structural upgrades. Generalizes confirmStatusSchemaMigration()
 * above by reason/param instead of hardcoding one category. An explicit
 * `confirmed: true` is honored in either mode (same "real answer bypasses
 * the ask" pattern); automated mode with no explicit answer returns
 * requireInput(...); interactive mode calls gate() via the same no-real-
 * transport stubAsk() every other gate() site in this file already uses.
 *
 * Decision: one shared boolean per call, not per-category granularity --
 * every consumer of this function (capture-corruption, platform-split,
 * diff-blank-reconstruction, plan-status-drift) is a batch repair with no
 * per-item ask needed. Note platform-split is gated through this same
 * function but with its OWN param (confirm_platform_split, see below) --
 * the other three (capture-corruption, diff-blank-reconstruction,
 * plan-status-drift) share the literal `confirmBackfix` param, so a single
 * `confirmBackfix: true` authorizes all three of those at once if more than
 * one is present in the same `apply` call.
 * `confirmed` here and `confirm_platform_split` (platform-split's own
 * pre-existing param, preserved for backward compatibility) are two
 * independent knobs, not aliases -- passing one does not bypass the other.
 */
async function confirmBackfixCategory(opts: {
  reasonCode: string; // stable machine token -- gate()/requireInput() suffix it directly (e.g. "${reasonCode}_timeout"), so this must be a token, not prose
  detail?: unknown; // human-readable prose + counts go here, not in reasonCode
  param: string; // the bypass param name this category answers to, e.g. "confirmBackfix"
  mode: InteractionMode;
  confirmed?: boolean; // explicit bypass value for whatever `param` names; strict === true check below treats false/undefined identically as "not yet answered", never as "declined" -- load-bearing for confirm_platform_split's zod .default(false)
  timeoutMs?: number; // callers MUST pass STUB_ASK_TIMEOUT_MS
  skipAsk?: boolean; // Step 6.5: once an earlier gated category in the same apply loop already came back unconfirmed, later ones short-circuit straight to requireInput() instead of stacking another stubAsk() timeout in interactive mode. No-op in automated mode, which already returns immediately.
}): Promise<{ confirmed: true } | InputRequiredError> {
  if (opts.confirmed === true) return { confirmed: true };
  if (opts.skipAsk || opts.mode === "automated") {
    return requireInput(opts.reasonCode, opts.param, ["yes", "no"], opts.detail);
  }
  try {
    const gated = await gate({
      mode: opts.mode,
      reason: opts.reasonCode,
      param: opts.param,
      accepts: ["yes", "no"],
      timeoutMs: opts.timeoutMs,
      detail: opts.detail,
      ask: stubAsk,
    });
    if ("error" in gated) return gated;
    if (!("answer" in gated) || gated.answer !== "yes") {
      return requireInput(opts.reasonCode, opts.param, ["yes", "no"], opts.detail);
    }
    return { confirmed: true };
  } catch {
    // interaction.ts:117-122: an ask() rejection propagates out of gate()
    // unmapped. Moot today (stubAsk never rejects) but this helper is meant
    // to outlive the stub and serve multiple categories -- catch here once
    // rather than leaving every future caller to rediscover the gap.
    return requireInput(`${opts.reasonCode}_ask_failed`, opts.param, ["yes", "no"], opts.detail);
  }
}

/**
 * Applies the schema migration: every graph missing status/statusChangedAt/
 * graphId gets them (status:"active" -- spec §3 has no single "the active
 * graph" concept anymore, so every non-deleted legacy graph activates
 * rather than only whatever the old `.active` pointer named); mints a fresh
 * graphId + marker for any graph lacking one (reusing an existing on-disk
 * marker instead of minting a second id, if one is somehow already there);
 * removes the top-level `active` key; and deletes the legacy config file
 * outright (spec §14 -- retire the legacy path, don't leave an unreconciled
 * duplicate). Caller must have already gated consent and written the backup.
 *
 * Interfaces item (4) draws a line between non-orphaned and orphaned/
 * unreachable graphs: only a graph whose path is actually reachable
 * (Task 1.4's checkGraphPathHealth returns "ok") gets auto-activated. A
 * graph with an unhealthy path is deliberately left without a status --
 * NOT silently activated, NOT auto-decided to some other status either --
 * and is reported back in the migration summary so the user can resolve it
 * (move/restore the path, or remove the stale registry entry) and re-run
 * the migration. Its still-missing status also means checkStatusSchema()
 * continues to flag it as unmigrated until that happens.
 */
function performStatusSchemaMigration(): string {
  const config = readConfig();

  const migratedGraphs: string[] = [];
  const needsAttention: Array<{ name: string; health: PathHealth }> = [];
  for (const [name, g] of Object.entries(config.graphs)) {
    const graph = g as unknown as Record<string, unknown>;
    let touched = false;

    if (graph.status === undefined) {
      const health = checkGraphPathHealth(g as GraphConfig);
      if (health === "ok") {
        graph.status = "active";
        graph.statusChangedAt = new Date().toISOString();
        touched = true;
      } else {
        needsAttention.push({ name, health });
      }
    } else if (graph.statusChangedAt === undefined) {
      graph.statusChangedAt = new Date().toISOString();
      touched = true;
    }
    if (graph.graphId === undefined) {
      const kgPath = (graph.path as string).replace(/^~/, os.homedir());
      const pathExists = fs.existsSync(kgPath);
      const existingMarker = pathExists ? readGraphIdMarker(kgPath) : null;
      const graphId = existingMarker ?? mintGraphId();
      graph.graphId = graphId;
      if (pathExists) {
        try {
          writeGraphIdMarker(kgPath, graphId);
        } catch {
          // Marker already present with a different id than what we just read
          // (concurrent writer) -- the registry field is still updated above;
          // Task 1.4's path-health machinery surfaces the mismatch separately.
        }
      }
      touched = true;
    }

    if (touched) migratedGraphs.push(name);
  }

  const rawConfig = config as unknown as Record<string, unknown>;
  const hadTopLevelActive = rawConfig.active !== undefined;
  delete rawConfig.active;

  writeConfig(config);

  const homeDir = process.env.HOME || os.homedir();
  const legacyPath = path.join(homeDir, ".claude", "kg-config.json");
  let legacyRemoved = false;
  // Final review finding 2 (Phase 8 final review): matches checkStatusSchema()
  // above and applyConfigLocation()/checkConfigLocation() -- when
  // KG_CONFIG_PATH is set, readConfig() never forwarded the legacy file's
  // content into it, so this migration has nothing to do with that legacy
  // file. Leave it untouched rather than deleting a file whose content was
  // never actually migrated into the active (overridden) config.
  if (!process.env.KG_CONFIG_PATH && fs.existsSync(legacyPath)) {
    fs.unlinkSync(legacyPath);
    legacyRemoved = true;
  }

  const parts: string[] = [];
  parts.push(
    migratedGraphs.length > 0
      ? `Migrated schema for: ${migratedGraphs.join(", ")}`
      : "All graphs already on current schema"
  );
  if (hadTopLevelActive) parts.push("Removed top-level 'active' key");
  if (legacyRemoved) parts.push(`Removed legacy config file at ${legacyPath}`);
  if (needsAttention.length > 0) {
    parts.push(
      `Needs attention -- NOT auto-activated (path unhealthy, status left unset, resolve and re-run): ` +
        needsAttention.map((n) => `${n.name} (${n.health})`).join(", ")
    );
  }
  return parts.join(". ");
}

// Files that belong in concepts/ if found in the stray knowledge/ dir
const STRAY_KNOWLEDGE_TEMPLATE_FILES = [
  "architecture.md",
  "concepts.md",
  "gotchas.md",
  "patterns.md",
  "workflows.md",
];

function applyStrayKnowledgeDir(kgPath: string): string {
  const strayDir = path.join(kgPath, "knowledge");
  if (!fs.existsSync(strayDir)) return "No stray knowledge/ dir found; skipped";

  const pluginRoot = getPluginRoot();
  const sourceDir = path.join(pluginRoot, "core", "default-templates", "concepts", "templates");
  const destConcepts = path.join(kgPath, "concepts");
  fs.mkdirSync(destConcepts, { recursive: true });

  const moved: string[] = [];
  const skipped: string[] = [];
  const ignored: string[] = [];

  for (const entry of fs.readdirSync(strayDir)) {
    const src = path.join(strayDir, entry);
    if (!fs.statSync(src).isFile()) continue;

    if (!STRAY_KNOWLEDGE_TEMPLATE_FILES.includes(entry)) {
      // Not a known template file — do not touch (could be user content)
      ignored.push(entry);
      continue;
    }

    const srcContent = fs.readFileSync(src, "utf-8");

    // ADR-063: never destroy known-good state, and never auto-resolve a real
    // conflict on the tool's own judgment — this always reports for a human
    // decision, even when the stray file is provably blank boilerplate. The
    // tool's job is to explain what it found and why it stopped, not to act
    // on the human's behalf.
    const dest = path.join(destConcepts, entry);
    if (fs.existsSync(dest)) {
      const destContent = fs.readFileSync(dest, "utf-8");
      if (srcContent !== destContent) {
        skipped.push(`${entry} (both knowledge/${entry} and concepts/${entry} contain different content — manual review required, neither touched)`);
        continue;
      }
      // Destination already has identical content — just remove the stray duplicate.
      fs.unlinkSync(src);
      moved.push(`${entry} (duplicate removed, concepts/${entry} unchanged)`);
      continue;
    }

    const canonicalSrc = path.join(sourceDir, entry);
    if (fs.existsSync(canonicalSrc)) {
      const canonContent = fs.readFileSync(canonicalSrc, "utf-8");
      if (srcContent !== canonContent) {
        // ADR-040: user modified — warn, do not auto-overwrite
        skipped.push(`${entry} (modified — manual review required before moving to concepts/)`);
        continue;
      }
    }

    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
    moved.push(entry);
  }

  // Remove stray dir only if empty (ignored/skipped files may still be in it)
  const remaining = fs.readdirSync(strayDir);
  if (remaining.length === 0) {
    fs.rmdirSync(strayDir);
  }

  const parts: string[] = [];
  if (moved.length > 0) parts.push(`Moved to concepts/: ${moved.join(", ")}`);
  if (skipped.length > 0) parts.push(`Skipped (needs manual review): ${skipped.join(", ")}`);
  if (ignored.length > 0) parts.push(`Ignored (not template files): ${ignored.join(", ")}`);
  if (remaining.length > 0) parts.push(`knowledge/ not removed — ${remaining.length} item(s) remain`);
  return parts.join(". ") || "Nothing to move";
}

function applyConfigLocation(): string {
  // Match checkConfigLocation(): an explicit KG_CONFIG_PATH override means the
  // legacy-location migration is not in play — skip entirely.
  if (process.env.KG_CONFIG_PATH) return "KG_CONFIG_PATH override set; config-location migration skipped";
  const homeDir = process.env.HOME || os.homedir();
  const oldPath = path.join(homeDir, ".claude", "kg-config.json");
  const newPath = path.join(homeDir, ".kmgraph", "kg-config.json");
  if (!fs.existsSync(oldPath)) return "No legacy kg-config.json found; skipped";
  if (fs.existsSync(newPath)) return "Platform-neutral kg-config.json already exists; skipped";
  fs.mkdirSync(path.dirname(newPath), { recursive: true });
  fs.copyFileSync(oldPath, newPath);
  return `Copied kg-config.json to ${newPath} (legacy file at ${oldPath} left untouched)`;
}

function applyPlatformSplit(kgPath: string): string {
  // Remove platform-specific lines from rules.md and bump schema version
  const rulesPath = path.join(kgPath, "knowledge", "rules.md");
  if (!fs.existsSync(rulesPath)) return "rules.md not found; skipped";

  const CONTAMINATION_PATTERN =
    /(use|prefer|avoid|never use|always use|do not use|switch to|stop using).{0,80}(\bGlob\b|\bGrep\b|context-mode|\bsubagent\b|\.jsonl)|(\bGlob\b|\bGrep\b|context-mode|\bsubagent\b|\.jsonl).{0,80}(use|prefer|avoid|instead|only|never)/i;

  const original = fs.readFileSync(rulesPath, "utf-8");
  const lines = original.split("\n");
  const kept: string[] = [];
  const removed: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    if (CONTAMINATION_PATTERN.test(lines[i])) {
      removed.push(`line ${i + 1}: ${lines[i].substring(0, 80)}`);
    } else {
      kept.push(lines[i]);
    }
  }

  // Update or add kmgraph_schema: 2 in frontmatter (CRLF-safe)
  let updated = kept.join("\n");
  if (updated.startsWith("---\r\n") || updated.startsWith("---\n")) {
    updated = updated.replace(/^(---\r?\n)([\s\S]*?)(---\r?\n)/, (_m, open, body, close) => {
      // Normalize to LF for consistent output
      const normalizedBody = body.replace(/\r\n/g, "\n");
      if (/kmgraph_schema:/.test(normalizedBody)) {
        return "---\n" + normalizedBody.replace(/kmgraph_schema:\s*\d+/, "kmgraph_schema: 2") + "---\n";
      }
      return "---\n" + normalizedBody + "kmgraph_schema: 2\n" + "---\n";
    });
  }

  fs.writeFileSync(rulesPath, updated, "utf-8");
  return `Platform-split applied. Removed ${removed.length} line(s). kmgraph_schema set to 2.\n${removed.slice(0, 5).join("\n")}`;
}

function checkVersionMismatch(
  installedVersion: string,
  kgType: string | undefined,
  config: ReturnType<typeof readConfig>,
  graphName: string
): UpgradeItem[] {
  const graphRecord = config.graphs[graphName] as unknown as Record<string, unknown>;
  const lastApplied = graphRecord.lastAppliedVersion as string | undefined;
  // Inequality-only, per spec (c2 master plan, "Clean graph, installed BEHIND
  // lastAppliedVersion" case) -- this item still fires on a downgrade. Only
  // the auto-advance sentinel below is forward-only; that's a separate
  // concern from whether this item is reported at all.
  if (!lastApplied || lastApplied === installedVersion) return [];
  // Direction-aware wording -- a plain "Running vX > last applied vY — run
  // apply to update" is a factually inverted claim on a downgrade (installed
  // < lastApplied), where there's also no forward apply step to run.
  const isForward = compareVersionsForward(installedVersion, lastApplied);
  const description = isForward
    ? `Running v${installedVersion} > last applied v${lastApplied} — run apply to update`
    : `Running v${installedVersion} is behind last applied v${lastApplied} — likely a downgrade or local dev build; no apply action for this, sentinel will not move backwards`;
  return [{
    category: "version-update",
    // issue-32's own resolution flagged a label collision: this string used to say
    // "Installed", but installedVersion here is what THIS process/inspect-call is
    // running (resolveInstalledVersion() -- the plugin.json this specific call
    // resolves from), a different concept from c3's stale-process warning, which
    // separately uses "installed" for the freshest version scanned across sibling
    // plugin-cache directories (possibly newer than what this very call sees).
    // Relabeled to "Running" so the two warnings, if both fire, never show two
    // different numbers both claiming to be "installed".
    description,
    details: isForward
      ? `Apply categories: directories, templates, starter-relocation${kgType === "project-local" ? ", stray-knowledge-dir" : ""}`
      : "No apply categories apply to a downgrade.",
  }];
}

function resolveInstalledVersion(): string {
  try {
    const pluginJsonPath = path.join(getPluginRoot(), ".claude-plugin", "plugin.json");
    const parsed = JSON.parse(fs.readFileSync(pluginJsonPath, "utf-8")) as { version?: string };
    if (parsed.version) return parsed.version;
  } catch {
    // Not running from an installed plugin-cache directory (repo working
    // tree, Jest) -- fall back to mcp-server's own build-time version so
    // this never throws and inspect/apply keep working outside a real
    // plugin install.
  }
  return handleVersion().installed;
}

// c2 Task 0: numeric, component-by-component forward-only compare. Not a
// reuse of c3's compareSemver -- the orchestration's dependency-ordering
// section rules out a c2<->c3 file dependency, so this is a local port of
// the same logic shape. Returns true only when a > b (strictly forward);
// equal or backward both return false.
function compareVersionsForward(a: string, b: string): boolean {
  const aParts = a.split(".");
  const bParts = b.split(".");
  const maxLen = Math.max(aParts.length, bParts.length);
  for (let i = 0; i < maxLen; i++) {
    const av = parseInt((aParts[i] ?? "0").replace(/[^0-9]/g, "") || "0", 10);
    const bv = parseInt((bParts[i] ?? "0").replace(/[^0-9]/g, "") || "0", 10);
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

function updateLastAppliedVersion(installedVersion: string, graphName: string): void {
  // Fresh read to avoid clobbering field additions made by applyConfig() in the same apply run
  const config = readConfig();
  const graph = config.graphs[graphName] as unknown as Record<string, unknown>;
  graph.lastAppliedVersion = installedVersion;
  writeConfig(config);
}

// ── Exported handler for direct testing ──────────────────────────────────────

// "version-update" and "resolution" are inspect-only — NOT apply categories. If a
// NEW category is ever pushed into result.upgrades[] (e.g. a new checkX() call)
// that is NOT added to this ApplyCategory type / the Zod enum below, the wizard's
// deny-list in commands/kmg-init-shared/kmg-upgrade-inspector.md must also list it
// as excluded — otherwise the wizard will wrongly add it to `_mcp_apply[]` and Zod
// will reject the whole apply call (issue-51). Conversely, if a new category IS
// added here and is gated on the shared `confirmBackfix` boolean (like
// "capture-corruption" and, as of issue-47, "diff-blank-reconstruction"), review
// kmg-upgrade-inspector.md's confirmBackfix wiring: that boolean is per-call, not
// per-category, so a call consenting to one confirmBackfix-gated category silently
// also consents to any other one present in the same `apply: [...]` array.
// "frontmatter-schema" is gated on its own confirmFrontmatterSchema flag plus an
// explicit frontmatterSteps list, NOT on the shared confirmBackfix; its wiring in
// kmg-upgrade-inspector.md must be reviewed together with this category.
export type ApplyCategory = "status-schema" | "config-location" | "plan-status-drift" | "directories" | "config" | "templates" | "platform-split" | "starter-relocation" | "stray-knowledge-dir" | "capture-corruption" | "diff-blank-reconstruction" | "stale-fts5-index-format" | "stale-handoff-packages-location" | "connect-unregistered-graph" | "missing-root-readme" | "chat-history-refilter" | "frontmatter-schema";

export interface HandleUpgradeParams {
  apply?: ApplyCategory[];
  confirm_platform_split?: boolean;
  scope?: "project" | "user";
  confirmPersonalScope?: boolean;
  // ADR-067 Task 8.1: required (automated mode) to apply "status-schema".
  // Interactive mode is asked via gate() instead; an explicit true here is
  // still honored in either mode (see confirmStatusSchemaMigration).
  confirmMigration?: boolean;
  // c5 (v0.7.2): required (automated mode) to apply any "backfix" category
  // that repairs already-written content -- currently "capture-corruption"
  // (issue-46), "diff-blank-reconstruction" (issue-47), and
  // "plan-status-drift" Tier A writes (issue-49). One shared boolean gates
  // all three: a caller listing more than one in the same `apply` call
  // authorizes all of them at once (Fable review, 2026-08-19 -- see the
  // wizard's per-category "details shown before consent" requirement, which
  // is what keeps that shared-boolean design safe in practice). Interactive
  // mode is asked via gate() instead; an explicit true here is still
  // honored in either mode (see confirmBackfixCategory).
  confirmBackfix?: boolean;
  /** ENH-062: consent for the frontmatter-schema migration. Separate from confirmBackfix on purpose. */
  confirmFrontmatterSchema?: boolean;
  /** ENH-062: which schema steps to apply (1 keys/IDs, 2 wikilinks, 3 flatten related, 4 status_category). */
  frontmatterSteps?: number[];
  // Opus validation review fix #3: required to register a knowledge graph
  // whose path is an ancestor of one or more already-registered graphs, via
  // the "connect-unregistered-graph" category -- same registration guard
  // (and same param name/shape) handleConfigInit's own confirmBroadRegistration
  // already uses (config.ts). Not needed when the target has no such
  // ancestor relationship; the home/root hard block below has no bypass at
  // all, in either tool.
  confirmBroadRegistration?: "yes" | "no";
}

export interface HandleUpgradeResult {
  [x: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: true;
}

export async function handleUpgrade(
  params: HandleUpgradeParams,
  personalScopeSession: PersonalScopeSession = new PersonalScopeSession(),
  toolCallMeta?: Record<string, unknown>
): Promise<HandleUpgradeResult> {
  // Under Jest/ts-jest __SERVER_VERSION__ is undefined → installedVersion = "0.0.0"
  const installedVersion = resolveInstalledVersion();
  const config = readConfig();
  const cwd = resolveEffectiveCwd({ processCwd: process.cwd(), toolCallMeta });

  // Task A: set only when connect-unregistered-graph actually registers a
  // fresh entry below (as opposed to the category being requested against a
  // cwd that already resolves, or one requested-but-not-taken because
  // resolution failed for some other reason) -- the apply-loop switch case
  // for "connect-unregistered-graph" uses this to report what really
  // happened rather than repeating the resolution logic.
  let connectedGraph: { name: string; graphId: string } | undefined;

  // ADR-067 Task 1.9: resolution is context-derived (resolveGraph), not
  // config.active-derived. Resolution failure no longer short-circuits the
  // whole tool -- config-location is graph-independent (and, per Task 8.1,
  // a future migration category must run before any graph can resolve
  // correctly) and must stay reachable even when no graph resolves.
  //
  // Sequential (not a single expression-bodied IIFE) so the
  // connect-unregistered-graph branch below can `await gate()` and `return`
  // straight out of handleUpgrade -- same registration guard (home/root hard
  // block + broad-ancestor confirmation) handleConfigInit and cli.ts's
  // runInit both already run before *their* scaffold call. Opus validation
  // review fix #3: connectUnregisteredGraph used to register the cwd
  // directly, with neither guard, so a monorepo root holding a top-level
  // decisions/ folder (a common, unrelated convention) plus an
  // already-registered sub-project graph could get silently registered as a
  // whole new ancestor graph -- exactly the case findBroadAncestorWarning
  // exists to catch.
  let target: { name: string; graph: GraphConfig } | { error: string };
  if (params.scope === "user") {
    target = resolvePersonalGraph(config);
  } else {
    const resolution = resolveGraph(config, cwd);
    if (resolution.kind === "resolved") {
      target = { name: resolution.name, graph: resolution.graph };
    } else if (resolution.kind === "no-graph-in-cwd" && hasUnregisteredGraphContent(cwd)) {
      // Task A: only "no-graph-in-cwd" means nothing is registered for this
      // path at all -- "archived", "merged", and "ambiguous-tie" all mean a
      // registry entry already exists for it (just not currently
      // resolvable), and registering a brand-new entry on top of one of
      // those would create a genuine duplicate. Narrower than the
      // pre-existing generic fallback below, which (unchanged) still treats
      // every other non-resolved kind the same way it always has.
      if (!(params.apply ?? []).includes("connect-unregistered-graph")) {
        target = {
          error:
            `Found existing knowledge graph content at ${cwd} that isn't registered. ` +
            `Run kg_upgrade with apply: ["connect-unregistered-graph"] to register it.`,
        };
      } else {
        const { expandedPath, hardBlocked, broadWarning } = resolveRegistrationGuard(config, cwd);

        if (hardBlocked) {
          return {
            content: [{
              type: "text" as const,
              text: `Error: refusing to register a knowledge graph at ${expandedPath} — this is your home directory or the filesystem root. Registering a KG this broad would make it resolve as "the KG for" nearly every directory on this machine. Choose a more specific project path.`,
            }],
            isError: true,
          };
        }

        if (broadWarning) {
          let broadAnswer = params.confirmBroadRegistration;
          if (!broadAnswer) {
            const mode = resolveInteractionMode({}).mode;
            const gated = await gate({
              mode,
              reason: "broad_ancestor_registration",
              param: "confirmBroadRegistration",
              accepts: ["yes", "no"],
              detail: broadWarning,
              timeoutMs: STUB_ASK_TIMEOUT_MS,
              ask: stubAsk, // no real ask() transport yet, same pattern as every other gate() stub in this plan
            });
            if ("error" in gated) {
              return { content: [{ type: "text" as const, text: JSON.stringify(gated) }], isError: true };
            }
            if (!("answer" in gated)) {
              return {
                content: [{
                  type: "text" as const,
                  text: `Registration cancelled: ${expandedPath} is an ancestor of ${broadWarning.isAncestorOfCount} already-registered graph(s) (${broadWarning.ancestorOfNames.join(", ")}). Confirm explicitly (confirmBroadRegistration: "yes") if this breadth is intentional.`,
                }],
                isError: true,
              };
            }
            broadAnswer = gated.answer as "yes" | "no";
          }
          if (broadAnswer !== "yes") {
            return {
              content: [{
                type: "text" as const,
                text: `Registration cancelled: ${expandedPath} is an ancestor of ${broadWarning.isAncestorOfCount} already-registered graph(s) (${broadWarning.ancestorOfNames.join(", ")}). Confirm explicitly (confirmBroadRegistration: "yes") if this breadth is intentional.`,
              }],
              isError: true,
            };
          }
        }

        const connected = connectUnregisteredGraph(config, cwd);
        connectedGraph = { name: connected.name, graphId: connected.graph.graphId };
        target = { name: connected.name, graph: connected.graph };
      }
    } else {
      target = { error: "No knowledge graph resolved from your current directory. Use kg_config_init first, or pass scope=\"user\"." };
    }
  }

  // ADR-067 Task 6.4 (spec §11): scope:"user" reaches the personal graph
  // here the same way it does in search.ts/capture.ts/kg_config_add_category/
  // kg_fts5_status/kg_fts5_rebuild -- same gate, closing the interim gap
  // left open by Task 1.9. Only gated when resolution actually succeeded --
  // an unresolved target already short-circuits into its own inspect-only
  // "resolution" warning below and never touches the graph.
  if (params.scope === "user" && !("error" in target)) {
    const mode = resolveInteractionMode({}).mode;
    const confirmed = await confirmPersonalScopeAccess(personalScopeSession, cwd, {
      confirmPersonalScope: params.confirmPersonalScope,
      mode,
      timeoutMs: STUB_ASK_TIMEOUT_MS,
      ask: stubAsk,
    });
    if (!("confirmed" in confirmed)) {
      return { content: [{ type: "text" as const, text: JSON.stringify(confirmed) }], isError: true };
    }
  }

  const applyList = params.apply ?? [];
  const sortedApplyList = [...applyList].sort(
    (a, b) => APPLY_ORDER.indexOf(a) - APPLY_ORDER.indexOf(b)
  );

  if (applyList.length === 0) {
    const result: InspectResult = { upgrades: [], warnings: [] };
    result.upgrades.push(...checkStatusSchema());
    result.upgrades.push(...checkConfigLocation());
    result.upgrades.push(...checkPlanStatusDrift(cwd));

    if ("error" in target) {
      // "resolution" (below) is inspect-only, same as "version-update" — see the
      // drift-guard comment on the ApplyCategory declaration above for the full
      // maintenance note.
      result.upgrades.push({
        category: "resolution",
        description: target.error,
        details: "Graph-dependent checks (directories, config, starter-relocation, templates, stray-knowledge-dir, capture-corruption, diff-blank-reconstruction, stale-fts5-index-format, stale-handoff-packages-location, missing-root-readme, chat-history-refilter, frontmatter-schema, version-update, and the platform-split warning) were skipped.",
      });
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    }

    const kgPath = target.graph.path.replace(/^~/, os.homedir());
    const kgType = target.graph.type as string | undefined;
    if (!fs.existsSync(kgPath)) {
      // Pre-existing bug, fixed here (c6, issue-49 Step 4 point 7): this used
      // to return a bare error, discarding whatever checkStatusSchema()/
      // checkConfigLocation()/checkPlanStatusDrift() had already pushed into
      // `result` above -- a user with a registered-but-deleted graph path
      // never learned their plan mirrors were stale, even though that
      // finding had already been computed. Return the partial result
      // instead, matching the existing degraded-mode pattern the sibling
      // "error" in target path above already uses -- including pushing the
      // "resolution" marker into upgrades[], NOT warnings[] (Opus review,
      // 2026-08-19): kmg-upgrade-inspector.md's warnings[] contract routes
      // every entry through the platform-split wizard flow, which has no
      // handler for a bare "resolution" marker with no flaggedLines; only
      // upgrades[] has the dedicated "resolution" case (display as
      // informational, never added to _mcp_apply[]) that this marker needs.
      result.upgrades.push({
        category: "resolution",
        description: `KG path not found: ${kgPath}`,
        details: "Graph-dependent checks (directories, config, starter-relocation, templates, stray-knowledge-dir, capture-corruption, diff-blank-reconstruction, stale-fts5-index-format, stale-handoff-packages-location, missing-root-readme, chat-history-refilter, frontmatter-schema, version-update, and the platform-split warning) were skipped.",
      });
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
    }

    result.upgrades.push(...checkDirectories(kgPath));
    result.upgrades.push(...checkConfig(kgPath, target.name));
    result.upgrades.push(...checkStarterRelocation(kgPath));
    result.upgrades.push(...checkTemplates(kgPath));
    result.upgrades.push(...checkStrayKnowledgeDir(kgPath, kgType));
    result.upgrades.push(...checkCaptureCorruption(kgPath));
    result.upgrades.push(...checkDiffBlankReconstruction(kgPath));
    result.upgrades.push(...checkStaleFts5IndexFormat(kgPath, target.name, kgType));
    result.upgrades.push(...checkStaleHandoffPackagesLocation(kgPath, kgType));
    result.upgrades.push(...checkMissingRootReadme(kgPath));
    result.upgrades.push(...checkChatHistoryRefilter(kgPath));
    result.upgrades.push(...checkFrontmatterSchema(kgPath));
    result.upgrades.push(...checkVersionMismatch(installedVersion, kgType, config, target.name));
    const platformWarning = checkPlatformSplit(kgPath);
    if (platformWarning) result.warnings.push(platformWarning);

    // c2 Task 0: a clean inspect (nothing else pending) with installed
    // genuinely ahead of lastAppliedVersion has nothing for the user to
    // apply -- "version-update" is inspect-only (never a member of
    // ApplyCategory), so a graph with no other pending items could never
    // clear this via apply. Auto-advance the sentinel and drop the item
    // instead of reporting something the user can never act on. Never on a
    // downgrade/equal case (forward-only), and never when other real work
    // is also pending (that would hide it, or rewrite the sentinel ahead of
    // categories the user hasn't actually applied yet).
    if (!("error" in target)) {
      const lastApplied = (config.graphs[target.name] as unknown as Record<string, unknown>).lastAppliedVersion as string | undefined;
      if (
        result.upgrades.length === 1 &&
        result.upgrades[0].category === "version-update" &&
        lastApplied &&
        compareVersionsForward(installedVersion, lastApplied)
      ) {
        updateLastAppliedVersion(installedVersion, target.name);
        result.upgrades = [];
      }
    }

    return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
  }

  const results: string[] = [];
  // c5 (v0.7.2) BLOCKER fix: an unconfirmed backfix category (plan-status-
  // drift, capture-corruption, diff-blank-reconstruction, platform-split --
  // all four gated categories, at varying positions in APPLY_ORDER, so one
  // can and does land ahead of categories that apply successfully after it)
  // must not discard earlier categories' already-accumulated `results`. Each
  // pending InputRequiredError goes here instead of into `results`, and is
  // emitted as its own separate content block below, so it stays
  // independently JSON.parse-able and the prose report survives intact.
  const pending: InputRequiredError[] = [];
  let appliedAnyGraphDependent = false;
  let anyCategoryFailed = false;

  // Opus review (2026-08-02), BLOCKER B-1: the pre-Task-1.9 code checked
  // fs.existsSync(kgPath) once, before branching on applyList, so a
  // deleted/unmounted registry path hard-failed the whole call. The
  // resolveGraph restructure moved that check into the inspect-mode branch
  // only, leaving apply mode free to mkdirSync(..., {recursive:true}) a
  // fresh empty tree at a stale path -- silently resurrecting a directory
  // the user deleted. Re-added here, gated the same way inspect mode is.
  const resolvedKgPathForApply = !("error" in target)
    ? target.graph.path.replace(/^~/, os.homedir())
    : undefined;
  if (resolvedKgPathForApply && !fs.existsSync(resolvedKgPathForApply) && sortedApplyList.some((c) => c !== "config-location" && c !== "status-schema" && c !== "plan-status-drift")) {
    return {
      content: [{ type: "text" as const, text: `Error: KG path not found: ${resolvedKgPathForApply}` }],
      isError: true,
    };
  }

  for (const category of sortedApplyList) {
    if (category === "status-schema") {
      // Backup precedes the consent gate (interfaces item 6) -- unconditional,
      // regardless of whether the migration is ultimately confirmed.
      backupStatusSchemaFiles();
      const mode = resolveInteractionMode({}).mode;
      const confirmation = await confirmStatusSchemaMigration({
        mode,
        confirmMigration: params.confirmMigration,
        timeoutMs: STUB_ASK_TIMEOUT_MS,
      });
      if (!("confirmed" in confirmation)) {
        return { content: [{ type: "text" as const, text: JSON.stringify(confirmation) }], isError: true };
      }
      results.push(`[status-schema] ${performStatusSchemaMigration()}`);
      continue;
    }
    if (category === "config-location") {
      results.push(`[config-location] ${applyConfigLocation()}`);
      continue;
    }
    if (category === "plan-status-drift") {
      // c6 (issue-49): born already gated through c5's shared consent
      // mechanism, unlike capture-corruption/platform-split which had to be
      // retrofitted. Same placement as status-schema/config-location above
      // (before the "error" in target check) -- this category is graph-
      // independent and must never fall into the switch(category) block
      // below, which assumes a resolved kgPath. Deliberately does NOT set
      // appliedAnyGraphDependent: that flag drives updateLastAppliedVersion(),
      // which writes a version sentinel onto whatever graph `target`
      // resolved to -- this category never touches a graph at all, so
      // setting it would write an unrelated side effect onto an unrelated
      // (or nonexistent) graph.
      const mode = resolveInteractionMode({}).mode;
      const projectRoot = findProjectRoot(cwd);
      const tierACount = projectRoot ? countTierAFindings(projectRoot) : 0;
      const confirmation = tierACount === 0
        ? { confirmed: true as const }
        : await confirmBackfixCategory({
            reasonCode: "plan_status_drift_backfix",
            param: "confirmBackfix",
            mode,
            confirmed: params.confirmBackfix,
            timeoutMs: STUB_ASK_TIMEOUT_MS,
            // Not a "confirmed merged" framing -- Tier A never involves a
            // merge-status judgment, only Tier B did in the original design,
            // and Tier B is never applied.
            detail: `${tierACount} plan file(s) in ~/.claude/plans/ are stale copies of their already-COMPLETE knowledge/plans/ canonical -- sync their STATUS line now?`,
            skipAsk: pending.length > 0,
          });
      if (!("confirmed" in confirmation)) {
        pending.push(confirmation);
        anyCategoryFailed = true;
        continue;
      }
      results.push(`[plan-status-drift] ${applyPlanStatusDrift(cwd)}`);
      continue;
    }
    if ("error" in target) {
      results.push(`[${category}] Error: ${target.error}`);
      anyCategoryFailed = true;
      continue;
    }
    const kgPath = target.graph.path.replace(/^~/, os.homedir());
    switch (category) {
      case "connect-unregistered-graph":
        // Task A: the actual registration already happened above, during
        // target resolution -- there was no resolved graph for this switch
        // to act on until that ran. This case only reports what happened,
        // same shape as every other category's results entry.
        results.push(
          connectedGraph
            ? `[connect-unregistered-graph] Registered '${connectedGraph.name}' at ${kgPath} (graphId ${connectedGraph.graphId}).`
            : `[connect-unregistered-graph] Graph already resolved; nothing to connect.`
        );
        appliedAnyGraphDependent = true;
        break;
      case "directories":
        results.push(`[directories] ${applyDirectories(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      case "config":
        results.push(`[config] ${applyConfig(target.name)}`);
        appliedAnyGraphDependent = true;
        break;
      case "templates":
        results.push(`[templates] ${applyTemplates(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      case "starter-relocation":
        results.push(`[starter-relocation] ${applyStarterRelocation(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      case "stray-knowledge-dir":
        results.push(`[stray-knowledge-dir] ${applyStrayKnowledgeDir(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      case "stale-fts5-index-format":
        // issue-55: no confirmBackfix gate — unlike the content-repair
        // categories this never edits a knowledge file. It only writes a new
        // cache file under ~/.kmgraph/index/ and leaves the old one untouched,
        // so the wizard's per-item yes/no is the only consent it needs.
        results.push(
          `[stale-fts5-index-format] ${applyStaleFts5IndexFormat(kgPath, target.name, target.graph.type as string | undefined)}`
        );
        appliedAnyGraphDependent = true;
        break;
      case "stale-handoff-packages-location":
        // issue-56: same no-confirmBackfix-gate reasoning as stray-knowledge-
        // dir — this moves real files, but only ever dedups identical content
        // or reports (never overwrites) a conflict, so the wizard's per-item
        // yes/no is the only consent it needs.
        results.push(`[stale-handoff-packages-location] ${applyStaleHandoffPackagesLocation(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      case "missing-root-readme":
        // ENH-064: no confirmBackfix gate — purely additive, same reasoning
        // as stale-fts5-index-format/stale-handoff-packages-location above.
        // Adding a file that didn't exist can never destroy anything, so the
        // wizard's per-item yes/no is the only consent it needs.
        results.push(`[missing-root-readme] ${applyMissingRootReadme(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      case "chat-history-refilter":
        // v0.7.12: no confirmBackfix gate -- it only COPIES chat-history into
        // chat-history/backups/ and marks the upgrade done; the repair itself
        // runs later from the extract command, which shows its own notice.
        results.push(`[chat-history-refilter] ${applyChatHistoryRefilter(kgPath, target.name)}`);
        appliedAnyGraphDependent = true;
        break;
      case "frontmatter-schema": {
        const steps = params.frontmatterSteps ?? [];
        if (steps.length === 0) {
          results.push("[frontmatter-schema] skipped: pass frontmatterSteps (for example [1]) naming the steps to apply; inspect output lists them.");
          break;
        }
        const mode = resolveInteractionMode({}).mode;
        const rescan = checkFrontmatterSchema(kgPath);
        if (rescan.length === 0) {
          // Nothing to do: write nothing at all (not even the schema marker) without consent.
          results.push("[frontmatter-schema] nothing pending; no changes made.");
          break;
        }
        const confirmation = await confirmBackfixCategory({
          reasonCode: "frontmatter_schema_apply",
          param: "confirmFrontmatterSchema",
          mode,
          confirmed: params.confirmFrontmatterSchema,
          timeoutMs: STUB_ASK_TIMEOUT_MS,
          detail: rescan[0]?.description,
          skipAsk: pending.length > 0,
        });
        if (!("confirmed" in confirmation)) { pending.push(confirmation); anyCategoryFailed = true; break; }
        try {
          results.push(`[frontmatter-schema] ${applyFrontmatterSchema(kgPath, steps)}`);
          appliedAnyGraphDependent = true;
        } catch (err) {
          results.push(`[frontmatter-schema] ${err instanceof Error ? err.message : String(err)}`);
          anyCategoryFailed = true;
        }
        break;
      }
      case "capture-corruption": {
        // c5: retrofitted onto the shared backfix gate -- previously applied
        // unconditionally with no consent check at all (the most severe of
        // the three original gaps this plan closes).
        const mode = resolveInteractionMode({}).mode;
        // Re-scan for an honest per-run count/description rather than a
        // stale one computed at inspect time (checkCaptureCorruption's
        // counts aren't otherwise exposed as structured data). Also lets us
        // skip the ASK (not the apply call itself) when inspect's own scan
        // finds nothing to repair (Opus review, 2026-08-18) -- otherwise a
        // healthy KG gets a hard KMG_INPUT_REQUIRED for a would-be no-op,
        // with no detail explaining what it's even asking about. Still call
        // applyCaptureCorruption() unconditionally below either way (not
        // substituted with a canned message): it has its own independent
        // false-positive guard from inspect's, and several regression tests
        // exist specifically to prove the two guards agree -- shortcutting
        // past the real call here would let them silently diverge again.
        const rescan = checkCaptureCorruption(kgPath);
        const confirmation = rescan.length === 0
          ? { confirmed: true as const }
          : await confirmBackfixCategory({
              reasonCode: "capture_corruption_backfix",
              param: "confirmBackfix",
              mode,
              confirmed: params.confirmBackfix,
              timeoutMs: STUB_ASK_TIMEOUT_MS,
              detail: rescan[0]?.description,
              skipAsk: pending.length > 0,
            });
        if (!("confirmed" in confirmation)) {
          pending.push(confirmation);
          anyCategoryFailed = true;
          break;
        }
        results.push(`[capture-corruption] ${applyCaptureCorruption(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      }
      case "diff-blank-reconstruction": {
        // c2 (issue-47): same shared backfix gate as capture-corruption,
        // same shared confirmBackfix param -- see the orchestration plan's
        // handoff note under v0.7.2-c5-update-patch-plan.md for why this
        // reuses c5's gate rather than inventing a second one-off mechanism.
        // Safe to skip the ask (not the underlying apply call) when nothing
        // is found: findBlankDiffSessionFiles() is the SAME function both
        // check and apply call, so unlike platform-split's now-reverted
        // attempt at this optimization, there is no possibility of the two
        // guards silently diverging -- they are literally the same scan.
        const mode = resolveInteractionMode({}).mode;
        const rescan = checkDiffBlankReconstruction(kgPath);
        const confirmation = rescan.length === 0
          ? { confirmed: true as const }
          : await confirmBackfixCategory({
              reasonCode: "diff_blank_reconstruction_backfix",
              param: "confirmBackfix",
              mode,
              confirmed: params.confirmBackfix,
              timeoutMs: STUB_ASK_TIMEOUT_MS,
              detail: rescan[0]?.description,
              skipAsk: pending.length > 0,
            });
        if (!("confirmed" in confirmation)) {
          pending.push(confirmation);
          anyCategoryFailed = true;
          break;
        }
        results.push(`[diff-blank-reconstruction] ${applyDiffBlankReconstruction(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      }
      case "platform-split": {
        // c5: migrated from a boolean-flag-only check onto the shared
        // backfix gate for consistency with capture-corruption/status-
        // schema, preserving confirm_platform_split as the bypass param
        // name. Breaking behavior change (named explicitly, not a pure
        // refactor): automated callers that previously got back a non-error
        // warning string now get KMG_INPUT_REQUIRED with isError:true
        // instead when the flag is omitted.
        const mode = resolveInteractionMode({}).mode;
        // NOT given the same "skip the ask when nothing to do" treatment as
        // capture-corruption (reverted after a second Opus review, 2026-08-18,
        // found it was unsafe here): checkPlatformSplit()'s "nothing found"
        // signal is `kmgraph_schema >= 2` -- a stored version marker, not a
        // live re-scan for contamination the way checkCaptureCorruption's is.
        // A file whose schema was already bumped but that still (or again)
        // has flagged lines would report "nothing to do" while
        // applyPlatformSplit() unconditionally deletes those lines anyway --
        // a silent, unconsented content removal, which is exactly the class
        // of gap this plan exists to close. Always gate here; only
        // capture-corruption's check/apply pair was verified to share
        // identical scan logic closely enough to skip the ask safely.
        const confirmation = await confirmBackfixCategory({
          reasonCode: "platform_split_backfix",
          param: "confirm_platform_split",
          mode,
          confirmed: params.confirm_platform_split,
          timeoutMs: STUB_ASK_TIMEOUT_MS,
          detail: "platform-split migration removes content from rules.md.",
          skipAsk: pending.length > 0,
        });
        if (!("confirmed" in confirmation)) {
          pending.push(confirmation);
          anyCategoryFailed = true;
          break;
        }
        results.push(`[platform-split] ${applyPlatformSplit(kgPath)}`);
        appliedAnyGraphDependent = true;
        break;
      }
    }
  }

  // Write lastAppliedVersion sentinel after any successful graph-dependent apply
  if (appliedAnyGraphDependent && !("error" in target)) {
    updateLastAppliedVersion(installedVersion, target.name);
  }

  // Opus review (2026-08-02), SF-1: a resolution failure for a
  // graph-dependent category previously produced a hard isError:true
  // (pre-Task-1.9). The restructure folded the failure into `results` text
  // with no isError flag, so a client saw a "successful" call whose text
  // happened to contain "Error:". Restored here.
  //
  // c5: each pending backfix consent is its own content block (not embedded
  // as a substring of the joined prose) so it stays independently
  // JSON.parse-able, matching every other KMG_INPUT_REQUIRED response shape
  // in this file -- see the `pending` declaration above for why. The prose
  // block is omitted entirely when `results` is empty (found in Opus review,
  // 2026-08-18) rather than emitted as an empty string: every other
  // KMG_INPUT_REQUIRED response in this file puts bare JSON at content[0],
  // and a caller following that existing convention would otherwise hit a
  // JSON.parse SyntaxError against "" for a single-category unconfirmed call.
  // The prose block is included whenever there's real prose OR nothing else
  // to fall back on (an empty `content` array would break every caller that
  // assumes at least one block always exists, e.g. an unrecognized apply
  // category that hits no switch case). It's omitted only when it would
  // otherwise be an empty string sitting in front of a real pending error.
  const content: Array<{ type: "text"; text: string }> = [];
  if (results.length > 0 || pending.length === 0) {
    content.push({ type: "text" as const, text: results.join("\n\n") });
  }
  content.push(...pending.map((e) => ({ type: "text" as const, text: JSON.stringify(e) })));
  return { content, ...(anyCategoryFailed ? { isError: true as const } : {}) };
}

// ── Tool registration ────────────────────────────────────────────────────────

export function registerUpgradeTool(server: McpServer, personalScopeSession: PersonalScopeSession): void {
  server.tool(
    "kg_upgrade",
    "Inspect and apply KMGraph upgrades for MCP-only installations",
    {
      apply: z
        .array(z.enum(["status-schema", "config-location", "plan-status-drift", "directories", "config", "templates", "platform-split", "starter-relocation", "stray-knowledge-dir", "capture-corruption", "diff-blank-reconstruction", "stale-fts5-index-format", "stale-handoff-packages-location", "connect-unregistered-graph", "missing-root-readme", "chat-history-refilter", "frontmatter-schema"]))
        .optional()
        .default([])
        .describe(
          'Categories to apply. Omit or pass [] to inspect only. Values: "status-schema", "config-location", "plan-status-drift" (issue-49 backfix: syncs a stale ~/.claude/plans/ mirror STATUS line to its already-COMPLETE knowledge/plans/ canonical -- Tier A only, auto-repairable; Tier B candidates are report-only and never auto-applied), "directories", "config", "templates", "platform-split", "starter-relocation", "stray-knowledge-dir", "capture-corruption" (issue-46 backfix: repairs files corrupted by the filename/frontmatter-double-embed bugs), "diff-blank-reconstruction" (issue-47 backfix: reconstructs blank "key files modified" session sections from git history), "stale-fts5-index-format" (issue-55 backfix: rebuilds a pre-v0.7.4 name-only search index at the collision-safe path-keyed location; non-destructive, leaves the old file in place), "stale-handoff-packages-location" (issue-56 backfix: moves pre-fix ./handoff-packages/<date>/ folders into knowledge/handoffs/<date>/; non-destructive, dedups identical files and reports rather than overwrites any that differ), "connect-unregistered-graph" (registers the current directory as a new knowledge graph when it already has decisions/ or lessons-learned/ content -- or an orphaned .kmgraph-id marker -- but isn\'t in the config registry yet; does not scaffold any new files, only attaches a registry entry to what\'s already there, then continues into any other categories requested in the same call), "missing-root-readme" (ENH-064 backfix: copies the attribution README to a registered graph\'s root when missing; non-destructive, never overwrites an existing README.md), "chat-history-refilter" (v0.7.12: copies chat-history into chat-history/backups/ and marks the upgrade done so it runs once; the repair itself runs from /kmgraph:kmg-extract-chat, which shows its own notice first; non-destructive), "frontmatter-schema" (ENH-062: migrates frontmatter relationship fields to flat unambiguous wikilinks and adds status_category; inspect-first, steps approved separately via frontmatterSteps, needs its own confirmFrontmatterSchema, never covered by confirmBackfix)'
        ),
      confirm_platform_split: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Must be true to apply platform-split migration (removes content from rules.md)"
        ),
      scope: z
        .enum(["project", "user"])
        .optional()
        .describe("project (default, cwd-resolved) or user (the personal knowledge graph)"),
      confirmPersonalScope: z
        .boolean()
        .optional()
        .describe(
          "Confirms this repo may touch the personal knowledge graph. Required once per " +
            "process before a scope:\"user\" upgrade is honored for a repo not yet confirmed."
        ),
      confirmMigration: z
        .boolean()
        .optional()
        .describe(
          "Must be true (in automated mode) to apply the status-schema migration -- reconciles " +
            "old .active/legacy config into the status/graphId schema and deletes the legacy " +
            "~/.claude/kg-config.json file. Interactive callers are asked to confirm instead."
        ),
      confirmBackfix: z
        .boolean()
        .optional()
        .describe(
          "Must be true (in automated mode) to apply backfix categories that repair already-" +
            "written content -- \"capture-corruption\" (issue-46), \"diff-blank-reconstruction\" " +
            "(issue-47), and \"plan-status-drift\" Tier A writes (issue-49) all share this one " +
            "flag; setting it authorizes any of these three present in the same apply call. " +
            "Interactive callers are asked to confirm instead."
        ),
      confirmFrontmatterSchema: z
        .boolean()
        .optional()
        .describe(
          "Must be true (in automated mode) to apply the \"frontmatter-schema\" category. Separate " +
            "from confirmBackfix: consent to repair one corrupted file never authorizes rewriting " +
            "frontmatter across the graph. Interactive callers are asked to confirm instead."
        ),
      frontmatterSteps: z
        .array(z.number().int().min(1))
        .optional()
        .describe(
          "Steps of the \"frontmatter-schema\" migration to apply: 1 key spelling and string IDs, " +
            "2 wikilinks (needs step 1), 3 flatten related maps (needs step 2), 4 status_category. " +
            "Required when applying that category; inspect output lists pending steps."
        ),
      confirmBroadRegistration: z
        .enum(["yes", "no"])
        .optional()
        .describe(
          "Explicit confirmation to register a knowledge graph (via \"connect-unregistered-graph\") " +
            "whose path is an ancestor of already-registered graph(s). Same guard kg_config_init runs " +
            "before scaffolding; a home/root path is refused outright with no bypass."
        ),
    },
    async ({ apply, confirm_platform_split, scope, confirmPersonalScope, confirmMigration, confirmBackfix, confirmFrontmatterSchema, frontmatterSteps, confirmBroadRegistration }, extra) => {
      return handleUpgrade(
        { apply: apply as ApplyCategory[] | undefined, confirm_platform_split, scope, confirmPersonalScope, confirmMigration, confirmBackfix, confirmFrontmatterSchema, frontmatterSteps, confirmBroadRegistration },
        personalScopeSession,
        extra?._meta as Record<string, unknown> | undefined
      );
    }
  );
}
