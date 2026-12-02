// A hook configured in the user's settings shows on the map card from the first moment, for a session agentnet did not start
// (no pid, no project): the stream names the hook from the settings, not from a process.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchAsRoot } from "../../test/helpers";

const tmp = mkdtempSync(join(tmpdir(), "an-hooklive-"));
const ENV = ["AGENTNET_HOME", "HOME", "TMUX", "CLAUDE_SETTINGS_FILE"], old: Record<string, string | undefined> = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));
afterAll(() => { for (const k of ENV) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } });
process.env.AGENTNET_HOME = join(tmp, "agentnet"); process.env.HOME = join(tmp, "home"); delete process.env.TMUX;
mkdirSync(join(process.env.HOME, ".claude"), { recursive: true });
writeFileSync(join(process.env.HOME, ".claude", "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "sleep 6; echo slow-probe-ok", timeout: 10 }] }] } }));
process.env.CLAUDE_SETTINGS_FILE = join(tmp, "base.json"); writeFileSync(process.env.CLAUDE_SETTINGS_FILE, "{}");
const { Database } = await import("bun:sqlite"); const { useDatabase } = await import("../core/db"); useDatabase(new Database(":memory:")); (await import("./store"))._reset();
const { buildApp, makeFetch } = await import("../server");
const { setActivity, clearActivity } = await import("./activity");

test("hooks-live names the configured PreToolUse hook at once for a pid-less session,", async () => {
  const f = await fetchAsRoot(makeFetch(buildApp()));
  setActivity("probe", "b1", 1, [{ id: "hook:1", kind: "hook", event: "PreToolUse", tool: "Bash", since: Date.now() }]);
  const res = await f(new Request("http://x/v1/panel/hooks-live"));
  const reader = res.body!.getReader(), dec = new TextDecoder();
  let text = ""; const t0 = Date.now();
  while (!/event: hooks[\s\S]*\n\n/.test(text) && Date.now() - t0 < 3000) { const r = await reader.read(); if (r.done) break; text += dec.decode(r.value); }
  await reader.cancel();
  const data = JSON.parse(/data: (.*)/.exec(text)![1]!) as { agents: Record<string, { live?: { names: string[]; event: string } }> };
  expect(data.agents.probe?.live).toMatchObject({ event: "PreToolUse" });
  expect(data.agents.probe!.live!.names[0]).toMatch(/sleep|Custom hook/);
  clearActivity("probe");
});
