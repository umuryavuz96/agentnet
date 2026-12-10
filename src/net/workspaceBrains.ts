// Brains found in a repo: the agent setups a connected repo already has (.claude/agents/*.md, AGENTS.md) offered as brains of that location.
// A scan only reads the repo. The user accepts a list; accepted files are written into that repo's location list
// ($AGENTNET_HOME/locations/<id>/brains, locations.ts), never into the repo and never into ~/.claude.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { listRepos } from "./repos";
import { parseDef } from "./workspace";
import { ensureLocation, locationBrainsDir } from "./locations";

export interface BrainProposal { id: string; name: string; description: string; repo: string; repoPath: string; file: string; kind: "agent-file" | "agents-md"; text: string }
const MAX_DEPTH = 4, MAX_FILES = 200, MAX_BYTES = 200 * 1024;
const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "target", ".next", ".nuxt", "vendor", "venv", ".venv", "__pycache__", "coverage", ".cache", "worktrees"]);
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
const readSmall = (f: string): string | null => { try { const st = lstatSync(f); return st.isFile() && st.size <= MAX_BYTES ? readFileSync(f, "utf8") : null; } catch { return null; } };
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 300);

/** Read one repo's agent setups. Read only; a symlink, a file over 200 KB, a build or dependency folder and anything deeper than 4 folders is skipped. */
export function scanRepo(repoPath: string, repoName: string): BrainProposal[] {
  const found: { rel: string; kind: BrainProposal["kind"]; text: string }[] = [];
  const walk = (dir: string, depth: number) => {
    if (found.length >= MAX_FILES) return;
    let ents: import("node:fs").Dirent[]; try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isFile() && e.name === "AGENTS.md") { const t = readSmall(p); if (t?.trim()) found.push({ rel: relative(repoPath, p), kind: "agents-md", text: t }); }
      else if (e.isDirectory() && e.name === ".claude") {
        const ad = join(p, "agents"); let fs: string[] = []; try { fs = readdirSync(ad).filter((f) => f.endsWith(".md")).sort(); } catch { /* none */ }
        for (const f of fs) { const t = readSmall(join(ad, f)); if (t?.trim() && found.length < MAX_FILES) found.push({ rel: relative(repoPath, join(ad, f)), kind: "agent-file", text: t }); }
      } else if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith(".") && depth < MAX_DEPTH) walk(p, depth + 1);
    }
  };
  walk(repoPath, 0);
  const used = new Set<string>(), out: BrainProposal[] = [];
  for (const f of found) {
    const { fm, body } = parseDef(f.text);
    const dirPart = f.kind === "agents-md" ? slug(relative(repoPath, join(repoPath, f.rel, "..")).replace(/\//g, "-")) : "";
    const base = f.kind === "agents-md" ? slug([repoName, dirPart, "agents"].filter(Boolean).join("-")) : slug(fm.name || f.rel.split("/").pop()!.replace(/\.md$/, ""));
    let name = NAME.test(base) ? base : "agent"; for (let i = 2; used.has(name); i++) name = `${base.slice(0, 36)}-${i}`;
    used.add(name);
    const description = oneLine(fm.description || (f.kind === "agents-md" ? `Rules from ${f.rel} in ${repoName}` : `Agent ${name} from ${repoName}`));
    out.push({ id: createHash("sha256").update(`${repoPath}\0${f.rel}`).digest("hex").slice(0, 12), name, description, repo: repoName, repoPath, file: f.rel, kind: f.kind, text: body });
  }
  return out;
}

/** The proposals of every connected repo. */
export const scanConnected = (): BrainProposal[] => listRepos().flatMap((r) => scanRepo(r.path, r.name));

const q = (x: string) => JSON.stringify(x); // a JSON string is a valid YAML scalar
/** Write the accepted proposals as brain files (version 1) into the location list of their repo. A name that already exists there is never overwritten. */
export function acceptBrains(all: BrainProposal[], ids: string[], today = new Date().toISOString().slice(0, 10)): { written: string[]; skipped: { id: string; why: string }[] } {
  const written: string[] = [], skipped: { id: string; why: string }[] = [];
  for (const id of ids) {
    const p = all.find((x) => x.id === id);
    if (!p) { skipped.push({ id, why: "not in the scan" }); continue; }
    const f = join(ensureLocation(p.repoPath), `${p.name}.md`);
    if (existsSync(f)) { skipped.push({ id, why: `a brain ${p.name} already exists in ${p.repo}` }); continue; }
    const fm = ["---", `name: ${p.name}`, `description: ${q(p.description)}`, "version: 1", "changelog:", `  - {v: 1, date: ${today}, source: ${q(`${p.repo}/${p.file}`)}, change: "accepted from the repo's agent files"}`, `source: ${q(join(p.repoPath, p.file))}`, "reads: []", "skills: []", "---"].join("\n");
    writeFileSync(f, `${fm}\n${p.text.trim()}\n\nYour repo is ${p.repoPath}. Work there.\n`, { flag: "wx" });
    written.push(p.name);
  }
  return { written, skipped };
}

/** True when the repo's location list already holds a brain `name`. */
export const hasLocationBrain = (repoPath: string, name: string): boolean => existsSync(join(locationBrainsDir(repoPath), `${name}.md`));
