// G539: the local layer. $AGENTNET_HOME/local/*.md adds machine-only text to an agent's instructions file (spawn) and to a
// session's start note (plugin). No dir or no matching file: nothing changes.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";
import { localText, parseLocal, type LocalWho } from "../plugin/claude/hooks/locallayer";

const REPO = resolve(import.meta.dir, "..");
const servers: { stop(): void }[] = [];
afterAll(() => servers.forEach((s) => s.stop()));
const HEAD = "# Local setup (this machine only)";
const spawnWith = async (files: Record<string, string> | null, spawned: Record<string, unknown> = {}) => {
  const t = mkdtempSync(join(tmpdir(), "an-local-")), bin = join(t, "bin"); mkdirSync(bin);
  for (const n of ["tmux", "claude"]) { writeFileSync(join(bin, n), "#!/bin/sh\n"); chmodSync(join(bin, n), 0o755); }
  if (files) { mkdirSync(join(t, "data", "local"), { recursive: true }); for (const [n, x] of Object.entries(files)) writeFileSync(join(t, "data", "local", n), x); }
  const s = fakeServer({ "POST /api/v1/agentnet/spawn": () => json({ token_file: join(t, "t-4.token"), agent: "t-4#1", state: "starting", ...spawned }, 201) });
  servers.push(s);
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: t, AGENTNET_HOME: join(t, "data"), ARSENAL_DIR: t, TMPDIR: t, AGENTNET_URL: `${s.url}/api/v1/agentnet` };
  const p = Bun.spawn([join(REPO, "scripts", "spawn-agent.sh"), "t-4", "--project", REPO, "--print-boot", "--job", "J"], { env, cwd: REPO, stdout: "pipe", stderr: "pipe" });
  const code = await p.exited, soul = join(t, "data", "run", "souls", "agentnet-t-4.md");
  return { code, text: existsSync(soul) ? readFileSync(soul, "utf8") : "" };
};

describe("spawn-agent.sh", () => {
  test("a local file's text is in the instructions file, under the heading, after the manual rule", async () => {
    const r = await spawnWith({ "10-a.md": "ALPHA7 rule\n", "20-b.md": "BETA8 rule\n" });
    expect(r.code).toBe(0);
    expect(r.text).toContain(HEAD);
    expect(r.text.indexOf("ALPHA7")).toBeLessThan(r.text.indexOf("BETA8")); // name order
    expect(r.text.indexOf("ALPHA7")).toBeGreaterThan(r.text.indexOf("read ")); // after the house rules
    expect(r.text).not.toContain("10-a.md");
  });
  test("roles: limits a file; a file with no list goes to everyone", async () => {
    const files = { "10-all.md": "ALLWORD1", "20-lead.md": "---\nroles: [lead]\n---\nLEADWORD2", "30-be.md": "---\nroles: backend, ops\n---\nBEWORD3", "40-br.md": "---\nbrains: [generalist]\n---\nBRAINWORD4" };
    const w = await spawnWith(files, { brain: "generalist", brain_text: "BRAIN" });
    expect(w.text).toContain("ALLWORD1"); expect(w.text).toContain("BRAINWORD4");
    expect(w.text).not.toContain("LEADWORD2"); expect(w.text).not.toContain("BEWORD3");
    expect(w.text).not.toContain("roles:"); // the frontmatter is not shown
  });
  test("no local dir, an empty dir, or no match: the instructions file is the same as before", async () => {
    const none = await spawnWith(null), empty = await spawnWith({}), nomatch = await spawnWith({ "10-x.md": "---\nroles: [lead]\n---\nX" });
    expect(none.text).not.toContain("Local setup");
    expect(empty.text).toBe(none.text); expect(nomatch.text).toBe(none.text);
  });
});

describe("plugin: localText", () => {
  const who = (o: Partial<LocalWho> = {}): LocalWho => ({ kind: "director", roles: [], brains: [], ...o });
  test("parseLocal reads roles and brains lists in both forms and strips the frontmatter", () => {
    const p = parseLocal("---\nroles: [a, b]\nbrains: x, y\n---\nBODY\n");
    expect(p).toEqual({ roles: ["a", "b"], brains: ["x", "y"], body: "BODY" });
    expect(parseLocal("plain").body).toBe("plain");
  });
  test("localText keeps name order, filters by role, and is empty with no files", () => {
    const f = [{ name: "20-b.md", text: "BB" }, { name: "10-a.md", text: "AA" }, { name: "30-l.md", text: "---\nroles: [lead]\n---\nLL" }, { name: "x.txt", text: "NO" }];
    const t = localText(f, who());
    expect(t.startsWith(HEAD)).toBe(true); expect(t.indexOf("AA")).toBeLessThan(t.indexOf("BB"));
    expect(t).not.toContain("LL"); expect(t).not.toContain("NO");
    expect(localText(f, who({ kind: "lead" }))).toContain("LL");
    expect(localText([], who())).toBe("");
  });
  test("a brains: file is skipped when the session has no brain", () => {
    expect(localText([{ name: "1.md", text: "---\nbrains: [g]\n---\nGG" }], who())).toBe("");
  });
});
