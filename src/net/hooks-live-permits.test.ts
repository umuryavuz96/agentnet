// AGENT-1002: the map's stream says which permission prompt waits for each agent, and says it again when it is answered.
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchAsRoot } from "../../test/helpers";

const tmp = mkdtempSync(join(tmpdir(), "an-permlive-"));
const ENV = ["AGENTNET_HOME", "HOME", "TMUX", "CLAUDE_SETTINGS_FILE"], old: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of ENV) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
process.env.AGENTNET_HOME = join(tmp, "agentnet"); process.env.HOME = join(tmp, "home"); delete process.env.TMUX;
process.env.CLAUDE_SETTINGS_FILE = join(tmp, "base.json"); writeFileSync(process.env.CLAUDE_SETTINGS_FILE, "{}");
const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../core/db"); useDatabase(new Database(":memory:")); (await import("./store"))._reset();
const { buildApp, makeFetch } = await import("../server");
const { addPermit, answerPermit, permitsReset } = await import("./permits");

test("hooks-live sends the oldest waiting prompt per agent, then drops it", async () => {
  const f = await fetchAsRoot(makeFetch(buildApp()));
  const first = addPermit("probe", { tool: "Bash", input: { command: "ls" } });
  addPermit("probe", { tool: "Bash", input: { command: "pwd" } });
  const res = await f(new Request("http://x/v1/panel/hooks-live"));
  const reader = res.body!.getReader(), dec = new TextDecoder();
  let text = "";
  const next = async (): Promise<{ agents: Record<string, { id: string }> }> => {
    const t0 = Date.now();
    for (;;) {
      const m = /event: permits\ndata: (.*)\n/.exec(text);
      if (m) { text = text.slice(m.index + m[0].length); return JSON.parse(m[1]!); }
      if (Date.now() - t0 > 3000) throw new Error("no permits event");
      const r = await reader.read(); text += dec.decode(r.value);
    }
  };
  expect((await next()).agents.probe!.id).toBe(first.id);
  answerPermit("probe", first.id, "yes");
  expect((await next()).agents.probe!.id).not.toBe(first.id);
  permitsReset();
  await reader.cancel();
});
