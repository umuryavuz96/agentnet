// A new agent can stop at a question of its CLI before it connects: its plugin is not loaded yet, so no hook posts a notice
// (ownerChat.ts lookAtPane runs only for one). This look reads the pane of each starting agent and raises that question as an
// ask of the owner's chat, pinned to the dialog it read (permits.ts, paneDialog.ts). Only the owner's tap answers it: the
// permission route refuses every agent token and root's, and this file presses no key. No default, no timer, no memory of an
// answer: the next agent that stops at the same question gets its own ask.
// It looks only while the agent is `starting`. The dialog counts only as the whole bottom of the screen (paneDialog.ts), so
// normal start output and text a session prints raise nothing. A prompt that waits but cannot be read raises an ask with no
// choice: it says the agent waits at its terminal.
import { held } from "../core/slowLog";
import { logEvent } from "../core/logger";
import { parsePermission, promptLast } from "../runtime/paneDialog";
import { addPermit, clearPermit, GONE_AFTER_MS, pollPermit } from "./permits";
import { screenOf, type ChatDeps } from "./ownerChat";
import { startAskForget, startAskSeen } from "./liveness";
import { live } from "./store";
import { realTmux } from "./windows";

export const START_TICK_MS = 1_000;
/** The ask each starting agent has: which screen it was raised for ("unread" or the dialog's hash), and since when that screen is gone. */
const asks = new Map<string, { id: string; key: string; gone?: number }>();

function end(name: string) {
  const a = asks.get(name);
  if (a) { clearPermit(name, a.id); asks.delete(name); }
}

async function look(name: string, d: Pick<ChatDeps, "tmux" | "ppid">, now: number) {
  const text = screenOf(name, d);
  const dialog = text === null ? null : parsePermission(text) ?? (promptLast(text) ? "unread" : null);
  const key = dialog === null ? null : dialog === "unread" ? "unread" : dialog.hash;
  if (dialog !== null) startAskSeen(name, now); // the spawn-to-hello limit waits for the owner
  const mine = asks.get(name);
  if (mine) {
    // the poll keeps the ask listed (a silent ask leaves); a settled one is the owner's tap, or a screen that left (permits.ts)
    const r = await pollPermit(name, mine.id, 0);
    if (r.state !== "pending") asks.delete(name);
    else if (key === null) { mine.gone ??= now; if (now - mine.gone >= GONE_AFTER_MS) end(name); } // one look can catch a half drawn screen
    else if (key !== mine.key) end(name);
    else mine.gone = undefined;
  }
  if (dialog !== null && !asks.has(name)) {
    const permit = addPermit(name, { tool: "start", terminal: true, start: true }, now, dialog === "unread" ? undefined : dialog);
    asks.set(name, { id: permit.id, key: key! });
  }
}

/** One look at every starting agent: raise its question, keep it, take it away when the screen has left it or the agent no longer starts. */
export async function startAskTick(d: Pick<ChatDeps, "tmux" | "ppid"> = { tmux: realTmux }, now = Date.now()): Promise<void> {
  const starting = new Set(live().filter((r) => r.life === "starting").map((r) => r.name));
  for (const name of [...asks.keys()]) if (!starting.has(name)) { end(name); startAskForget(name); }
  for (const name of starting) {
    try { await look(name, d, now); } catch (e) { logEvent("warn", "agentnet: start ask look failed", { agent: name, error: String(e) }); }
  }
}

let timer: ReturnType<typeof setInterval> | null = null, busy = false;
/** Called once when the server listens. */
export function startStartAsks(): void {
  if (timer) return;
  timer = setInterval(() => { if (busy) return; busy = true; held("tick start asks", () => startAskTick()).catch(() => { /* next tick */ }).finally(() => { busy = false; }); }, START_TICK_MS);
  timer.unref?.();
}
/** Tests only. */
export function startAskReset(): void { asks.clear(); if (timer) clearInterval(timer); timer = null; busy = false; }
