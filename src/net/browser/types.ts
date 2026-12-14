// The agents' signed-in browser (AGENT-1113): agentnet holds one Chrome per name, signed in once by the owner, and agents use it.
// These types are shared by the folder (store.ts), the start of Chrome (chrome.ts), the life of one browser (holder.ts), the owner's
// routes (routes.ts) and the later jobs. Each type says who uses it. Nothing here that leaves the server holds a cookie or a secret.
import type { OwnerEvent } from "./watch";

/** `asleep`: no Chrome runs. `starting`: Chrome starts. `awake`: Chrome runs with the control pipe. `stopping`: Chrome gets the quit
 *  request. `sign-in`: job 3 (signin.ts) sets it while the owner signs in, in a Chrome with no control line; agents wait. */
export type BrowserState = "asleep" | "starting" | "awake" | "stopping" | "sign-in";

/** browser.json (0600) beside `profile/` (0700) in `$AGENTNET_HOME/browsers/<name>/` (0700). Written by store.ts. */
export interface BrowserRecord {
  name: string;
  /** epoch ms */
  created: number;
  /** epoch ms of the last wake; null before the first */
  lastWake: number | null;
  /** the last known sign-in of each service in this browser, by service id (signin.ts); absent before the first check */
  services?: Record<string, ServiceSignIn>;
  /** sites that the owner typed an address for, by host: their entry lives here, not in library/servers.json (signin.ts) */
  addresses?: Record<string, BrowserEntry>;
  /** the owner's name for this account ("Work") and one line on what it is for ("company mail"): the agents read both (join.ts) */
  label?: string;
  purpose?: string;
  /** hosts that a service's pages load from, by service: learned by agentnet's own check after a sign-in, or allowed by the owner */
  helpers?: Record<string, string[]>;
  /** hosts that the owner said no to, by service: never asked again */
  blocked?: Record<string, string[]>;
  /** one open question per service: an agent's page loaded from these hosts, which are on no list (join.ts) */
  missing?: Record<string, MissingHosts>;
  /** "box": Chrome in a closed container box, its profile a volume of its own (box.ts); absent: Chrome on this computer. Never changes. */
  kind?: "box";
  /** the box's container volume, by its exact name */
  volume?: string;
}
/** Hosts that a service's pages need and that are on no list: the owner answers Allow or No for all of them at once. */
export interface MissingHosts { hosts: string[]; /** the agent whose page asked first */ agent: string; /** epoch ms */ at: number }

/** How a sign-in in the window ended (signin.ts). `open` and `checking` come before the end. `cannot-tell`: a typed site looks the same
 *  signed in and not, and the owner did not press Done. docs/api.md "Sign-in window". */
export type SignInState = "open" | "checking" | "signed-in" | "refused" | "closed" | "cancelled" | "timeout" | "failed" | "cannot-tell";
/** The last known truth of a service in a browser, from the last check: a try that is cancelled, refused or fails changes nothing here. */
export interface ServiceSignIn {
  state: "signed-in" | "needs-sign-in";
  /** epoch ms */
  at: number;
  /** one line for the owner; null when signed in */
  reason: string | null;
  /** where the check page ends in an empty folder: scheme, host and path, never a query; null when that tells nothing (a typed site) */
  signedOutAt: string | null;
}
/** A sign-in as the owner's routes and the `sign-in` frame answer it. */
export interface SignInView {
  browser: string;
  service: string;
  /** the connection whose API consent is the window's first page; null without one */
  connection: string | null;
  /** true when the window's first page is the API consent: one sign-in gives the browser and the API */
  onePress: boolean;
  state: SignInState;
  reason: string | null;
  /** epoch ms */
  started: number;
  /** epoch ms; null while open or checking */
  ended: number | null;
  /** the computer that shows the window */
  computer: string;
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
export interface LaunchOptions { profile: string; control: boolean; args: string[]; /** a sign-in or agentnet's own check: a box may reach every public host for this run */ open?: boolean; /** a folder that is thrown away (a check page, a test): Chrome gets the mock keychain and never asks the real one */ throwaway?: boolean }
/** One started Chrome. `cdp` is null without control. `quit` ends this one process by its id, never by a name, and lets it write its
 *  files first: a SIGTERM right after a sign-in loses it. */
export interface Launched {
  pid: number;
  cdp: Cdp | null;
  /** resolves when the process has ended, for any reason */
  exited: Promise<void>;
  quit(): Promise<void>;
  /** a box: its screen for the owner, while it runs with no control line */
  screen?: Screen;
  /** a box: the visits of its history file since `since` (epoch ms), with Chrome's transition marks (the window reads the file itself) */
  visits?(since: number): Promise<{ url: string; t: number }[]>;
}
/** A screen that the owner sees and uses: a picture route reads `watch`, an input route calls `input` (watch.ts pictureResponse). */
export interface Screen { watch(frame: (jpeg: Uint8Array) => void, end: () => void): () => void; input(events: OwnerEvent[]): Promise<void> }
/** How a browser starts. chrome.ts starts Chrome on this computer; job 7's closed box (box.ts) gives another launcher with the same edge. */
export interface Launcher { start(o: LaunchOptions): Promise<Launched>; /** the system its Chrome runs on, when not this computer's (a box: "linux") */ platform?: NodeJS.Platform; /** a box: with no control line it gives its own screen (`Launched.screen`); another launcher gets a hidden page of its Chrome (nativeSignin.ts) */ ownScreen?: boolean }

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
  /** hosts that the service's pages load from (patterns as in `sites`), named by the registry: never a page of an agent */
  helpers?: string[];
}

/** An error that the owner may read. 501: no Chrome on this computer, or a part that this system does not have. */
export class BrowserError extends Error { constructor(msg: string, readonly status: 404 | 409 | 422 | 501 | 502 | 503) { super(msg); } }
