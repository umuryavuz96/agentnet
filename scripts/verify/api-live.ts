// A scratch end-to-end of the api adapter (move 8): a scratch agentnet server, a stub OpenAI-compatible endpoint, an api agent
// spawned with boss X. X sends it a message; the stub answers with a send tool call to X; X gets the message. Then the agent is
// restarted (and the server too) and it answers again. No real API call and no key: the endpoint is the stub below.
//
//   bun scripts/verify/api-live.ts            (makes its own scratch AGENTNET_HOME; refuses the live home)
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const repo = join(import.meta.dir, "..", "..");
const home = mkdtempSync(join(tmpdir(), "an-api-home-"));
if (home.startsWith(join(homedir(), ".local/share/agentnet"))) throw new Error("refused: live home");
const say = (k: string, v: unknown) => console.log(`${k.padEnd(14)} ${typeof v === "string" ? v : JSON.stringify(v)}`);

// the stub endpoint: a user turn gets a send tool call to boss-x, a tool result gets plain text
let calls = 0, failWith: number | null = null; // failWith: the status the next answers give (a failed endpoint round)
const stub = Bun.serve({ port: 0, async fetch(req) {
  const b = await req.json() as { model: string; messages: { role: string; content: string | null }[] };
  calls++;
  if (failWith) return new Response(`stub failure ${failWith}`, { status: failWith });
  const last = b.messages.at(-1)!, n = b.messages.filter((m) => m.role === "user").length;
  const message = last.role === "tool" ? { role: "assistant", content: `told boss-x (turn ${n})` }
    : { role: "assistant", content: null, tool_calls: [{ id: `call-${calls}`, type: "function", function: { name: "send", arguments: JSON.stringify({ to: "boss-x", subject: `pong ${n}`, body: `pong ${n}, history ${b.messages.length} messages` }) } }] };
  return Response.json({ id: `stub-${calls}`, model: b.model, choices: [{ index: 0, message, finish_reason: last.role === "tool" ? "stop" : "tool_calls" }], usage: { prompt_tokens: 1000, completion_tokens: 50 } });
} });
mkdirSync(join(home, "config"), { recursive: true });
writeFileSync(join(home, "config", "runtimes.json"), JSON.stringify({ api: { baseUrl: `http://127.0.0.1:${stub.port}/v1`, keyEnv: "SCRATCH_STUB_KEY", maxTurns: 4, models: [{ id: "stub-model-1", match: "stub-model-1", label: "Stub 1", family: "stub", in: 3, out: 15, window: 128000 }] } }));
say("home", home); say("stub", `http://127.0.0.1:${stub.port}/v1`);

const port = 20000 + (process.pid % 20000), url = `http://127.0.0.1:${port}/api/v1/agentnet`;
const env = { ...process.env, AGENTNET_HOME: home, AGENTNET_PORT: String(port), AGENTNET_HOST: "127.0.0.1", AGENTNET_LOOPBACK_ROOT: "on", AGENTNET_PANEL_LOGIN: "off", AGENTNET_TMUX_SOCKET_PREFIX: `scratch-${process.pid}-`, AGENTNET_URL: url, AGENTNET_HOMES: mkdtempSync(join("/tmp", "an-api-homes-")) };
let server = Bun.spawn(["bun", "src/server.ts"], { cwd: repo, env, stdout: "ignore", stderr: "ignore" });
const up = async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(`${url}/agents`)).status < 500) return; } catch { /* not yet */ } await Bun.sleep(200); } throw new Error("server did not start"); };
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(url + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any = t; try { j = JSON.parse(t); } catch { /* text */ } return { status: r.status, j };
};
const until = async (what: string, f: () => Promise<boolean>, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(200)) if (await f()) return; throw new Error(`timeout: ${what}`); };
const row = async () => ((await call("GET", "/agents?all=1")).j.agents as any[]).find((a) => a.name === "api-dev");
const noTmux = () => { const t = Bun.spawnSync(["tmux", "-L", `${env.AGENTNET_TMUX_SOCKET_PREFIX}api-dev`, "has-session", "-t", "=agentnet-api-dev"]); const d = Bun.spawnSync(["bun", "-e", `import { inAgentd } from "./src/agentd/host"; console.log(inAgentd("agentnet-api-dev"))`], { cwd: repo, env }); return t.exitCode !== 0 && d.stdout.toString().trim() === "false"; };
let failed = 0; const check = (k: string, ok: boolean, v: unknown) => { if (!ok) failed++; say(`${ok ? "PASS" : "FAIL"} ${k}`, v); };

