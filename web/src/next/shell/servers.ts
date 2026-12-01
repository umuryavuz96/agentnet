// The desktop app's servers as the page sees them (desktop/src/servers.js): this Mac's own, always first, and the saved
// remote ones, with the pairing that adds one. A browser has none of this: `servers.state` stays null.
// (agentnet-mac Sources/Shell/AccountPicker.swift, AccountSwitch.swift AccountState.)
import { reactive } from "vue";
import type { Link } from "./account";

export const LOCAL = "local";
export interface ServerRow { id: string; name: string; address: string; live: boolean | null; removed: boolean }
export type Pairing =
  | { phase: "starting"; address: string }
  | { phase: "code"; address: string; code: string; expiresAt: number }
  | { phase: "failed"; address: string; message: string };
export interface ServersState { active: string; appVersion: string; local: ServerRow; servers: ServerRow[]; pairing: Pairing | null }
/** `window.agentnetDesktop.servers`, as desktop/src/preload.js makes it. No call ever answers with a token. */
export interface ServersBridge {
  state(): Promise<ServersState>;
  add(address: string): Promise<ServersState>;
  cancel(): Promise<ServersState>;
  switch(id: string): Promise<ServersState>;
  remove(id: string): Promise<ServersState>;
  onChange(cb: (s: ServersState) => void): () => void;
}

export const servers = reactive<{ state: ServersState | null; adding: boolean }>({ state: null, adding: false });

/** Take a new state. A change of the shown server closes the add sheet: the new server's page is on its way. */
export function takeState(next: ServersState) {
  if (servers.state && servers.state.active !== next.active) servers.adding = false;
  servers.state = next;
}

export const rows = (s: ServersState): ServerRow[] => [s.local, ...s.servers];
export const shownServer = (s: ServersState | null): ServerRow | null => (s ? (rows(s).find((r) => r.id === s.active) ?? s.local) : null);
/** The shown server when it is not this Mac's own, else null. */
export const remoteServer = (s: ServersState | null): ServerRow | null => (s && s.active !== LOCAL ? shownServer(s) : null);

/** A row's dot and its word: does that server answer, and does it still take this app. */
export function rowState(r: ServerRow): { link: Link; word: string } {
  if (r.removed) return { link: "down", word: "Removed" };
  if (r.live === null) return { link: "connecting", word: "Checking" };
  return r.live ? { link: "up", word: "Connected" } : { link: "down", word: "Offline" };
}
