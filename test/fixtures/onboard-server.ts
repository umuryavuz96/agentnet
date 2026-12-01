// A throwaway server for the first open: a machine with nothing installed (docs/desktop-next/README.md, "Test server").
// Every installer is a stand-in (setupSeams.deps is replaced), so nothing is installed and no Terminal opens. `tmux` and
// `claude` are small scripts written into $T/bin, and this file plays the director's start on that stand-in screen, up to
// root's hello. All names and texts are invented.
//
//   T=$(mktemp -d /tmp/onboard.XXXXXX)
//   env -i HOME=$T AGENTNET_HOME=$T/data AGENTNET_PORT=3427 PATH="$T/bin:$(dirname "$(command -v bun)"):/usr/bin:/bin" \
//     AGENTNET_SWEEP=0 AGENTNET_AUTH_CHECK=0 AGENTNET_PANEL_LOGIN=off bun run test/fixtures/onboard-server.ts
//
// Control files in $T/ctl: `hold` pauses the installs, `hold-start` pauses the director start, `fail-<row>` makes that
// row fail, `fail-start` makes the start stop at a sign-in screen.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { RowId } from "../../src/net/setup";

const home = process.env.HOME ?? "", data = process.env.AGENTNET_HOME ?? "", port = Number(process.env.AGENTNET_PORT);
const bin = join(home, "bin"), ctl = join(home, "ctl"), screen = join(home, "screen");
// never the live server and never the real tools: a scratch HOME, the data inside it, its own port, its own bin first
const scratch = !!home && /^(\/private)?\/(tmp|var\/folders)\//.test(realpathSync(home));
if (!scratch || !data.startsWith(home + "/") || !port || port === 3096 || !process.env.PATH?.split(":").includes(bin)) {
  console.error("refused: run it with a temp HOME, AGENTNET_HOME inside it, AGENTNET_PORT (not 3096) and $HOME/bin on PATH");
  process.exit(1);
}

for (const d of [bin, ctl, screen]) mkdirSync(d, { recursive: true });
const tool = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
tool("claude", "exit 0");
tool("tmux", `d='${screen}'
case "$1" in
  new-session) : > "$d/pane"; touch "$d/session" ;;
  has-session) [ -f "$d/session" ] ;;
  capture-pane) [ -f "$d/session" ] && cat "$d/pane" ;;
  display-message) [ -f "$d/session" ] || exit 1; case "$*" in *pane_dead*) echo "0 " ;; *) echo 1 ;; esac ;;
  send-keys) case "$*" in *Enter*) touch "$d/enter" ;; esac ;;
  kill-session) rm -f "$d/session" "$d/pane" "$d/enter" ;;
  *) exit 0 ;;
esac`);
for (const t of ["tmux", "claude"]) if (Bun.which(t) !== join(bin, t)) { console.error(`refused: ${t} does not resolve to the stand-in`); process.exit(1); }

const { setupSeams } = await import("../../src/net/setup");
const { buildApp, makeFetch } = await import("../../src/server");
const { ROOT } = await import("../../src/core/config");

// ---------- the stand-in machine ----------
const have = new Set<RowId>();
const flag = (name: string) => existsSync(join(ctl, name));
const released = async (name: string) => { while (flag(name)) await Bun.sleep(100); };
const STEP_MS = 350;
const LINES: Record<RowId, { run: string[]; done: string; fail: string[] }> = {
  clt: { run: ["xcode-select: note: install requested for command line developer tools"], done: "", fail: ["xcode-select: error: the install request was refused"] },
  brew: { run: ["==> This script will install:", "/opt/homebrew/bin/brew", "==> Downloading and installing Homebrew...", "remote: Enumerating objects: 21934, done."], done: "==> Installation successful!", fail: ["curl: (28) Operation timed out", "Failed during: git fetch"] },
  tmux: { run: ["==> Fetching dependencies for tmux: libevent, ncurses and utf8proc", "==> Downloading https://ghcr.io/v2/homebrew/core/libevent/manifests/2.1.12", "==> Pouring libevent--2.1.12.arm64.bottle.tar.gz", "==> Downloading https://ghcr.io/v2/homebrew/core/tmux/manifests/3.5a", "==> Pouring tmux--3.5a.arm64.bottle.tar.gz"], done: "tmux 3.5a: 11 files, 1.2MB", fail: ['Error: Failed to download resource "tmux"', "curl: (28) Operation timed out after 30002 milliseconds"] },
  claude: { run: ["Setting up Claude Code...", "Downloading the native build", "Checking the download"], done: "Claude Code successfully installed!", fail: ["curl: (6) Could not resolve host: claude.ai"] },
  signin: { run: [], done: "", fail: [] },
};
async function play(id: RowId, say: (line: string) => void): Promise<number> {
  for (const l of LINES[id].run) { await Bun.sleep(STEP_MS); say(l); }
  if (id !== "clt") await released("hold");
  await Bun.sleep(STEP_MS);
  if (flag(`fail-${id}`)) { for (const l of LINES[id].fail) say(l); return 1; }
  if (LINES[id].done) say(LINES[id].done);
  return 0;
}
const after = async (ms: number) => { await released("hold"); await Bun.sleep(ms); };