try {
  await up(); say("server", url);
  // boss X: a registered agent with a token (no process)
  const boss = await call("POST", "/spawn", { name: "boss-x", job: "scratch boss", goal: "scratch boss", boss: "root", orphan: true });
  say("boss spawn", { status: boss.status, detail: boss.j.detail ?? null }); const bossTok = readFileSync(boss.j.token_file, "utf8").trim();
  await call("POST", "/hello", { session: "boss-sess" }, bossTok);
  const api = await call("POST", "/spawn", { name: "api-dev", job: "scratch api agent", goal: "answer boss-x", boss: "boss-x", provider: "api", model: "stub-model-1" });
  say("api spawn", { status: api.status, provider: "api", state: api.j.state, error: api.j.detail ?? null });
  await until("api-dev live", async () => (await row())?.life === "live");

  const round = async (n: number) => {
    const before = calls;
    const sent = await call("POST", "/send", { to: "api-dev", subject: `ping ${n}`, body: `ping ${n}`, kind: "task" }, bossTok);
    say(`X sends ${n}`, sent.status);
    let got: any = null;
    await until(`pong ${n} at boss-x`, async () => { const ib = await call("POST", "/inbox", { peek: true, limit: 20 }, bossTok); got = (ib.j.messages ?? []).find((m: any) => m.subject === `pong ${n}`); return !!got; });
    check(`X got pong ${n}`, got?.from === "api-dev", { from: got?.from, body: got?.body });
    await until("idle", async () => (await row())?.state === "idle");
    const r = await row(), full = (await call("GET", `/agents/api-dev`)).j;
    const agent = full.agent ?? full;
    check(`row ${n}`, r.state === "idle" && agent.lastTool?.tool === "send", { provider: r.provider, state: r.state, lastTool: agent.lastTool?.tool, cost: r.cost, stubCalls: calls - before });
    check(`no tmux ${n}`, noTmux(), "tmux has-session: no session; agentd: no session");
  };
  await round(1);
  const usage = (await call("GET", "/usage")).j;
  const mine = (usage.agents ?? []).find((a: any) => a.agent === "api-dev");
  check("usage", (mine?.weekly?.input ?? 0) === 2000 && (mine?.weekly?.output ?? 0) === 100, mine?.weekly ?? usage);

  // a 500 from the endpoint: the agent row shows an api-turn need with the status; the next good round clears it (move 8 rework)
  const needOf = async () => { const j = (await call("GET", "/agents/api-dev")).j; return ((j.agent ?? j).needs ?? []).find((x: any) => x.kind === "api-turn") ?? null; };
  failWith = 500;
  const bad = await call("POST", "/send", { to: "api-dev", subject: "ping fail", body: "ping fail", kind: "task" }, bossTok);
  say("X sends fail", bad.status);
  await until("api-turn need on the row", async () => !!(await needOf()));
  const need = await needOf();
  check("need after 500", need?.why === "The endpoint failed in the last turn: endpoint 500.", need);
  check("no key in the need", !JSON.stringify(need).includes("Bearer"), need?.why ?? null);
  failWith = null;
  await round(3); // the stub counts user messages: the failed one counts, so the next good round is pong 3
  check("need cleared by the good round", (await needOf()) === null, (await needOf()) ?? "none");

  const rs = await call("POST", "/agents/api-dev/restart", {});
  say("restart", { status: rs.status, body: rs.j });
  await Bun.sleep(1500);
  await round(4);

  server.kill(); await server.exited; server = Bun.spawn(["bun", "src/server.ts"], { cwd: repo, env, stdout: "ignore", stderr: "ignore" });
  await up(); say("server", "restarted");
  await until("api-dev live after server restart", async () => (await row())?.life === "live");
  await round(5);
} catch (e) { failed++; say("ERROR", (e as Error).message); }
finally { server.kill(); stub.stop(true); }
say("result", failed ? `FAIL ${failed}` : "PASS all");
process.exit(failed ? 1 : 0);
