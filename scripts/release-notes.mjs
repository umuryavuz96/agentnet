#!/usr/bin/env node
// The release notes for the release workflow (.github/workflows/release.yml):
//   node scripts/release-notes.mjs <x.y.z> <last tag>
// CHANGELOG.md gets a "## x.y.z" section and docs/releases/x.y.z.md the same text. A hand-written "## Unreleased"
// section at the top of the changelog is the text; without one, the text comes from the commit subjects since the
// last tag (feat and fix only, plain lines, no hashes). A docs/releases/x.y.z.md that is already there is kept.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SKIP = /^(chore|test|tests|docs|ci|build|style|refactor)(\(.*?\))?!?:|^Merge |^agentnet \d/i;
const GROUPS = [["New", /^feat(\(.*?\))?!?:\s*/i], ["Fixes", /^(fix|perf)(\(.*?\))?!?:\s*/i]];

/** One plain line per feat or fix subject; a reverted commit and its revert both go. */
export function linesFromSubjects(subjects) {
  const reverted = new Set(subjects.map((s) => /^Revert "(.*)"$/.exec(s)?.[1]).filter(Boolean));
  const groups = new Map(GROUPS.map(([name]) => [name, []]));
  for (const s of subjects) {
    if (reverted.has(s) || s.startsWith("Revert ") || SKIP.test(s)) continue;
    const hit = GROUPS.find(([, re]) => re.test(s));
    if (!hit) continue;
    let line = s.replace(hit[1], "").replace(/\s*\(#\d+\)/g, "").replace(/\b[0-9a-f]{7,40}\b/g, "").replace(/\s+/g, " ").trim();
    if (!line) continue;
    line = line[0].toUpperCase() + line.slice(1);
    if (!/[.!?]$/.test(line)) line += ".";
    groups.get(hit[0]).push(`- ${line}`);
  }
  const parts = [...groups].filter(([, l]) => l.length).map(([name, l]) => `**${name}**\n\n${l.join("\n")}`);
  return parts.length ? parts.join("\n\n") : "- Maintenance release.";
}

/** Returns { changelog, body }: the new changelog text and this version's section body. */
export function changelogFor(text, version, subjects) {
  const head = /^## (.*)$/m.exec(text);
  if (head && /^Unreleased\b/i.test(head[1])) {
    const start = head.index + head[0].length;
    const next = text.indexOf("\n## ", start);
    const body = text.slice(start, next === -1 ? undefined : next).trim();
    return { changelog: `${text.slice(0, head.index)}## ${version}${text.slice(start)}`, body };
  }
  const body = linesFromSubjects(subjects);
  const at = head ? head.index : text.length;
  return { changelog: `${text.slice(0, at)}## ${version}\n\n${body}\n\n${text.slice(at)}`, body };
}

/** The release page: the changelog section with its bold group lines as headings. */
export function releaseNote(version, body) {
  return `# agentnet ${version}\n\n${body.replace(/^\*\*(.+)\*\*$/gm, "## $1")}\n`;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const [version, since] = process.argv.slice(2);
  if (!version || !since) { console.error("usage: release-notes.mjs <x.y.z> <last tag>"); process.exit(1); }
  const subjects = execFileSync("git", ["-C", root, "log", "--no-merges", "--format=%s", `${since}..HEAD`], { encoding: "utf8" }).split("\n").filter(Boolean);
  const file = join(root, "CHANGELOG.md");
  const { changelog, body } = changelogFor(readFileSync(file, "utf8"), version, subjects);
  writeFileSync(file, changelog);
  const note = join(root, "docs", "releases", `${version}.md`);
  if (!existsSync(note)) writeFileSync(note, releaseNote(version, body));
  console.log(`notes: CHANGELOG.md ## ${version}, docs/releases/${version}.md (${body.split("\n").filter((l) => l.startsWith("- ")).length} lines)`);
}
