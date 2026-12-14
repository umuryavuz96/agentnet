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
  const asked = /#(\d+) \[/.exec(b.messages.filter((m) => m.role === "user").at(-1)?.content ?? "")?.[1]; // the id of the task message: an answer with reply_to closes the ask, so the agent may sleep
  const call = (name: string, args: unknown) => ({ role: "assistant", content: null, tool_calls: [{ id: `${name}-${calls}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] });
  // a user turn: read the inbox (marks the unread mail read, so the agent may sleep later), then send, then a plain answer
  const message = last.role !== "tool" ? call("inbox", { limit: 20 })
    : String((last as { tool_call_id?: string }).tool_call_id).startsWith("inbox-") ? call("send", { to: "boss-x", subject: `pong ${n}`, ...(asked ? { reply_to: Number(asked) } : {}), body: `pong ${n}, history ${b.messages.length} messages` })
    : { role: "assistant", content: `told boss-x (turn ${n})` };
  return Response.json({ id: `stub-${calls}`, model: b.model, choices: [{ index: 0, message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 50 } });
} });
mkdirSync(join(home, "config"), { recursive: true });
mkdirSync(join(home, "agents-empty"), { recursive: true });
writeFileSync(join(home, "config", "runtimes.json"), JSON.stringify({ api: { baseUrl: `http://127.0.0.1:${stub.port}/v1`, keyEnv: "SCRATCH_STUB_KEY", maxTurns: 4, models: [{ id: "stub-model-1", match: "stub-model-1", label: "Stub 1", family: "stub", in: 3, out: 15, window: 128000 }] } }));
say("home", home); say("stub", `http://127.0.0.1:${stub.port}/v1`);

const port = 20000 + (process.pid % 20000), url = `http://127.0.0.1:${port}/api/v1/agentnet`;
const env = { ...process.env, AGENTNET_HOME: home, AGENTNET_AGENTS_DIR: join(home, "agents-empty") /* an empty scratch folder: the run never reads the real ~/.agents/types */, AGENTNET_PORT: String(port), AGENTNET_HOST: "127.0.0.1", AGENTNET_LOOPBACK_ROOT: "on", AGENTNET_PANEL_LOGIN: "off", AGENTNET_TMUX_SOCKET_PREFIX: `scratch-${process.pid}-`, AGENTNET_URL: url, AGENTNET_HOMES: join(home, "homes") /* inside the scratch home: sleep only touches rows whose token file is in its home (inHome) */ };
let server = Bun.spawn(["bun", "src/server.ts"], { cwd: repo, env, stdout: "ignore", stderr: "ignore" });
const up = async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(`${url}/agents`)).status < 500) return; } catch { /* not yet */ } await Bun.sleep(200); } throw new Error("server did not start"); };
const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const r = await fetch(url + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j: any = t; try { j = JSON.parse(t); } catch { /* text */ } return { status: r.status, j };
};
const until = async (what: string, f: () => Promise<boolean>, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(200)) if (await f()) return; throw new Error(`timeout: ${what}`); };
const row = async () => ((await call("GET", "/agents?all=1")).j.agents as any[]).find((a) => a.name === "api-dev");
const agentOf = async () => { const j = (await call("GET", "/agents/api-dev")).j; return j.agent ?? j; };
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
  check("usage", (mine?.weekly?.input ?? 0) === 3000 && (mine?.weekly?.output ?? 0) === 150, mine?.weekly ?? usage);

  // a 500 from the endpoint: the agent row shows an api-turn need with the status; the next good round clears it (move 8 rework)
  const needOf = async () => { const j = (await call("GET", "/agents/api-dev")).j; return ((j.agent ?? j).needs ?? []).find((x: any) => x.kind === "api-turn") ?? null; };
  failWith = 500;
  const bad = await call("POST", "/send", { to: "api-dev", subject: "ping fail", body: "ping fail", kind: "info" }, bossTok);
  say("X sends fail", bad.status);
  await until("api-turn need on the row", async () => !!(await needOf()));
  const need = await needOf();
  check("need after 500", need?.why === "The endpoint failed in the last turn: endpoint 500.", need);
  check("no key in the need", !JSON.stringify(need).includes("Bearer"), need?.why ?? null);
  failWith = null;
  await round(3); // the stub counts user messages: the failed one counts, so the next good round is pong 3
  check("need cleared by the good round", (await needOf()) === null, (await needOf()) ?? "none");

  // sleep: the server's own tick stops the idle loop (config/sleep.json); the row shows asleep. A message wakes it, the history is
  // replayed (the stub shows the message count it gets) and it answers.
  const sleepCfg = join(home, "config", "sleep.json");
  writeFileSync(sleepCfg, JSON.stringify({ idle_min: 0.02 }));
  await until("api-dev asleep", async () => !!(await agentOf()).asleepAt, 40000).catch(async (e) => { const a = await agentOf(); say("not asleep", { state: a.state, turn: a.turn ?? null, waitingOn: a.waitingOn ?? null, jobs: a.jobs?.map((j: any) => ({ closedAt: j.closedAt, steps: j.steps?.map((x: any) => x.status) })), asks: a.asks ?? null, sleep: a.sleep ?? null, keys: Object.keys(a).join(",") }); throw e; });
  writeFileSync(sleepCfg, JSON.stringify({ idle_min: 0 })); // sleep off again: the rounds below must not race the tick
  const slept = await agentOf();
  check("sleep: row asleep, no pid", slept.state === "idle" && slept.pid == null && slept.life === "live", { state: slept.state, life: slept.life, pid: slept.pid ?? null });
  check("sleep: no tmux", noTmux(), "no session");
  await round(4); // the stub counts the user messages in the history it gets: 3 before, so pong 4 proves the history was replayed
  const woke = await agentOf();
  check("wake: awake, idle, history replayed", woke.state === "idle" && !woke.asleepAt && woke.life === "live", { state: woke.state, asleepAt: woke.asleepAt ?? null });
  check("wake: no tmux", noTmux(), "no session");

  // stop, then start: an owner's Stop ends the loop; Start brings it back with no launch record; the next message is answered
  const st = await call("POST", "/agents/api-dev/desired", { state: "stopped" });
  check("stop: accepted, asleep, no pid", st.status === 200 && !!(await agentOf()).asleepAt && (await agentOf()).pid == null, { status: st.status });
  const go = await call("POST", "/agents/api-dev/desired", { state: "running" });
  check("start: accepted with no launch record", go.status === 202, { status: go.status, body: go.j });
  await until("api-dev awake after start", async () => !(await agentOf()).asleepAt);
  await round(5); // pong 5 after stop and start: the history was replayed
  check("start: no tmux", noTmux(), "no session");

  const rs = await call("POST", "/agents/api-dev/restart", {});
  say("restart", { status: rs.status, body: rs.j });
  await Bun.sleep(1500);
  await round(6);

  server.kill(); await server.exited; server = Bun.spawn(["bun", "src/server.ts"], { cwd: repo, env, stdout: "ignore", stderr: "ignore" });
  await up(); say("server", "restarted");
  await until("api-dev live after server restart", async () => (await row())?.life === "live");
  await round(7);
} catch (e) { failed++; say("ERROR", (e as Error).message); }
finally { server.kill(); stub.stop(true); }
say("result", failed ? `FAIL ${failed}` : "PASS all");
process.exit(failed ? 1 : 0);
