// The agents' signed-in browser (AGENT-1113): agentnet holds one Chrome per name, signed in once by the owner, and agents use it.
// These types are shared by the folder (store.ts), the start of Chrome (chrome.ts), the life of one browser (holder.ts), the owner's
// routes (routes.ts) and the later jobs. Each type says who uses it. Nothing here that leaves the server holds a cookie or a secret.

/** `asleep`: no Chrome runs. `starting`: Chrome starts. `awake`: Chrome runs with the control pipe. `stopping`: Chrome gets the quit
 *  request. `sign-in`: job 3 (signin.ts) sets it while the owner signs in, in a Chrome with no control line; agents wait. */
export type BrowserState = "asleep" | "starting" | "awake" | "stopping" | "sign-in";

/** browser.json (0600) beside `profile/` (0700) in `$AGENTNET_HOME/browsers/<name>/` (0700). Written by store.ts.
 *  Job 3 adds `signedOutAt` (where the check page ends with no sign-in) and job 4 reads it. */
export interface BrowserRecord {
  name: string;
  /** epoch ms */
  created: number;
  /** epoch ms of the last wake; null before the first */
  lastWake: number | null;
}

/** A browser as the owner's routes answer it (routes.ts, the pages of job 4). */
export interface BrowserView extends BrowserRecord {
  state: BrowserState;
  /** the agents that use it now (job 2 adds and removes them with `use`) */
  agents: string[];
  /** epoch ms when it goes to sleep with no agent; null while an agent uses it or while it sleeps */
  sleepsAt: number | null;
}

/** One message on the control line (Chrome DevTools Protocol). */
export interface CdpMessage { id?: number; method?: string; params?: Record<string, unknown>; result?: Record<string, unknown>; error?: { code: number; message: string }; sessionId?: string }
/** The control line of one browser. Job 2's gate (gate.ts) sends the agents' allowed calls through it; job 3 opens the check page. */
export interface Cdp {
  /** Rejects with a `CdpError` when Chrome answers with an error, and with an Error when the line closes first. */
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<Record<string, unknown>>;
  /** Every event and every message that is no answer. Returns the function that stops it. */
  on(fn: (m: CdpMessage) => void): () => void;
}
export class CdpError extends Error { constructor(method: string, readonly cdp: { code: number; message: string }) { super(`${method}: ${cdp.message}`); } }

/** What a launcher gets. `profile` is always a folder in `$AGENTNET_HOME/browsers/`. `control`: with the pipe (the agents' browser), or
 *  without any control line (job 3's sign-in window). `args`: more switches (job 2's way out adds its proxy here). */
export interface LaunchOptions { profile: string; control: boolean; args: string[] }
/** One started Chrome. `cdp` is null without control. `quit` ends this one process by its id, never by a name, and lets it write its
 *  files first: a SIGTERM right after a sign-in loses it. */
export interface Launched {
  pid: number;
  cdp: Cdp | null;
  /** resolves when the process has ended, for any reason */
  exited: Promise<void>;
  quit(): Promise<void>;
}
/** How a browser starts. chrome.ts starts Chrome on this computer; job 7's closed box (box.ts) gives another launcher with the same edge. */
export interface Launcher { start(o: LaunchOptions): Promise<Launched> }

/** An agent's use of a browser: it keeps the browser awake. Job 2 takes one per agent connection and releases it when that closes.
 *  `ended` resolves when this run of the browser ends (sleep, crash, removal): job 2 then closes the agent's connection. */
export interface Lease { agent: string; cdp: Cdp; ended: Promise<void>; release(): void }

/** The `browser` field of a service in library/servers.json. Job 3 reads `start`, `check` and `refused`; job 2 reads `sites` (the
 *  agents' allowed hosts) and `asks` (addresses where the owner is asked first); job 5 reads `sites` for a setup. No product name in code. */
export interface BrowserEntry {
  /** the first page of the sign-in window */
  start: string;
  /** a page that ends elsewhere when signed in than in an empty folder */
  check: string;
  sites: string[];
  asks?: string[];
  refused?: string[];
}

/** An error that the owner may read. 501: no Chrome on this computer, or a part that this system does not have. */
export class BrowserError extends Error { constructor(msg: string, readonly status: 404 | 409 | 422 | 501 | 502) { super(msg); } }