setupSeams.deps = {
  platform: "darwin",
  which: (b) => ((b === "python3" ? have.has("clt") : have.has(b as RowId)) ? `/stand-in/bin/${b}` : null),
  hasDevTools: async () => have.has("clt"),
  run: (argv, onData) => {
    const id: RowId = argv[0]!.endsWith("xcode-select") ? "clt" : argv.includes("tmux") ? "tmux" : "claude";
    const exited = play(id, (l) => onData(l + "\n")).then((code) => {
      // like macOS: the command only asks, the tools arrive after the owner clicked Install in the system window
      if (code === 0) { if (id === "clt") void after(1500).then(() => have.add("clt")); else have.add(id); }
      return code;
    });
    return { exited, kill: () => {} };
  },
  openTerminal: async (file) => {
    const id = basename(file, ".command") as "brew" | "signin";
    if (id === "signin") { if (flag("fail-signin")) return false; void after(1500).then(() => have.add("signin")); return true; }
    const log = join(setupSeams.deps.dir, "brew.log");
    void play("brew", (l) => appendFileSync(log, l + "\n")).then((code) => { if (code === 0) have.add("brew"); else writeFileSync(join(setupSeams.deps.dir, "brew.exit"), String(code)); });
    return true;
  },
  signIn: async () => ({ signedIn: have.has("signin"), authMethod: null, loginExpiresAt: null, error: null }),
  dir: join(ROOT, "run", "setup"),
};

Bun.serve({ hostname: "127.0.0.1", port, fetch: makeFetch(buildApp()), idleTimeout: 0 });

// ---------- the director's start on the stand-in screen, then root's hello ----------
const pane = (text: string) => writeFileSync(join(screen, "pane"), text);
async function call<T>(token: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`http://127.0.0.1:${port}/api/v1/agentnet${path}`, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${text}`);
  return (text ? JSON.parse(text) : undefined) as T;
}
async function director(): Promise<void> {
  console.log(`ready: http://127.0.0.1:${port}/#/next/agents`);
  for (;;) {
    while (!existsSync(join(screen, "session"))) await Bun.sleep(100);
    await released("hold-start");
    await Bun.sleep(900);
    if (flag("fail-start")) {
      pane("Not logged in. Please run /login\n");
      while (flag("fail-start")) await Bun.sleep(100);
      rmSync(join(screen, "session"), { force: true });
      continue;
    }
    rmSync(join(screen, "enter"), { force: true });
    pane(` Accessing workspace:\n\n ${realpathSync(home)}\n\n Quick safety check: Is this a project you trust?\n\n ❯ Yes, I trust this folder\n   No, exit\n`);
    while (!existsSync(join(screen, "enter"))) await Bun.sleep(100); // the server answers it by itself
    pane("Claude Code v2.1.0\n\n❯ \n");
    await Bun.sleep(1400);
    break;
  }
  const owner = readFileSync(join(data, "run", "root.token"), "utf8").trim();
  const made = await call<{ token_file: string }>(owner, "/spawn", { kind: "member", name: "root", job: "Director", boss: "root", project: home });
  const token = readFileSync(made.token_file, "utf8").trim();
  await call(token, "/hello", { session: "stand-in-director", pid: null, version: "fixture", caps: [] });
  console.log("root: connected");
  for (;;) await call(token, "/poll?wait=25").catch(() => Bun.sleep(1000));
}
await director();
