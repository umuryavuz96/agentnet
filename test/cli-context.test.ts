// `agentnet context` and `agentnet goal new` (src/cli.ts): the CLI sends the agent's own token, asks for the text form of one
// part of a goal, files features and designs back, and prints the server's refusal on stderr.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeServer, json } from "./fake";

const REPO = resolve(import.meta.dir, "..");
const t = mkdtempSync(join(tmpdir(), "an-cli-ctx-")), tokenFile = join(t, "token"); writeFileSync(tokenFile, "AGENT-TOKEN");
const s = fakeServer({
  "GET /api/v1/agentnet/context": (req) => { const q = new URL(req.url).searchParams; return q.get("goal") === "G9" ? new Response(JSON.stringify({ detail: "no goal G9" }), { status: 404 }) : new Response(`TEXT goal=${q.get("goal")} part=${q.get("part")} format=${q.get("format")}`); },
  "POST /api/v1/agentnet/context/add": (_r, b) => json({ goal: 504, kind: (b as { kind: string }).kind, id: 1, path: null }, 201),
  "POST /api/v1/agentnet/goals": () => json({ goal: 77, text: "x" }, 201),
  "POST /api/v1/agentnet/goals/77/msgs": (_r, b) => json({ goal: 77, attached: (b as { ids: string[] }).ids }),
  "POST /api/v1/agentnet/goals/77/title": (_r, b) => json({ goal: 77, title: (b as { title: string }).title }),
});
afterAll(() => s.stop());
const run = async (...args: string[]) => {
  const p = Bun.spawn([join(REPO, "bin", "agentnet"), ...args], { env: { ...process.env, AGENTNET_URL: `${s.url}/api/v1/agentnet`, AGENTNET_TOKEN_FILE: tokenFile }, stdout: "pipe", stderr: "pipe" });
  return { out: await new Response(p.stdout).text(), err: await new Response(p.stderr).text(), code: await p.exited };
};

test("context: one part of a goal as text, with the agent's own token", async () => {
  const r = await run("context", "G504", "owner");
  expect(r.code).toBe(0); expect(r.out).toContain("TEXT goal=G504 part=owner format=text");
  expect(s.calls.at(-1)!.headers.authorization).toBe("Bearer AGENT-TOKEN");
  expect((await run("context")).out).toContain("goal=null part=null"); // own job, the index
  expect((await run("context", "nope")).code).toBe(2);
  const bad = await run("context", "G9"); expect(bad.code).toBe(1); expect(bad.err).toContain("no goal G9");
});
test("context add and goal new", async () => {
  const f = await run("context", "add", "feature", "a saved prompt has fill-in chips 504");
  expect(f.code).toBe(0); expect(f.out).toContain("filed feature on G504");
  expect(s.calls.at(-1)!.body).toEqual({ kind: "feature", text: "a saved prompt has fill-in chips 504" });
  expect((await run("goal", "new", "clean up the old test folders")).out.trim()).toBe("G77");
  expect((await run("goal", "new")).code).toBe(2);
  const t = await run("goal", "title", "G77", "Goals", "as", "work", "rows");
  expect(t.code).toBe(0); expect(t.out.trim()).toBe("G77: Goals as work rows");
  expect(s.calls.at(-1)!.body).toEqual({ title: "Goals as work rows" });
  expect((await run("goal", "title", "G77")).code).toBe(2);
  expect((await run("goal", "title", "nope", "x")).code).toBe(2);
  expect((await run("goal", "new", "Goal rows", "--msg", "12114,12116")).out.trim()).toBe("G77");
  expect(s.calls.at(-1)!.body).toEqual({ text: "Goal rows", msgs: ["12114", "12116"] });
  const m = await run("goal", "msg", "G77", "12114,12116", "12118");
  expect(m.code).toBe(0); expect(m.out.trim()).toBe("G77: attached 12114, 12116, 12118");
  expect(s.calls.at(-1)!.body).toEqual({ ids: ["12114", "12116", "12118"] });
  expect((await run("goal", "msg", "G77")).code).toBe(2);
});
