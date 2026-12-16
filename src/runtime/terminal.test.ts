// The tmux helpers of the terminal adapters and the Claude adapter's send, interrupt and answer on top of them.
// Each test records the exact tmux argv: it is what the code sent before it moved here (the callers' own tests pin the same lines).
import { afterEach, expect, test } from "bun:test";
import { claudeRuntime, inputReady } from "./claude";
import { keyBytes, press, screen, sessionTarget, setTerminal, SEND_KEYS, typeText } from "./terminal";
import type { Handle } from "./types";

type Run = { code: number; out: string };
/** A tmux that logs every argv and answers `capture-pane` with the screen the test gives. */
function fakeTmux(shown: string | (() => string) = "", code = 0) {
  const argv: string[][] = [];
  return { argv, tmux: { run: (a: string[]): Run => { argv.push(a); return { code, out: a[0] === "capture-pane" ? (typeof shown === "function" ? shown() : shown) : "" }; } } };
}
const H: Handle = { agent: "web-dev-1", session: "agentnet-web-dev-1", pid: 4242, conversation: null, project: null };
const naps: number[] = [];
afterEach(() => { setTerminal(null); naps.length = 0; });
const use = (t: ReturnType<typeof fakeTmux>) => setTerminal({ tmux: t.tmux, sleep: async (ms) => { naps.push(ms); } });

// A Claude Code input box with nothing typed in it (what capture-pane -p -e shows at the prompt).
const READY = ["output", "─".repeat(20), "❯ ", "─".repeat(20), "  ? for shortcuts"].join("\n");
const TYPED = ["output", "─".repeat(20), "❯ half a sentence", "─".repeat(20), "  ? for shortcuts"].join("\n");

test("sessionTarget is the exact form =<session>:", () => { expect(sessionTarget("agentnet-a")).toBe("=agentnet-a:"); });

test("press: send-keys -t <target> <keys>; false when tmux refuses", () => {
  const ok = fakeTmux(); use(ok);
  expect(press("=s:", ["Escape"])).toBe(true);
  expect(ok.argv).toEqual([["send-keys", "-t", "=s:", "Escape"]]);
  const bad = fakeTmux("", 1); use(bad);
  expect(press("%7", ["Down", "Enter"])).toBe(false);
  expect(bad.argv).toEqual([["send-keys", "-t", "%7", "Down", "Enter"]]);
});

test("typeText types literally: send-keys -t <target> -l <text>", () => {
  const t = fakeTmux(); use(t);
  expect(typeText("=s:", "/reload-plugins")).toBe(true);
  expect(t.argv).toEqual([["send-keys", "-t", "=s:", "-l", "/reload-plugins"]]);
});

test("screen: capture-pane -p, with -e for codes and -S -N for history; null when tmux refuses", () => {
  const t = fakeTmux("hello"); use(t);
  expect(screen("=s:")).toBe("hello");
  expect(screen("=s:", { codes: true })).toBe("hello");
  expect(screen("%1", { history: 2000 })).toBe("hello");
  expect(t.argv).toEqual([["capture-pane", "-p", "-t", "=s:"], ["capture-pane", "-p", "-e", "-t", "=s:"], ["capture-pane", "-p", "-S", "-2000", "-t", "%1"]]);
  const bad = fakeTmux("", 1); use(bad);
  expect(screen("=s:")).toBeNull();
});

test("keyBytes: the tmux key names as bytes, a word that is no key name typed as it is", () => {
  expect(keyBytes(["Enter"], false, false)).toBe("\r");
  expect(keyBytes(["Escape", "Up"], false, false)).toBe("\x1b\x1b[A");
  expect(keyBytes(["Up"], false, true)).toBe("\x1bOA");
  expect(keyBytes(["C-c", "hi"], false, false)).toBe("\x03hi");
  expect(keyBytes(["Enter", "x"], true, false)).toBe("Enterx");
  expect(SEND_KEYS).toBe("send-keys");
});

test("inputReady: an empty input box is ready; typed text or no box is not", () => {
  expect(inputReady(READY)).toBe(true);
  expect(inputReady(TYPED)).toBe(false);
  expect(inputReady("a dialog")).toBe(false);
});

