// A default install keeps its data in ~/.local/share/agentnet: what the director or an agent makes in its work folder there opens in the
// chat, and the rest of the data folder stays refused.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
const home = mkdtempSync(join(tmpdir(), "an-cfh-")), ROOT = join(home, ".local", "share", "agentnet"), was = process.env.AGENTNET_HOME;
mkdirSync(ROOT, { recursive: true }); process.env.AGENTNET_HOME = ROOT;
const { readChatFile } = await import("./chatFiles");
afterAll(() => { process.env.AGENTNET_HOME = was; rmSync(home, { recursive: true, force: true }); });
const put = (p: string, b: string | Uint8Array = "x") => { const f = join(ROOT, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, b); return f; };
const mp4 = new Uint8Array(64); mp4.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

test("a recording of the director and a file of an agent open, by full path and from their folder", () => {
  const v = put("director/recordings/fam/real/dry-run.mp4", mp4); put("agents/dev-1/work/notes.md");
  expect(readChatFile(join(ROOT, "director"), v)).toMatchObject({ kind: "video", size: 64, type: "video/mp4" });
  expect(readChatFile(home, v)?.kind).toBe("video");
  expect(readChatFile(join(ROOT, "director"), "recordings/fam/real/dry-run.mp4")?.kind).toBe("video");
  expect(readChatFile(join(ROOT, "agents/dev-1/work"), "notes.md")?.kind).toBe("text");
});
test("the rest of the data folder, secrets in a work folder and a link out of it stay refused", () => {
  for (const p of ["run/root.token.json", "accounts/main/login.json", "agents/dev-1/token.txt", "agents/dev-1/claude/settings.json", "config/env.conf", "director/.claude/settings.json", "director/.env", "director/a/key.pem", "directorx/a.md"]) {
    const f = put(p); for (const base of [home, ROOT, dirname(f)]) expect(readChatFile(base, f), p).toBeNull();
  }
  symlinkSync(join(ROOT, "run"), join(ROOT, "director", "out")); expect(readChatFile(home, join(ROOT, "director/out/root.token.json"))).toBeNull();
  expect(readChatFile(join(ROOT, "director"), "../run/root.token.json")).toBeNull();
});
