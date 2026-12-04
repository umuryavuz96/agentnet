// A stand-in agent for checking the chat of the new screens on a throwaway server (docs/desktop-next/README.md, "Test
// server"). It makes one agent with a pending ask, a running background job and a thread with pictures, then plays its
// plugin: what the owner sends goes into its transcript. While it "works", sends wait; Stop or Send now ends the turn.
// It keeps running until it is stopped. All names and texts are invented.
//
//   env -i PATH="$PATH" HOME=$T AGENTNET_HOME=$T/data AGENTNET_URL=http://127.0.0.1:<port> bun run test/fixtures/next-chat.ts
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const AGENT = "lighthouse", SESSION = "fixture-session", REST_MS = 20_000;
const home = process.env.HOME ?? "", data = process.env.AGENTNET_HOME ?? "", base = process.env.AGENTNET_URL ?? "";
// never the live server: a scratch HOME, the data inside it, and a loopback address that is not the default port
const scratch = !!home && /^(\/private)?\/(tmp|var\/folders)\//.test(realpathSync(home)); // Bun's homedir() follows HOME: judge the path
if (!scratch || !data.startsWith(home + "/") || !/^http:\/\/127\.0\.0\.1:(?!3096\b)\d+$/.test(base)) {
  console.error("refused: run it with a temp HOME, AGENTNET_HOME inside it and AGENTNET_URL of the test server");
  process.exit(1);
}

async function call<T>(token: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base}/api/v1/agentnet${path}`, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

// ---------- one hook and a small routing config, so the Hooks and Routing pages have something to write ----------
const seed = (path: string, value: object) => {
  mkdirSync(join(path, ".."), { recursive: true });
  try { writeFileSync(path, JSON.stringify(value, null, 2), { flag: "wx" }); } catch { /* the server has one already: keep it */ }
};
const int = (value: number, min: number, max: number, description: string) => ({ value, type: "int", min, max, description });
seed(join(data, "claude", "base", "settings.json"), { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "echo harbour" }] }] } });
seed(join(data, "config", "model-routing.json"), { version: 1, points: { scope_step: int(1, 0, 5, "Points for each step of scope") }, usage: { modes: {
  careful: { below_h: { value: 1, type: "float", min: 0.1, max: 5, description: "Careful under this pace ratio H" } }, eco: { below_h: { value: 0.8, type: "float", min: 0.1, max: 5, description: "Eco under this pace ratio H" } }, reserve: { min_pct: int(95, 50, 99, "Stop heavy work here") } } } });

const work = join(home, "work", AGENT);
mkdirSync(work, { recursive: true });
const root = readFileSync(join(data, "run", "root.token"), "utf8").trim();
const made = await call<{ token_file: string }>(root, "/spawn", { kind: "member", name: AGENT, project: work, goal: "Check the harbour lights page" });
const token = readFileSync(made.token_file, "utf8").trim();

// ---------- pictures: one the agent reads and shows, one the owner pasted ----------
const png = join(import.meta.dir, "..", "..", "web", "src", "brand", "icon-512.png");
const shot = join(work, "lights.png"), pasted = join(data, "data", "chat-images", AGENT, "pasted.png");
mkdirSync(join(pasted, ".."), { recursive: true });
copyFileSync(png, shot); copyFileSync(png, pasted);

// ---------- the transcript, in the shape Claude Code writes ----------
const dir = join(home, ".claude", "projects", work.replace(/[^a-zA-Z0-9]/g, "-"));
mkdirSync(dir, { recursive: true });
const file = join(dir, `${SESSION}.jsonl`);
let n = 0, at = Date.now() - 2 * 60_000, step = 4_000; // the history is spread over time; live rows are not
const row = (type: "user" | "assistant", content: unknown, extra: object = {}) => {
  appendFileSync(file, JSON.stringify({ type, uuid: `fx-${Date.now().toString(36)}-${++n}`, timestamp: new Date(at).toISOString(), message: { role: type, content }, ...extra }) + "\n");
  at += step;
};
const owner = (text: string) => row("user", text, { origin: { kind: "plugin", name: "agentnet", asUser: true } });
const say = (text: string) => row("assistant", [{ type: "text", text }]);
const tool = (name: string, input: object, output: string) => {
  const id = `toolu_fx_${++n}`;
  row("assistant", [{ type: "tool_use", id, name, input }]);
  row("user", [{ type: "tool_result", tool_use_id: id, content: output }]);
};

owner(`Check the harbour lights page. Here is what I see:\n[image: ${pasted}]`);
say("I will look at the page and its styles first.");
tool("Grep", { pattern: "beacon", path: "src" }, "src/lights.ts:12\nsrc/lights.css:4");
tool("Read", { file_path: join(work, "lights.ts") }, "export const beacon = { period: 4 };");
tool("Bash", { command: "bun test lights", description: "Run the lights tests" }, "6 pass\n0 fail");
tool("Read", { file_path: shot }, "(picture)");
say(`The page renders. This is the picture I read:\n\n\`\`\`ui\n${JSON.stringify({ type: "image", src: shot, alt: "The harbour lights page", caption: "As it renders now" })}\n\`\`\``);
// a long prompt: it folds
owner(Array.from({ length: 24 }, (_, i) => `${i + 1}. Light ${i + 1} must blink on its own period.`).join("\n"));
say("Each light now reads its period from the table.");

step = 1;

// ---------- the agent: connected, working, with an ask and a running job ----------
const events = (type: string) => call(token, "/events", { events: [{ type, data: { turn: `fx-turn-${++n}` } }] });
await call(token, "/hello", { session: SESSION, pid: null, version: "fixture", caps: ["owner-chat", "owner-abort"] });
await events("TurnStarted");
await call(token, "/bg", { items: [{ id: "fx-build", kind: "shell", label: "Building the page", state: "running", startedAt: Date.now() }] });
await call(token, "/checks", { question: "Do the harbour lights blink on your screen?", detail: "Open the lights page and watch it for ten seconds.", options: [{ label: "Yes, they blink", tone: "good" }, { label: "No", tone: "bad" }, { label: "Not sure", tone: "neutral" }] });
console.log(`ready: open ${base}/#/next/agents?chat=${AGENT}`);

let busy = true, rest: ReturnType<typeof setTimeout> | undefined;
const held: string[] = [];
const deliver = (texts: string[]) => { for (const t of texts) { at = Date.now(); owner(t); say(`Received: ${t.split("\n")[0]}`); console.log(`delivered: ${t.split("\n")[0]}`); } };

for (;;) {
  const p = await call<{ messages: { id: number }[]; owner?: { text: string }[]; abort?: string }>(token, "/poll?wait=25");
  if (p.messages.length) await call(token, "/ack", { ids: p.messages.map((m) => m.id) });
  if (p.abort !== undefined) {
    console.log("turn ended by the owner");
    at = Date.now(); row("user", [{ type: "text", text: "[Request interrupted by user]" }]);
    await events("TurnEnded");
    busy = false;
    deliver(held.splice(0));
    clearTimeout(rest);
    rest = setTimeout(() => { busy = true; void events("TurnStarted"); console.log("working again"); }, REST_MS);
  }
  for (const o of p.owner ?? []) { if (busy) { held.push(o.text); console.log(`queued: ${o.text.split("\n")[0]}`); } else deliver([o.text]); }
}