test("interrupt sends one Escape to =<session>:", async () => {
  const t = fakeTmux(); use(t);
  expect(await claudeRuntime().interrupt!(H)).toBe(true);
  expect(t.argv).toEqual([["send-keys", "-t", "=agentnet-web-dev-1:", "Escape"]]);
});
test("interrupt uses the handle's own terminal target, and is false when tmux refuses", async () => {
  const t = fakeTmux("", 1); use(t);
  expect(await claudeRuntime().interrupt!({ ...H, terminal: "%7" })).toBe(false);
  expect(t.argv).toEqual([["send-keys", "-t", "%7", "Escape"]]);
});

test("send: capture the pane with codes, type the text literally, wait 300 ms, press Enter", async () => {
  const t = fakeTmux(READY); use(t);
  expect(await claudeRuntime().send(H, { text: "/reload-plugins" })).toEqual({ ok: true, session: "agentnet-web-dev-1" });
  expect(t.argv).toEqual([["capture-pane", "-p", "-e", "-t", "=agentnet-web-dev-1:"], ["send-keys", "-t", "=agentnet-web-dev-1:", "-l", "/reload-plugins"], ["send-keys", "-t", "=agentnet-web-dev-1:", "Enter"]]);
  expect(naps).toEqual([300]);
});
test("send over typed text or a dialog types nothing", async () => {
  const t = fakeTmux(TYPED); use(t);
  const r = await claudeRuntime().send(H, { text: "hi" });
  expect(r).toMatchObject({ ok: false, code: "input-busy" });
  expect(t.argv).toEqual([["capture-pane", "-p", "-e", "-t", "=agentnet-web-dev-1:"]]);
});
test("send when tmux refuses the keys is failed", async () => {
  let n = 0; const argv: string[][] = [];
  setTerminal({ tmux: { run: (a) => { argv.push(a); return a[0] === "capture-pane" ? { code: 0, out: READY } : { code: ++n === 1 ? 1 : 0, out: "" }; } }, sleep: async () => {} });
  expect(await claudeRuntime().send({ ...H, terminal: "%3" }, { text: "x" })).toMatchObject({ ok: false, code: "failed", detail: "tmux refused the keys." });
  expect(argv).toEqual([["capture-pane", "-p", "-e", "-t", "%3"], ["send-keys", "-t", "%3", "-l", "x"]]);
});

