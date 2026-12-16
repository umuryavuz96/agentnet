// What an agent needs from the owner, or a provider status (src/net/needs.ts). The card on the map and in Cards, the
// chat and the details panel show it from the agent's own row, so it comes and goes with the stream. No side effects at import (the rows come through director.ts), so pure modules and tests can read it.
import { computed, reactive } from "vue";
import { directorState } from "./director";
import type { AgentRow } from "./net";
import type { Need } from "../../src/net/store";
export type { Need };

/** Agents that sign in with the same account, or with the same server, have the same need. A need whose connection is given
 *  asks for a start, not a sign-in: it is a need of its own. */
export const needKey = (n: Pick<Need, "kind" | "what" | "connect">): string => `${n.kind} ${n.what}${n.connect?.given ? " given" : ""}`;
/** A lost sign-in of agentnet's browser names `<browser>/<service>`; a question names the address, host and path. */
function browserTitle(n: Pick<Need, "kind" | "what">): string {
  if (n.kind === "browser-ask") return `Sign in at ${n.what.split("/")[0]}?`;
  const [browser, service] = n.what.includes("/") ? n.what.split("/") : ["main", n.what];
  return `Sign in again to ${service} in the browser${browser === "main" ? "" : ` ${browser}`}`;
}
const hm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
/** "<label> usage limit reached", with the reset in local time when the provider gave one: the date too when it is not today. */
function limitTitle(n: Pick<Need, "what" | "until">, now: number): string {
  const head = `${n.what} usage limit reached`; if (!n.until) return head;
  const d = new Date(n.until), today = d.toDateString() === new Date(now).toDateString();
  const at = `${today ? "" : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} `}${hm(d)}`;
  return `${head}, ${n.until <= now ? "reset was" : "resets"} ${at}`;
}
/** `name`: an agent that signs in by itself has its own name as `what`. */
export const needTitle = (n: Pick<Need, "kind" | "what" | "until" | "attempt">, name: string, now = Date.now()): string =>
  n.kind === "usage-limit" ? limitTitle(n, now)
  : n.kind === "busy" ? `${n.what} busy, retrying (attempt ${n.attempt ?? 1})`
  : n.kind === "browser-ask" || n.kind === "browser-sign-in" ? browserTitle(n)
  : n.kind === "api-turn" ? "The api endpoint failed"
  : n.kind === "mcp-sign-in" ? `Sign in to the ${n.what} server` : n.kind === "connection-sign-in" ? `Sign in to the connection ${n.what}` : n.what === name || n.what === "claude" ? "Sign in to Claude" : `Sign in to Claude, account ${n.what}`;
/** The short chip of a row: "Sign in", "Usage limit", "Retrying", or a count. */
export const needChip = (ns: readonly Pick<Need, "kind">[]): string =>
  !ns.length ? "" : ns.length === 1 ? (ns[0]!.kind === "usage-limit" ? "Usage limit" : ns[0]!.kind === "busy" ? "Retrying" : "Sign in") : ns.some((n) => n.kind === "usage-limit" || n.kind === "busy") ? `${ns.length} needs` : `${ns.length} sign-ins`;
/** The icon of a need: an hourglass for a usage limit or busy status, else a key. */
export const needIcon = (ns: readonly Pick<Need, "kind">[]): "hourglass" | "key-round" => (ns.length && ns.every((n) => n.kind === "usage-limit" || n.kind === "busy") ? "hourglass" : "key-round");
/** The action's text in pieces: a command in backticks is code. */
export const actionParts = (action: string): { text: string; code: boolean }[] => action.split("`").map((text, i) => ({ text, code: i % 2 === 1 })).filter((p) => p.text);

/** Who has each need, in the order of their names. */
export const holders = (rows: Iterable<Pick<AgentRow, "name" | "life" | "needs">>): Map<string, string[]> => {
  const by = new Map<string, string[]>();
  for (const r of rows) if (r.life !== "gone") for (const n of r.needs ?? []) by.set(needKey(n), [...(by.get(needKey(n)) ?? []), r.name]);
  for (const l of by.values()) l.sort((a, b) => a.localeCompare(b));
  return by;
};
const all = computed(() => holders(Object.values(directorState.agents)));
export const holdersOf = (n: Need): string[] => all.value.get(needKey(n)) ?? [];
/** Does this card say the whole sentence? A small card (map, Cards) says it for the first holder only; a saved token or a given
 *  connection leaves a start of this agent itself to do ("Start it" or "Restart it"), so each holder says that. */
export const saysAll = (c: { compact?: boolean; names: readonly string[]; me: string; saved: boolean }): boolean =>
  !c.compact || c.saved || c.names.length < 2 || c.names[0] === c.me;
/** "Also needed by b and c" */
export function alsoLine(names: readonly string[], me: string): string {
  const rest = names.filter((n) => n !== me);
  return !rest.length ? "" : `Also needed by ${rest.length === 1 ? rest[0] : rest.length === 2 ? `${rest[0]} and ${rest[1]}` : `${rest[0]} and ${rest.length - 1} more`}`;
}

/** When a token was saved here for an account: until a newer need, the next thing to do is a new start. Never the token. */
export const savedAt = reactive<Record<string, number>>({});
export const tokenSaved = (n: Need): boolean => n.button === "save-token" && (savedAt[n.what] ?? 0) > n.at;

/** "Save a token" on a card: the details panel opens on its first tab, with the field in focus (stale after 5 s, as planFocus in net.ts). */
export const tokenFocus = reactive({ agent: "", n: 0, at: 0 });
export function askToken(agent: string) { tokenFocus.agent = agent; tokenFocus.at = Date.now(); tokenFocus.n++; }
