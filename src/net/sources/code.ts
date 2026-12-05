// The code source: reads a repo's files with the tree-sitter reader (code-parse.ts) and returns a graph for the Code tab.
// It runs only git, through its SourceIO door with fixed arguments, reads only the files git lists, and takes nothing an agent
// wrote as input: the same commit gives the same graph.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FullGraph, GNode } from "../works/graph";
import type { GraphScope } from "../works/model";
import { buildGraph } from "./code-graph";
import { codeExts, parseCode, type CodeFile } from "./code-parse";
import type { Source, SourceIO } from "./types";

const SKIP = /(^|\/)(node_modules|dist|build|vendor|\.build|Pods|DerivedData)\//;
// tests and fixtures are not the design: they would bury the types the branch changed
const TESTS = /(\.(test|spec)\.[a-z]+$|Tests?\.swift$|(^|\/)(test|tests|__tests__|fixtures)\/)/;
const MAX_FILES = 4000, MAX_BYTES = 512 * 1024, CACHE_MAX = 20_000;
const cache = new Map<string, CodeFile | null>();   // blob sha -> parsed file: the same bytes parse the same

type Run = SourceIO["run"];
const git = async (run: Run, cwd: string, ...args: string[]): Promise<string | null> => {
  const r = await run(["git", ...args], cwd);
  return r.status === 0 ? r.out : null;
};

/** The compare point: the merge base with the default branch. null when there is none (then the whole repo is read). */
async function defaultBase(run: Run, cwd: string): Promise<string | null> {
  const head = (await git(run, cwd, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"))?.trim();
  for (const b of [head, "origin/main", "main", "master"].filter((x): x is string => !!x)) {
    const mb = (await git(run, cwd, "merge-base", "HEAD", b))?.trim();
    if (mb) return mb;
  }
  return null;
}

interface Hunk { oldLen: number; start: number; len: number }
/** file -> hunks in the new text, from `git diff -U0 base`; null when the base is unknown. Includes uncommitted edits. */
async function changedHunks(run: Run, cwd: string, base: string): Promise<Map<string, Hunk[]> | null> {
  const diff = await git(run, cwd, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", base);
  if (diff === null) return null;
  const out = new Map<string, Hunk[]>();
  let file = "";
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++ ")) { file = line.startsWith("+++ b/") ? line.slice(6) : ""; continue; }
    const m = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m || !file) continue;
    (out.get(file) ?? out.set(file, []).get(file)!).push({ oldLen: m[1] === undefined ? 1 : Number(m[1]), start: Number(m[2]), len: m[3] === undefined ? 1 : Number(m[3]) });
  }
  return out;
}

/** Reads the whole repo, then, with a compare point, keeps the types the branch changed plus one level of neighbours. */
export async function codeGraph(scope: GraphScope, io: Pick<SourceIO, "run">): Promise<FullGraph> {
  const cwd = scope.project, run = io.run;
  const exts = codeExts();
  const listed = ((await git(run, cwd, "ls-files", "-s")) ?? "").split("\n").filter(Boolean)
    .map((l) => ({ sha: l.split(/\s+/)[1]!, file: l.slice(l.indexOf("\t") + 1) }))
    .filter((f) => exts.some((e) => f.file.toLowerCase().endsWith(e)) && !SKIP.test(f.file) && !TESTS.test(f.file) && !f.file.endsWith(".d.ts"))
    .filter((f) => !scope.paths?.length || scope.paths.some((p) => f.file.startsWith(p)))
    .slice(0, MAX_FILES);
  const files: CodeFile[] = [];
  for (const f of listed) {
    let parsed = cache.get(f.sha);
    if (parsed === undefined) {
      const text = await readFile(join(cwd, f.file), "utf8").catch(() => null);
      parsed = text === null || text.length > MAX_BYTES ? null : await parseCode(f.file, text);
      if (cache.size >= CACHE_MAX) cache.clear();
      cache.set(f.sha, parsed);
    }
    if (parsed) files.push({ ...parsed, file: f.file });
  }
  const version = ((await git(run, cwd, "rev-parse", "HEAD")) ?? "").trim() || "none";
  const full = buildGraph(files, version);
  const base = scope.base ?? (await defaultBase(run, cwd));
  const hunks = base ? await changedHunks(run, cwd, base) : null;
  if (!hunks) return full;

  const hit = new Map<string, GNode>();
  for (const n of full.nodes) {
    let added = 0, removed = 0;
    for (const h of hunks.get(n.file!) ?? []) {
      const a = Math.max(h.start, n.line!), b = Math.min(h.start + h.len - 1, n.endLine!);
      if (b >= a) added += b - a + 1;
      // removed lines belong to the node that spans the hunk's first line (a pure removal sits after line `start`)
      if (h.oldLen > 0 && h.start >= n.line! && (h.len > 0 ? h.start <= n.endLine! : h.start < n.endLine!)) removed += h.oldLen;
    }
    if (!added && !removed) continue;
    const span = n.endLine! - n.line! + 1;
    hit.set(n.id, { ...n, state: added >= span && !removed ? "new" : "changed", added, removed });
  }
  const keep = new Set(hit.keys());
  for (const e of full.edges) {
    if (hit.has(e.from)) keep.add(e.to);
    if (hit.has(e.to)) keep.add(e.from);
  }
  return {
    version,
    nodes: full.nodes.filter((n) => keep.has(n.id)).map((n) => hit.get(n.id) ?? { ...n, state: "neighbour" as const }),
    edges: full.edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
  };
}

export const codeSource: Source = {
  id: "code",
  anchors: [],
  kinds: [],
  detect: (project) => !!project && existsSync(join(project, ".git")),
  graph: (scope, io) => codeGraph(scope, io),
  refKinds: [{
    id: "code-node",
    tag: "Code",
    // target: {file, node, line}; the label is "Name file:line"
    fallbackLabel: (r) => r.label || `${r.target.node ?? "code"} ${r.target.file ?? ""}:${r.target.line ?? ""}`,
  }],
};