// A permission dialog as the pane shows it (permits.test.ts has the full fixtures; this one has the shape parsePermission reads).
const DIALOG = ["────────────────────────────", " Bash command", "", "   ls /tmp", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again", "   3. No", "", " Esc to cancel"].join("\n");
const MOVED = DIALOG.replace("❯ 1. Yes", "  1. Yes").replace("  2. Yes, and", "❯ 2. Yes, and");
test("answerPermission moves the cursor with Down, checks the screen, presses Enter", async () => {
  const { parsePermission } = await import("./paneDialog");
  const hash = parsePermission(DIALOG)!.hash;
  let shown = DIALOG; const argv: string[][] = [];
  setTerminal({ tmux: { run: (a) => { argv.push(a); if (a[0] === "send-keys" && a.includes("Down")) shown = MOVED; if (a.at(-1) === "Enter") shown = "done"; return { code: 0, out: a[0] === "capture-pane" ? shown : "" }; } }, sleep: async () => {} });
  expect(claudeRuntime().answerPermission!({ ...H, terminal: "%7" }, hash, 1)).toBe("");
  expect(argv.filter((a) => a[0] === "send-keys")).toEqual([["send-keys", "-t", "%7", "Down"], ["send-keys", "-t", "%7", "Enter"]]);
  expect(argv.filter((a) => a[0] === "capture-pane").every((a) => a.join(" ") === "capture-pane -p -S -2000 -t %7")).toBe(true);
});
test("answerPermission with no dialog on screen presses nothing", () => {
  const t = fakeTmux("just text"); use(t);
  expect(claudeRuntime().answerPermission!({ ...H, terminal: "%7" }, "x", 0)).toMatch(/no permission dialog/);
  expect(t.argv.filter((a) => a[0] === "send-keys")).toEqual([]);
});

test("refusePermission: Escape only while the pane says Esc to cancel", () => {
  const t = fakeTmux("Esc to cancel"); use(t);
  expect(claudeRuntime().refusePermission!({ ...H, terminal: "%7" })).toEqual({ ok: true });
  expect(t.argv).toEqual([["capture-pane", "-p", "-t", "%7"], ["send-keys", "-t", "%7", "Escape"]]);
  const none = fakeTmux("a prompt"); use(none);
  expect(claudeRuntime().refusePermission!({ ...H, terminal: "%7" })).toEqual({ ok: false, reason: "no-prompt" });
  expect(none.argv).toEqual([["capture-pane", "-p", "-t", "%7"]]);
});

test("AGENT-1268: refusePermission also reads a lowercase footer", () => {
  const t = fakeTmux("tab to amend · ctrl+x r to report unwanted prompt · esc to cancel"); use(t);
  expect(claudeRuntime().refusePermission!({ ...H, terminal: "%7" })).toEqual({ ok: true });
});

const DEV = ["WARNING: Loading development channels", "", " ❯ 1. I am using this for local development", "   2. Exit"].join("\n");
test("confirmStart presses Enter only while the development question is on screen", () => {
  const t = fakeTmux(DEV); use(t);
  expect(claudeRuntime().confirmStart!(H)).toBe(true);
  expect(t.argv).toEqual([["capture-pane", "-p", "-t", "=agentnet-web-dev-1:"], ["send-keys", "-t", "=agentnet-web-dev-1:", "Enter"]]);
  const none = fakeTmux("ready"); use(none);
  expect(claudeRuntime().confirmStart!(H)).toBe(false);
  expect(none.argv).toEqual([["capture-pane", "-p", "-t", "=agentnet-web-dev-1:"]]);
});

// ---------- the permission mode: Shift+Tab presses until the footer shows the asked mode ----------
/** A pane whose footer names the mode; each BTab moves to the next mode of `cycle` (null: no mode line, the default mode). */
function modePane(cycle: (string | null)[], busy = false) {
  let at = 0;
  const foot = (m: string | null) => (m ? `  ⏵⏵ ${m} (shift+tab to cycle)` : "  ? for shortcuts");
  const t = fakeTmux(() => (busy ? ["output", "─".repeat(20), "❯ half", "─".repeat(20), foot(cycle[at]!)] : ["output", "─".repeat(20), "❯ ", "─".repeat(20), foot(cycle[at]!)]).join("\n"));
  const run = t.tmux.run; t.tmux.run = (a: string[]) => { if (a[0] === "send-keys" && a.includes("BTab")) at = (at + 1) % cycle.length; return run(a); };
  return t;
}
const presses = (t: ReturnType<typeof fakeTmux>) => t.argv.filter((a) => a[0] === "send-keys").length;

test("modeOf reads the footer of the pane", () => {
  const { modeOf } = require("./claude") as typeof import("./claude");
  expect(modeOf("x\n  ? for shortcuts")).toBe("default");
  expect(modeOf("x\n  ⏵⏵ accept edits on (shift+tab to cycle)")).toBe("acceptEdits");
  expect(modeOf("x\n  ⏸ plan mode on (shift+tab to cycle)")).toBe("plan");
  expect(modeOf("x\n  ⏵⏵ bypass permissions on (shift+tab to cycle)")).toBe("bypassPermissions");
  expect(modeOf("x\n  ⏵⏵ auto mode on (shift+tab to cycle)")).toBe("auto");
});
test("setMode presses Shift+Tab until the footer shows the mode, then stops", async () => {
  const t = modePane([null, "accept edits on", "plan mode on"]); use(t);
  expect(await claudeRuntime().setMode!(H, "plan")).toEqual({ ok: true });
  expect(presses(t)).toBe(2);
});
test("setMode does nothing when the mode shows already", async () => {
  const t = modePane([null, "plan mode on"]); use(t);
  expect(await claudeRuntime().setMode!(H, "default")).toEqual({ ok: true }); expect(presses(t)).toBe(0);
});
test("setMode stops after one full cycle with a plain error when the mode never shows", async () => {
  const t = modePane([null, "accept edits on", "plan mode on"]); use(t);
  const r = await claudeRuntime().setMode!(H, "bypassPermissions");
  expect(r.ok).toBe(false); expect(JSON.stringify(r)).toMatch(/bypassPermissions/); expect(presses(t)).toBeLessThanOrEqual(3);
});
test("setMode presses nothing when the pane shows a dialog or typed text", async () => {
  const t = modePane([null, "plan mode on"], true); use(t);
  const r = await claudeRuntime().setMode!(H, "plan"); expect(r.ok).toBe(false); expect(presses(t)).toBe(0);
});
