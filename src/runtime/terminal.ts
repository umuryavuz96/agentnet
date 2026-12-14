// The tmux helpers of the terminal adapters (docs/research/provider-agnostic.md §2). An adapter that runs its agent in a terminal
// types keys, reads the screen and answers what it shows through these. They are no part of the Runtime interface: the core never
// builds a tmux argument. This file names no provider. tmuxBin.ts is read at call time: agentd/words.ts imports this file for the key
// names, and tmuxBin.ts imports words.ts, so a static import here would make a cycle.
import type { Tmux } from "../net/tmuxBin";

const realTmux = (): Tmux => (require("../net/tmuxBin") as typeof import("../net/tmuxBin")).realTmux;
let host: Tmux | null = null;
let nap: (ms: number) => Promise<unknown> = (ms) => Bun.sleep(ms);
/** Test seam: the tmux and the wait the helpers use; null puts the real ones back. */
export function setTerminal(o: { tmux?: Tmux; sleep?: (ms: number) => Promise<unknown> } | null): void { host = o?.tmux ?? null; nap = o?.sleep ?? ((ms) => Bun.sleep(ms)); }
const tmux = (): Tmux => host ?? realTmux();
export const wait = (ms: number): Promise<unknown> => nap(ms);

/** The tmux target of a session's active pane, in the exact form `=<session>:`. */
export const sessionTarget = (session: string): string => `=${session}:`;

/** Press keys (tmux key names) in a pane. False: tmux refused. */
export const press = (target: string, keys: string[]): boolean => tmux().run([SEND_KEYS, "-t", target, ...keys]).code === 0;
/** Type text into a pane as it is, no key names. False: tmux refused. */
export const typeText = (target: string, text: string): boolean => press(target, ["-l", text]);
/** What a pane shows now (`codes`: with its color codes; `history`: that many scrollback lines too); null when tmux refuses. */
export function screen(target: string, o: { codes?: boolean; history?: number } = {}): string | null {
  const r = tmux().run(["capture-pane", "-p", ...(o.codes ? ["-e"] : []), ...(o.history ? ["-S", `-${o.history}`] : []), "-t", target]);
  return r.code === 0 ? r.out : null;
}

// ---------- a new session ----------
/** The tmux word that starts a session. */
export const NEW_SESSION = "new-session";
/** What a new detached session needs. `name`: the window name; `size`: 220x55 (the director's restart and an agent's start set it, the first
 *  director start leaves tmux's default); `token`: the agent's token file, kept on the session for the sweep. The pane stays when the process exits. */
export interface NewSession { session: string; cwd: string; command: string; name?: string; size?: boolean; token?: string }
/** The tmux arguments that start the session running `sh -c command`. */
export function newSessionArgs(o: NewSession): string[] {
  const target = `=${o.session}:`;
  return [NEW_SESSION, "-d", "-s", o.session, ...(o.name ? ["-n", o.name] : []), ...(o.size === false ? [] : ["-x", "220", "-y", "55"]), "-c", o.cwd, "sh", "-c", o.command,
    ";", "set-option", "-t", target, "remain-on-exit", "on",
    ...(o.token ? [";", "set-option", "-t", target, "@agentnet_token", o.token, ";", "set-option", "-w", "-t", target, "automatic-rename", "off"] : [])];
}
/** Start the session. The result is the code and output of tmux. */
export const newSession = (t: Tmux, o: NewSession): { code: number; out: string } => t.run(newSessionArgs(o));

// ---------- the send-keys word of a session that lives in agentd (agentd/words.ts) ----------
/** The tmux word that types keys. */
export const SEND_KEYS = "send-keys";
const KEYS: Record<string, string> = { Enter: "\r", Escape: "\x1b", Space: " ", Tab: "\t", BTab: "\x1b[Z", BSpace: "\x7f" };
const ARROWS: Record<string, string> = { Up: "A", Down: "B", Right: "C", Left: "D" };
/** A key name of tmux as bytes; a word that is no key name is typed as it is (tmux does that). `app`: the program set the application cursor keys. */
const key = (k: string, app: boolean): string => KEYS[k] ?? (ARROWS[k] ? `\x1b${app ? "O" : "["}${ARROWS[k]}` : /^C-[a-z]$/.test(k) ? String.fromCharCode(k.charCodeAt(2) - 96) : k);
/** The bytes `send-keys` writes for these words; `literal` (-l): every word as it is. */
export const keyBytes = (words: string[], literal: boolean, app: boolean): string => words.map((k) => (literal ? k : key(k, app))).join("");
