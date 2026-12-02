import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readChatFile } from "./chatFiles";
import { resolveChatFile, workFolders } from "./workFolders";

function fixture() {
  const out = mkdtempSync(join(tmpdir(), "work-folders-")), home = join(out, "home"), repo = join(home, "projects", "app"), tree = join(home, "projects", "app-wt");
  for (const d of [join(repo, "docs", "audits"), join(tree, "docs", "audits")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(home, "CLAUDE.md"), "home rules\n");
  writeFileSync(join(repo, "CLAUDE.md"), "repo rules\n");
  writeFileSync(join(repo, "docs", "audits", "audit.md"), "audit\n");
  writeFileSync(join(tree, "CLAUDE.md"), "worktree rules\n");
  const line = (cwd: string, command?: string) => JSON.stringify({ type: "assistant", cwd, message: { content: command ? [{ type: "tool_use", name: "Bash", input: { command } }] : [] } });
  const transcript = (lines: string[]) => { const p = join(out, `t${Math.random()}.jsonl`); writeFileSync(p, lines.join("\n") + "\n"); return p; };
  return { out, home, repo, tree, line, transcript };
}

describe("cause: one fixed base", () => {
  test("with the home as the only base the repo's docs path is not found and CLAUDE.md is the wrong file", () => {
    const f = fixture();
    expect(readChatFile(f.home, "docs/audits/audit.md")).toBeNull();
    expect(readChatFile(f.home, "CLAUDE.md")).toMatchObject({ text: "home rules" });
  });
});

describe("work folders from a transcript", () => {
  test("most recent first; cd targets count; project and home come last; missing folders and duplicates drop", () => {
    const f = fixture();
    const t = f.transcript([f.line(f.home), f.line(f.repo), f.line(f.repo, `cd ${f.tree} && ls`), f.line(join(f.out, "gone")), f.line(f.repo, "cd ~/nowhere")]);
    expect(workFolders(t, f.home, f.home)).toEqual([f.repo, f.tree, f.home]);
  });
  test("no transcript: project then home", () => {
    const f = fixture();
    expect(workFolders(null, f.repo, f.home)).toEqual([f.repo, f.home]);
  });
});

describe("resolving a path in a reply", () => {
  test("the two tokens from the report: both found in the repo the turn worked in, CLAUDE.md is the repo's", () => {
    const f = fixture();
    const folders = workFolders(f.transcript([f.line(f.home), f.line(f.repo)]), f.home, f.home);
    expect(resolveChatFile(folders, "docs/audits/audit.md")).toMatchObject({ base: f.repo, file: { text: "audit" } });
    expect(resolveChatFile(folders, "CLAUDE.md")).toMatchObject({ base: f.repo, file: { text: "repo rules" } });
  });
  test("a path that exists nowhere stays unresolved", () => {
    const f = fixture();
    expect(resolveChatFile(workFolders(null, f.repo, f.home), "docs/none.md")).toBeNull();
  });
  test("a bare name in two folders picks the most recent working folder", () => {
    const f = fixture();
    const later = workFolders(f.transcript([f.line(f.repo), f.line(f.tree)]), f.home, f.home);
    expect(resolveChatFile(later, "CLAUDE.md")).toMatchObject({ base: f.tree, file: { text: "worktree rules" } });
    const earlier = workFolders(f.transcript([f.line(f.tree), f.line(f.repo)]), f.home, f.home);
    expect(resolveChatFile(earlier, "CLAUDE.md")).toMatchObject({ base: f.repo });
  });
  test("an absolute path inside any work folder reads; one outside all is refused", () => {
    const f = fixture();
    const folders = workFolders(f.transcript([f.line(f.repo)]), null, f.home);
    expect(resolveChatFile(folders, join(f.repo, "CLAUDE.md"))).toMatchObject({ base: f.repo });
    expect(resolveChatFile(folders, join(f.out, "x.md"))).toBeNull();
  });
});
