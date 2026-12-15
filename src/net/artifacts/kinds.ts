// The one list of artifact kinds (docs/plans/work-id-spec-2026-12-06.md 3.2). bindArtifact, the plugin detectors, the Sidekick
// tabs and the Plane sync read it; no module types a kind name of its own. A kind says which tab it fills, how its natural key is
// read from a raw value (null = refuse), what its data_json holds, and which step_done proof kind makes one.
import { existsSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { parseTestSummary } from "../../../plugin/shared/artifacts";
import { runLater } from "../../core/run";
import type { EvidenceKind } from "../jobs";

/** The Sidekick panel's tabs of one work G<n>, in the order of the tab row (spec 4.2). A `head` tab draws from the goal itself (its
 *  words, its jobs) and always shows; every other tab shows only when the index holds rows for it. The web registers a view per id. */
export const PANEL_TABS = [
  { id: "work", label: "Work", head: true },
  { id: "status", label: "Status", head: true },
  { id: "screens", label: "Screens" },
  { id: "code", label: "Code" },
  { id: "files", label: "Files" },
  { id: "design", label: "Design" },
  { id: "objects", label: "Objects" },
  { id: "tests", label: "Tests" },
  { id: "review", label: "Reviews" },
  { id: "drafts", label: "Drafts" },
  { id: "notes", label: "Notes" },
] as const satisfies readonly { id: string; label: string; head?: true }[];
export type PanelTab = (typeof PANEL_TABS)[number]["id"];
/** The tab an index row fills: every panel tab but Status, which reads the jobs. */
export type ArtifactTab = Exclude<PanelTab, "status">;
type Raw = Record<string, unknown>;
export interface ArtifactKind {
  id: string;
  label: string;
  tab: ArtifactTab;
  /** The natural key: a real path, "<repo>@<sha>", "<source>:<msg_id>", "draft:W<id>". Null = refuse the bind. */
  keyOf(raw: Raw): string | null;
  /** What data_json holds, read once at birth. */
  dataOf(raw: Raw): Record<string, unknown>;
  /** The step_done proof kind that makes one. */
  fromEvidence?: EvidenceKind;
  /** The raw value of a proof line; default: its first word as a path, the whole line as `value`. */
  proofRaw?(value: string, at: ProofAt): Raw;
  /** Bind the proof line also when the server's check says it failed (a failed test run is still a run). */
  keepsFailed?: boolean;
  /** Channel B: a plugin detector's post (plugin/shared/artifacts.ts detectArtifacts) checked on this machine, as the raw value to
   *  bind; null = refuse. A kind without it takes no detector post. */
  fromTool?(post: Raw, git: Git): Raw | null | Promise<Raw | null>;
  /** What keyOf and dataOf would ask a process for, read off the service loop first: fields to add to the raw value. A request path
   *  calls it before it binds. */
  prepare?(raw: Raw, git: Git): Promise<Raw>;
  /** The data of a row that is already there and the new data: what the row keeps (a file's edits add up). */
  merge?(old: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown>;
}
/** Where a proof line was given: the step and its place in the list. */
export interface ProofAt { agentId: string; jobId: number; step: number; i: number; project: string | null }

const str = (x: unknown): string | null => (typeof x === "string" && x.trim() ? x.trim() : null);
/** "~/a.png" or a path relative to the project, as the real path when it exists (one file, one key). */
export function realPath(p: string, project?: string | null): string | null {
  const home = p.startsWith("~/") ? join(process.env.HOME ?? "", p.slice(2)) : p;
  const abs = isAbsolute(home) ? home : project ? join(project, home) : null;
  if (!abs) return null;
  try { return existsSync(abs) ? realpathSync(abs) : abs; } catch { return abs; }
}
/** The page id of a url: its path plus the hash route, no query ("http://h:8080/#/works?work=g5" is "/#/works"; "/app/home" is "/app/home"). */
export function pageOfUrl(url: string): string | null {
  try { const u = new URL(url), h = u.hash.split("?")[0]!.replace(/\/$/, ""); return `${u.pathname.replace(/\/$/, "") || "/"}${h}`; } catch { return null; }
}
/** The page id a picture's file name gives: no folder, no extension, no trailing version, size or date token ("home-v2.png" is "home"). */
export function pageOfFile(path: string): string | null {
  const name = (path.split("/").pop() ?? "").replace(/\.[a-z0-9]+$/i, "")
    .replace(/([-_.](?:v\d+|\d{1,4}|\d{6,14}|\d{4}-\d\d-\d\d(?:[-_T]\d{2}[-_:]?\d{2}(?:[-_:]?\d{2})?)?|dark|light|after|before|new|old|final))+$/i, "");
  return /^(?:screenshot|screen[-_ ]?shot|image|img|shot|tmp|temp|capture|page)?$/i.test(name) ? null : name;
}
/** The page of a screen, best source first: an explicit `page`, the url of the call that took it, the file name; else "unknown". */
export function pageOfShot(r: Raw, path?: string | null): string {
  const url = str(r.url);
  return str(r.page)?.slice(0, 200) ?? (url ? pageOfUrl(url) : null) ?? (path ?? str(r.path) ? pageOfFile((path ?? str(r.path))!) : null) ?? "unknown";
}
/** A `shot:` proof line "<path> page: <id>": the path is its first word, the page the rest after "page:". */
const shotProof = (value: string, at: ProofAt): Raw => {
  const m = /^(\S+)(?:.*?\bpage:\s*(.+?))?\s*$/.exec(value.trim());
  return { value, path: m?.[1] ?? value.split(/\s+/)[0], page: m?.[2] ?? null, project: at.project, step: at.step };
};
const pathKey = (r: Raw) => { const p = str(r.path); return p ? realPath(p, str(r.project)) : null; };
type CommitData = { subject: string | null; files: { path: string; status: string }[] };
const LOG = (sha: string) => ["log", "-1", "--format=%s", "--name-status", sha];
const NO_DATA: CommitData = { subject: null, files: [] };
function parseLog(out: string): CommitData {
  const [subject, ...rest] = out.split("\n");
  const files = rest.map((l) => l.split("\t")).filter((p) => p.length >= 2 && /^[AMDRCT]/.test(p[0]!)).map((p) => ({ path: p.at(-1)!, status: p[0]![0]! })).slice(0, 200);
  return { subject: subject?.trim() || null, files };
}
/** Subject and changed files of one commit, read once at birth (no git show per panel read). */
function commitData(repo: string, sha: string): CommitData {
  try {
    const out = Bun.spawnSync(["git", "-C", repo, ...LOG(sha)], { stdout: "pipe", stderr: "ignore" });
    return out.exitCode === 0 ? parseLog(out.stdout.toString()) : NO_DATA;
  } catch { return NO_DATA; }
}
/** Folders whose files bind only by a cite (spec 3.5): throwaway files do not fill the Files and Screens tabs. Tests replace it. */
export const artifactDeps = { tempRoots: (): string[] => [...new Set([tmpdir(), "/tmp", "/var/folders"].flatMap((p) => { try { return [p, realpathSync(p)]; } catch { return [p]; } }))] };
/** A detector's path as its real path: it must exist and lie outside the temp folders. */
function keptPath(p: unknown): string | null {
  const path = str(p), real = path ? realPath(path) : null;
  if (!real || !existsSync(real)) return null;
  return artifactDeps.tempRoots().some((r) => real === r || real.startsWith(`${r.replace(/\/$/, "")}/`)) ? null : real;
}
const gitOut = (dir: string, ...args: string[]) => { try { const r = Bun.spawnSync(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "ignore" }); return r.exitCode === 0 ? r.stdout.toString().trim() : null; } catch { return null; } };
/** One git question off the service loop: its output, or null when git fails. */
export type Git = (dir: string, ...args: string[]) => Promise<string | null>;
/** The git of one pass (one request): the same question runs once. Nothing is kept after the pass, so "not found" is asked again. */
export function gitPass(): Git {
  const asked = new Map<string, Promise<string | null>>();
  return (dir, ...args) => {
    const k = [dir, ...args].join("\0");
    let a = asked.get(k);
    if (!a) asked.set(k, (a = runLater(["git", "-C", dir, ...args]).then((r) => (r.code === 0 ? r.out : null))));
    return a;
  };
}
/** The question "which commit is `named` in `dir`": the full sha, or null. */
export const findSha = async (git: Git, dir: string, named: string) => (await git(dir, "rev-parse", "--verify", "--quiet", `${named}^{commit}`))?.trim() || null;
/** Facts that cannot change, kept for the life of the service: a repo folder's common git dir, and a found commit's data by
 *  "<repo>@<full sha>". A failed question is never kept. */
const commonDirs = new Map<string, string>(), commits = new Map<string, CommitData>();
/** The repo a commit's key names: the main working tree, so a linked worktree and its main repo give one key. A folder git does not
 *  know, or a bare repo, stays as given. */
export function canonicalRepo(repo: string): string {
  const top = realPath(repo) ?? repo;
  const main = mainTree(existsSync(top) ? gitOut(top, ...COMMON_DIR) : null);
  return main ? realPath(main) ?? main : top;
}
/** The git question and the rule of canonicalRepo, for a reader that runs git off the loop (commits.ts). Neither reads the disk. */
export const COMMON_DIR = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
export const mainTree = (common: string | null) => (common && basename(common) === ".git" ? dirname(common) : null);
/** The commit a raw value names: the sha as written and the repo's real path. */
const namedCommit = (r: Raw) => {
  const named = str(r.sha) ?? /\b[0-9a-f]{7,40}\b/i.exec(String(r.value ?? ""))?.[0] ?? null;
  const repo = str(r.repo) ?? String(r.value ?? "").split(/\s+/).find((w) => isAbsolute(w)) ?? str(r.project);
  return named && repo ? { named, top: realPath(repo) ?? repo } : null;
};
type Commit = { sha: string; repo: string; data?: CommitData };
/** A commit's repo and its full sha: a short sha (a `commit:` proof line) resolves in the repo, so one commit has one key; one the repo
 *  cannot resolve keeps the short sha. A prepared raw value already holds it; else git runs here (the indexer, the backfill). */
const commitOf = (r: Raw): Commit | null => {
  if (r.commit) return r.commit as Commit;
  const c = namedCommit(r); if (!c) return null;
  return { sha: c.named.length === 40 ? c.named : gitOut(c.top, "rev-parse", "--verify", "--quiet", `${c.named}^{commit}`) ?? c.named, repo: canonicalRepo(c.top) };
};
/** commitOf and commitData off the service loop. */
async function prepareCommit(r: Raw, git: Git): Promise<Raw> {
  const c = namedCommit(r); if (!c) return {};
  const sha = c.named.length === 40 ? c.named : (await findSha(git, c.top, c.named)) ?? c.named;
  let common = commonDirs.get(c.top) ?? null;
  if (!common && existsSync(c.top)) { common = (await git(c.top, ...COMMON_DIR))?.trim() || null; if (common) commonDirs.set(c.top, common); }
  const main = mainTree(common), repo = main ? realPath(main) ?? main : c.top, key = `${repo}@${sha}`;
  let data = commits.get(key);
  if (!data) {
    const out = await git(repo, ...LOG(sha));
    data = out == null ? NO_DATA : parseLog(out);
    if (out != null && sha.length === 40) commits.set(key, data);
  }
  return { commit: { sha, repo, data } satisfies Commit };
}

export const ARTIFACT_KINDS: ArtifactKind[] = [
  { id: "shot", label: "Screens", tab: "screens", fromEvidence: "shot", proofRaw: shotProof, keyOf: pathKey,
    dataOf: (r) => ({ step: r.step ?? null, tool: r.tool ?? null, page: pageOfShot(r, pathKey(r)) }),
    // a picture written after the call started (1 s for the file system's clock), not one the call only named
    fromTool: (b) => { const path = keptPath(b.path); return path && typeof b.since === "number" && statSync(path).mtimeMs >= b.since - 1000 ? { path, tool: str(b.tool), page: str(b.page), url: str(b.url) } : null; } },
  { id: "commit", label: "Code", tab: "code", fromEvidence: "commit",
    keyOf: (r) => { const c = commitOf(r); return c ? `${c.repo}@${c.sha}` : null; },
    dataOf: (r) => { const c = commitOf(r)!; return { sha: c.sha, ...(c.data ?? commitData(c.repo, c.sha)) }; },
    prepare: prepareCommit,
    // the repo's top folder and the full sha (HEAD when the output named none: a merge); a sha the repo lacks is refused
    fromTool: async (b, git) => {
      const dir = str(b.dir); if (!dir || !existsSync(dir)) return null;
      const top = (await git(dir, "rev-parse", "--show-toplevel"))?.trim(), sha = top ? await findSha(git, top, str(b.sha) ?? "HEAD") : null;
      return top && sha ? { repo: realPath(top) ?? top, sha } : null;
    } },
  { id: "file", label: "Files", tab: "files", fromEvidence: "file", keyOf: pathKey, dataOf: (r) => ({ created: r.created ?? null, edits: r.edits ?? null }),
    fromTool: (b) => { const path = keptPath(b.path); return path ? { path, created: b.created === true ? true : null, edits: typeof b.edits === "number" ? b.edits : null } : null; },
    merge: (old, next) => ({ created: old.created === true || next.created === true ? true : null,
      edits: old.edits == null && next.edits == null ? null : Number(old.edits ?? 0) + Number(next.edits ?? 0), last_at: Date.now() }) },
  { id: "test", label: "Tests", tab: "tests", fromEvidence: "check", keepsFailed: true,
    proofRaw: (value, at) => ({ id: `${at.agentId}/${at.jobId}.${at.step}#${at.i}`, text: value }), // keyed on the step: the same line on two steps is two runs
    keyOf: (r) => str(r.id),
    dataOf: (r) => { const text = String(r.text ?? r.value ?? ""); return { command: r.command ?? null, ...parseTestSummary(text), text: text.slice(0, 300) }; },
    // keyed on the tool call; the output tail must give counts (a run no parser reads is no test row)
    fromTool: (b) => { const id = str(b.id), text = String(b.text ?? ""), sum = parseTestSummary(text); return id && (sum.pass != null || sum.fail != null) ? { id, command: str(b.command), text: text.slice(-4000) } : null; } },
  { id: "design", label: "Design", tab: "design", keyOf: (r) => str(r.key) ?? pathKey(r), dataOf: (r) => ({ name: r.name ?? null }) },
  { id: "object", label: "Objects", tab: "objects", keyOf: (r) => str(r.key), dataOf: (r) => ({ frame: r.frame ?? null }) },
  { id: "review", label: "Reviews", tab: "review", keyOf: (r) => (r.work ? `review:W${r.work}` : null), dataOf: (r) => ({ pr: r.pr ?? null }) },
  { id: "draft", label: "Drafts", tab: "drafts", keyOf: (r) => (r.work ? `draft:W${r.work}` : null), dataOf: (r) => ({ kind: r.kind ?? null, title: r.title ?? null }) },
  { id: "owner_msg", label: "Owner", tab: "work", keyOf: (r) => (r.source && r.msg_id ? `${r.source}:${r.msg_id}` : null), dataOf: (r) => ({ role: r.role ?? null }) },
  { id: "plane_comment", label: "Plane", tab: "work", keyOf: (r) => str(r.id), dataOf: (r) => ({ author: r.author ?? null, text: r.text ?? null }) },
  { id: "note", label: "Notes", tab: "notes", keyOf: (r) => str(r.id), dataOf: () => ({}) },
  { id: "brief", label: "Brief", tab: "notes", keyOf: pathKey, dataOf: () => ({}) },
  { id: "feature", label: "Features", tab: "work", keyOf: (r) => (r.filed ? `filed:${r.filed}` : null), dataOf: (r) => ({ text: r.text ?? null }) },
];
const BY_ID = new Map(ARTIFACT_KINDS.map((k) => [k.id, k]));
export const kindById = (id: string): ArtifactKind | null => BY_ID.get(id) ?? null;
export const kindByEvidence = (e: EvidenceKind): ArtifactKind | null => ARTIFACT_KINDS.find((k) => k.fromEvidence === e) ?? null;

/** One index row as the panel reads it (spec 4.1). `view` is what the module that owns the detail adds (a picture url, a review's
 *  findings): its reader, registered by kind. */
export interface ArtifactRow { id: number; kind: string; key: string; agent: string | null; job: number | null; step: number | null; how: string; at: number;
  data: Record<string, unknown>; view?: Record<string, unknown> | null }
const readers = new Map<string, (row: ArtifactRow, goal: number) => Record<string, unknown> | null>();
/** The module that owns a kind's detail registers how a row of it reads for the panel (pictures, reviews, drafts). */
export const registerKindReader = (kind: string, f: (row: ArtifactRow, goal: number) => Record<string, unknown> | null) => { readers.set(kind, f); };
/** The row with its reader's view; a reader that throws gives none. */
export function readRow(row: ArtifactRow, goal: number): ArtifactRow {
  const f = readers.get(row.kind); if (!f) return row;
  try { return { ...row, view: f(row, goal) }; } catch { return { ...row, view: null }; }
}
