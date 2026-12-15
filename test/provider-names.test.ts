// Provider names stay inside src/runtime and plugin/<provider> (plan docs/plans/codex-gemini-adapters.md §15, A2).
// Scans code files (not comments, not tests, not docs) for claude/codex/gemini/anthropic/openai/google and compares the
// hits per file with test/provider-names.allow.json. A new file or a higher count fails. A lower count fails too until
// the allow file is lowered, so the list stays honest. Hermetic: reads the repo only.
import { test, expect } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dir, "..");
const ROOTS = ["src", "web/src", "plugin", "scripts"];
const EXT = /\.(ts|tsx|js|mjs|vue|css|sh|py|html)$/;
const NAME = /claude|codex|gemini|anthropic|openai|google/gi;
const PROVIDERS = ["claude", "claude-code", "codex", "gemini", "anthropic", "openai", "google"];

function skipDir(rel: string): boolean {
  if (rel === "src/runtime" || rel === "plugin/bridge") return true;
  if (rel.startsWith("plugin/") && PROVIDERS.includes(rel.slice(7))) return true;
  const base = rel.split("/").pop()!;
  return base === "node_modules" || base === "fixtures" || base === "__fixtures__" || base.startsWith(".");
}
function skipFile(rel: string): boolean {
  return /\.test\.(ts|tsx|js|mjs)$/.test(rel) || /\.(spec|stories)\./.test(rel) || !EXT.test(rel);
}
function walk(rel: string, out: string[]) {
  for (const name of readdirSync(join(ROOT, rel))) {
    const r = `${rel}/${name}`;
    const st = statSync(join(ROOT, r));
    if (st.isDirectory()) { if (!skipDir(r)) walk(r, out); }
    else if (!skipFile(r)) out.push(r);
  }
}

// Code lines of a file with comments left out. Hash comments count for sh and py; // and /* */ for the rest.
export function codeLines(rel: string, text: string): { n: number; line: string }[] {
  const hash = /\.(sh|py)$/.test(rel);
  const html = /\.(vue|html)$/.test(rel);
  const out: { n: number; line: string }[] = [];
  let block = false, hblock = false;
  text.split("\n").forEach((raw, i) => {
    let line = raw;
    if (html) {
      // HTML comments, also across lines
      let res = "";
      for (let p = 0; p < line.length;) {
        if (hblock) { const e = line.indexOf("-->", p); if (e < 0) { p = line.length; } else { hblock = false; p = e + 3; } }
        else { const s = line.indexOf("<!--", p); if (s < 0) { res += line.slice(p); p = line.length; } else { res += line.slice(p, s); hblock = true; p = s + 4; } }
      }
      line = res;
    }
    if (hash) line = line.replace(/(^|\s)#.*$/, "$1");
    else {
      let res = "";
      for (let p = 0; p < line.length;) {
        if (block) { const e = line.indexOf("*/", p); if (e < 0) { p = line.length; } else { block = false; p = e + 2; } }
        else {
          const s = line.indexOf("/*", p);
          if (s < 0) { res += line.slice(p); p = line.length; } else { res += line.slice(p, s); block = true; p = s + 2; }
        }
      }
      line = res.replace(/(^|\s)\/\/.*$/, "$1");
    }
    if (line.trim()) out.push({ n: i + 1, line });
  });
  return out;
}

export function scan(): { counts: Record<string, number>; hits: Record<string, string[]> } {
  const files: string[] = [];
  for (const r of ROOTS) walk(r, files);
  const counts: Record<string, number> = {}, hits: Record<string, string[]> = {};
  for (const f of files.sort()) {
    for (const { n, line } of codeLines(f, readFileSync(join(ROOT, f), "utf8"))) {
      if (!line.match(NAME)) continue;
      counts[f] = (counts[f] ?? 0) + 1;
      (hits[f] ??= []).push(`${f}:${n}: ${line.trim().slice(0, 140)}`);
    }
  }
  return { counts, hits };
}

// PN_DUMP=<path> writes today's counts there (for lowering the allow file); the test then still runs.
if (process.env.PN_DUMP) await Bun.write(process.env.PN_DUMP, JSON.stringify(scan().counts, null, 1));

const allow: Record<string, { count: number; reason: string }> = JSON.parse(readFileSync(join(import.meta.dir, "provider-names.allow.json"), "utf8")).files;

test("provider names stay inside src/runtime and plugin/<provider>: no new file, no higher count, no stale allow entry", () => {
  const { counts, hits } = scan();
  const bad: string[] = [];
  for (const [f, c] of Object.entries(counts)) {
    const a = allow[f];
    if (!a) bad.push(`NEW file with ${c} provider-name line(s):\n  ${hits[f].join("\n  ")}`);
    else if (c > a.count) bad.push(`${f}: ${c} lines, allowed ${a.count}. New hits (all shown):\n  ${hits[f].join("\n  ")}`);
    else if (c < a.count) bad.push(`${f}: ${c} lines, allow file says ${a.count}. Lower it in test/provider-names.allow.json.`);
  }
  for (const [f, a] of Object.entries(allow)) if (!counts[f]) bad.push(`${f}: no hits left (allowed ${a.count}). Remove it from test/provider-names.allow.json.`);
  expect(bad.join("\n")).toBe("");
});

test("every allow entry has a reason", () => {
  for (const [f, a] of Object.entries(allow)) expect(a.reason.length, f).toBeGreaterThan(5);
});

test("comment stripping: comments are not hits, code and strings are", () => {
  const t = (rel: string, s: string) => codeLines(rel, s).map((l) => l.n);
  expect(t("a.ts", "// claude\nx = 1 // codex\n/* gemini\n openai */ y\nz = 'a'\n")).toEqual([2, 4, 5]);
  expect(t("a.ts", 'u = "https://google.com"')).toEqual([1]);
  expect(t("a.sh", "# claude\nx=1 # codex\ny=2")).toEqual([2, 3]);
  expect(t("a.vue", "<!-- claude\n gemini -->\n<b>x</b>")).toEqual([3]);
});
