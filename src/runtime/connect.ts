// How an owner connects a provider's own CLI (docs/plans/codex-gemini-adapters.md §11): what the Connections page may offer, how a sign-in
// is read from the CLI, and which secret goes where. The page and the server read this description and never name a provider.
// A runtime carries it in its `connect` field (codex.ts `codexConnect`).
// No function here reads or returns a secret: `parse` keeps a fixed word (a method), never the CLI's own text.
/** `device-code`: the CLI prints a link and a one-time code. `api-key`: the owner gives a key. `oauth-browser`: a browser sign-in.
 *  `paste-code`: the CLI's own remote flow: it prints a sign-in page link, the owner signs in on any device and pastes the code the page shows.
 *  `endpoint`: the owner gives a base URL, a model id and a key for an OpenAI-compatible chat endpoint. */
export type ConnectKind = "device-code" | "api-key" | "oauth-browser" | "endpoint" | "paste-code";
/** `manual`: agentnet cannot start this sign-in; the owner does it in Terminal and the page only checks again. */
export interface ConnectMethod { kind: ConnectKind; label: string; hint?: string; manual?: true }
/** `connected: null` = cannot tell (a missing program, a hang); it never blocks. `account`: what the owner sees on the badge.
 *  `missing`: the program a start of this provider runs, when the service cannot find it (no agent of it can start). */
export interface ConnectStatus { connected: boolean | null; account: string | null; missing?: string | null }
/** What a paste-code CLI asks AFTER the code, as data (the server reads it and names no provider).
 *  `noun`: the word for one option when no option line parses ("Plan" gives "Plan 1"). `choice`: the numbered prompt; group 1 is the highest number, and it alone says how many options there are. `choices`: the printed options (text above the prompt). `refused`: a line that says the CLI turned something down. */
export interface PastePrompts { noun: string; choice: RegExp; choices(screen: string): { n: number; label: string }[]; refused: RegExp }
export interface DeviceScreen { url: string; code: string; minutes: number | null }

export interface Connect {
  /** the provider kind (the value of agents.provider) */
  kind: string;
  label: string;
  methods: ConnectMethod[];
  /** the folder of the account (0700); the CLI's home variable points at it. Agents of this provider read the login there. */
  home(): string;
  /** called when a sign-in starts or a key is stored: record the folder where a spawn finds the login (never a secret) */
  remember?(home: string): void;
  /** the variables the CLI gets so that it reads and writes the account folder, never the owner's own home */
  env(dir: string): Record<string, string>;
  /** the status command (program first), or null when the answer is in a file. `parse` gets its output and exit code, and the folder. */
  status: { argv: ((env: Record<string, string | undefined>) => string[]) | null; parse(out: string, exit: number | null, dir: string, files: (rel: string) => boolean): ConnectStatus };
  /** a device-code method: the command, and how its screen is read (ANSI already removed) */
  device?: { argv(env: Record<string, string | undefined>): string[]; parse(screen: string): DeviceScreen | null };
  /** an api-key method: the file in the account folder, the variable the CLI reads, and the test of a key's form (no network) */
  key?: { file: string; env: string; accept(k: string): boolean };
  /** an oauth-browser method: the command of the browser sign-in (program first). `parse` reads the sign-in link from its screen (ANSI removed);
   *  null or no `parse`: the link the CLI passes to `open` is used. The server opens the link itself (openUrl.ts) and shows it with Open and Copy. */
  browser?: { argv(env: Record<string, string | undefined>): string[]; parse?(screen: string): string | null };
  /** a paste-code method: the command (program first) and how its screen gives the sign-in page link (ANSI removed; null until it is there).
   *  The CLI reads the code from stdin. It opens no window on this machine: the server puts a shim first in its PATH (catchOpen). */
  paste?: { argv(env: Record<string, string | undefined>): string[]; parse(screen: string): string | null; prompts?: PastePrompts };
  /** the program the row checks when no Runtime of the kind exists yet (a provider with a Connect row and no adapter) */
  program?: string;
  /** how to install `program` or the runtime's CLI: the command to copy and the page that explains it. The page shows it when the program is missing. */
  install?: { command: string; url: string };
  /** the folder belongs to the CLI's owner setup; agentnet never creates or chmods it */
  sharedHome?: true;
  /** an endpoint method: store the entry the runtime reads (the key file is written by the caller) */
  endpoint?: { write(v: { baseUrl: string; model: string; key: string | null }): void };
  /** false: the row has no Disconnect (a sign-out here would sign every agent of the provider out) */
  disconnect?: false;
  /** what a disconnect runs (program first) and the files it removes from the account folder */
  logout?: { argv?: (env: Record<string, string | undefined>) => string[]; files: string[] };
}

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
export const plain = (s: string): string => s.replace(ANSI, "");

/** The method word of `codex login status` ("Logged in using ChatGPT"); never the rest of the line, which may carry a key's tail. */
export function codexAccount(out: string): string | null {
  const m = /Logged in using (.+)/i.exec(plain(out));
  if (!m) return null;
  const how = m[1]!.toLowerCase();
  return how.includes("chatgpt") ? "ChatGPT" : how.includes("api key") || how.includes("api-key") ? "API key" : "Signed in";
}

/** The link and the one-time code of `codex login --device-auth`, from its screen. Null until both are there. */
export function codexDeviceScreen(screen: string): DeviceScreen | null {
  const s = plain(screen), url = /https:\/\/\S+/.exec(s)?.[0], code = /\b[A-Z0-9]{4,}-[A-Z0-9]{4,}\b/.exec(s.slice(s.search(/one-time code/i) >= 0 ? s.search(/one-time code/i) : 0))?.[0];
  if (!url || !code) return null;
  const min = /expires in (\d+) minutes?/i.exec(s)?.[1];
  return { url, code, minutes: min ? Number(min) : null };
}

/** The first web link of a screen, without the signs a sentence puts after it. */
export const firstUrl = (screen: string): string | null => {
  const m = /https?:\/\/[^\s"'<>]+/.exec(plain(screen));
  return m ? m[0].replace(/[.,;)\]]+$/, "") : null;
};
