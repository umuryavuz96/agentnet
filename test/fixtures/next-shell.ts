// Background shell jobs for checking their cards on a throwaway server (docs/desktop-next/README.md, "Test server").
// It makes one agent with three jobs: one whose session ended without a word (stopped), one that finished (exit 0) and
// one that prints a line a second (running). It writes the transcript records and output files in the shape Claude Code
// writes them, and keeps printing until it is stopped. All names and texts are invented.
//
//   env -i PATH="$PATH" HOME=$T AGENTNET_HOME=$T/data AGENTNET_URL=http://127.0.0.1:<port> CLAUDE_CODE_TMPDIR=$T/tmp bun run test/fixtures/next-shell.ts
//
// The server needs the same CLAUDE_CODE_TMPDIR. SHELL_AGENT names the agent (default "tidewatch"), SHELL_EVERY_MS the pace.
import { appendFileSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const AGENT = process.env.SHELL_AGENT ?? "tidewatch", SESSION = `${AGENT}-session`, EVERY = Number(process.env.SHELL_EVERY_MS) || 1000;
const home = process.env.HOME ?? "", data = process.env.AGENTNET_HOME ?? "", base = process.env.AGENTNET_URL ?? "", tmp = process.env.CLAUDE_CODE_TMPDIR ?? "";
// never the live server: a scratch HOME, the data and Claude's temp folder inside it, a loopback address that is not the default port
const scratch = !!home && /^(\/private)?\/(tmp|var\/folders)\//.test(realpathSync(home));
if (!scratch || !data.startsWith(home + "/") || !tmp.startsWith(home + "/") || !/^http:\/\/127\.0\.0\.1:(?!3096\b)\d+$/.test(base)) {
  console.error("refused: run it with a temp HOME, AGENTNET_HOME and CLAUDE_CODE_TMPDIR inside it and AGENTNET_URL of the test server");
  process.exit(1);
}

async function call<T>(token: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${base}/api/v1/agentnet${path}`, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}

const work = join(home, "work", AGENT);
mkdirSync(work, { recursive: true });
const root = readFileSync(join(data, "run", "root.token"), "utf8").trim();
const made = await call<{ token_file: string }>(root, "/spawn", { kind: "member", name: AGENT, project: work, goal: "Keep the tide table page served" });
const token = readFileSync(made.token_file, "utf8").trim();

const slug = work.replace(/[^a-zA-Z0-9]/g, "-");
const dir = join(home, ".claude", "projects", slug), tasks = join(tmp, `claude-${process.getuid!()}`, slug, SESSION, "tasks");
mkdirSync(dir, { recursive: true }); mkdirSync(tasks, { recursive: true });
const file = join(dir, `${SESSION}.jsonl`);
let n = 0;
const row = (type: "user" | "assistant", content: unknown, at: number, extra: object = {}) =>
  appendFileSync(file, JSON.stringify({ type, uuid: `sh-${Date.now().toString(36)}-${++n}`, timestamp: new Date(at).toISOString(), message: { role: type, content }, ...extra }) + "\n");

/** A Bash call with run_in_background: the call, its record, the output file and the card's row. */
async function start(id: string, command: string, label: string, at: number, text: string) {
  const output = join(tasks, `${id}.output`), use = `toolu_sh_${id}`;
  writeFileSync(output, text);
  row("assistant", [{ type: "tool_use", id: use, name: "Bash", input: { command, description: label, run_in_background: true } }], at);
  row("user", [{ type: "tool_result", tool_use_id: use, content: `Command running in background with ID: ${id}. Output is being written to: ${output}. You will be notified when it completes.` }], at, { toolUseResult: { backgroundTaskId: id } });
  await call(token, "/bg", { items: [{ id: `bg:${id}`, kind: "shell", label, state: "running", startedAt: at }] });
  return output;
}

const now = Date.now();
row("user", "Serve the tide table, build it, and tell me when it is up.", now - 10 * 60_000, { origin: { kind: "plugin", name: "agentnet", asUser: true } });
row("assistant", [{ type: "text", text: "I start the old preview first." }], now - 9 * 60_000);

// stopped: the session that started it is replaced by a new process, and no notification ever comes
await call(token, "/hello", { session: SESSION, pid: 41_001, version: "fixture", caps: ["owner-chat"] });
const old = await start("bshold", "bun run preview --port 3407", "Run the old preview on port 3407", now - 8 * 60_000,
  "$ bun run preview --port 3407\nlistening on http://127.0.0.1:3407\nGET /tides 200 4 ms\nGET /tides.css 200 1 ms\n");
utimesSync(old, new Date(now - 7 * 60_000), new Date(now - 7 * 60_000));
await call(token, "/hello", { session: SESSION, pid: 41_002, version: "fixture", caps: ["owner-chat"] });

// done: it ran to its end and said so
const long = `a very long line: ${"harbour ".repeat(40)}end`;
const built = now - 58_000; // under two minutes old: an older finished row leaves with the next background event
await start("bshbuild", "bun run build", "Build the tide table page", built - 42_000,
  ["$ bun run build", ...Array.from({ length: 30 }, (_, i) => `compiled tide-${String(i + 1).padStart(2, "0")}.vue`), long, "\x1b[32m✓\x1b[0m built in 4.2s", ""].join("\n"));
row("user", `<task-notification>\n<task-id>bshbuild</task-id>\n<status>completed</status>\n<summary>Background command "Build the tide table page" completed (exit code 0)</summary>\n</task-notification>`, built, { origin: { kind: "task-notification" } });
await call(token, "/bg", { items: [{ id: "bg:bshbuild", kind: "shell", state: "done", endedAt: built }] });

// running: one line a second
const live = await start("bshserve", "bun run serve --port 3418", "Run the tide table server", now - 65_000, "$ bun run serve --port 3418\n");
row("assistant", [{ type: "text", text: "The build passed. The server is running." }], Date.now());
await call(token, "/events", { events: [{ type: "TurnStarted", data: { turn: "sh-turn" } }] });
console.log(`ready: open ${base}/#/next/agents?chat=${AGENT}`);

let tick = 0;
setInterval(() => {
  tick++;
  appendFileSync(live, `\x1b[2m${new Date().toTimeString().slice(0, 8)}\x1b[0m tick ${tick} GET /tides 200 ${1 + (tick % 7)} ms\n`);
}, EVERY);
