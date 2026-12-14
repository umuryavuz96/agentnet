// "Who may use it" for one account or one program (docs/api.md "Who may use it"): per agent type the Tools of its connection (off, read,
// all), its Browser service (on, off) and a program of this computer (on, off), each apart. Nobody is chosen at first. A type that the owner ticks gets the least of each: Tools read only,
// Browser on; the owner raises Tools by hand. Each change is one PUT with the type's file version, so a file changed meanwhile is never
// overwritten.
import { MAIN, type Account } from "./connections";

export type Tools = "off" | "read" | "all" | "some";
/** `direct`: the type names the connection's service under `servers` too (its old direct entry). */
export interface Choice { type: string; tools?: Tools; browser?: "on" | "off"; server?: "on" | "off"; direct?: true; version: string }
export interface WhoAnswer { limit?: "read" | "all"; types: Choice[] }
/** What the sheet asks the route for: the account's connection and its browser service, as far as it has them. */
export interface WhoQuery { connection?: string; browser?: string; server?: string }
export interface Change { type: string; tools?: "off" | "read" | "all"; browser?: "on" | "off"; server?: "on" | "off" }

/** The account's connection (when its tools are connected) and its browser service (when the browser holds it); null when neither. */
export function whoQuery(a: Pick<Account, "tools" | "browser" | "service" | "inBrowser">): WhoQuery | null {
  const q: WhoQuery = {};
  if (a.tools) q.connection = a.tools.name;
  if (a.inBrowser) q.browser = a.browser === MAIN ? a.service : `${a.browser}/${a.service}`;
  return q.connection || q.browser ? q : null;
}
export const whoPath = (q: WhoQuery): string =>
  "v1/panel/who?" + new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();

export const isChosen = (c: Pick<Choice, "tools" | "browser" | "server">): boolean => (!!c.tools && c.tools !== "off") || c.browser === "on" || c.server === "on";
/** A tick: the least of each that the account has. No tick: nothing. */
export function ticked(q: WhoQuery, on: boolean): Pick<Choice, "tools" | "browser" | "server"> {
  return { ...(q.connection ? { tools: on ? "read" : "off" } : {}), ...(q.browser ? { browser: on ? "on" : "off" } : {}), ...(q.server ? { server: on ? "on" : "off" } : {}) };
}
/** A tick again on a type that was chosen when the sheet opened gives back what it had, so tick, untick, tick sends nothing. */
export function tickFor(q: WhoQuery, on: boolean, was?: Choice): Pick<Choice, "tools" | "browser" | "server"> {
  if (on && was && isChosen(was)) return { tools: was.tools, browser: was.browser, server: was.server };
  return ticked(q, on);
}
/** The changes from what the route gave to what the owner set, one per field. "some" (a list of tools) stays unless the owner set it. */
export function changesOf(before: readonly Choice[], after: Readonly<Record<string, Pick<Choice, "tools" | "browser" | "server">>>): Change[] {
  const out: Change[] = [];
  for (const b of before) {
    const a = after[b.type]; if (!a) continue;
    const c: Change = { type: b.type };
    if (a.tools && a.tools !== "some" && a.tools !== b.tools) c.tools = a.tools;
    if (a.browser && a.browser !== b.browser) c.browser = a.browser;
    if (a.server && a.server !== b.server) c.server = a.server;
    if (c.tools || c.browser || c.server) out.push(c);
  }
  return out;
}
/** One line per change for the footer: "scribe added", "mail-bot gets the browser", "backend no more". */
export function changeText(c: Change, before: Choice | undefined): string {
  const was = !!before && isChosen(before), now = isChosen({ tools: c.tools ?? before?.tools, browser: c.browser ?? before?.browser, server: c.server ?? before?.server });
  if (!was && now) return `${c.type} added`;
  if (was && !now) return `${c.type} taken off`;
  const parts: string[] = [];
  if (c.tools) parts.push(c.tools === "off" ? "no tools" : c.tools === "read" ? "tools read only" : "every tool");
  if (c.browser) parts.push(c.browser === "on" ? "the browser" : "no browser");
  return `${c.type} gets ${parts.join(" and ")}`;
}
/** Each change in turn; a type's next PUT takes the version of its last answer. Stops at the first refusal and throws its text. */
export async function saveChanges(q: WhoQuery, before: readonly Choice[], changes: readonly Change[], put: (type: string, body: Record<string, unknown>) => Promise<Choice>): Promise<void> {
  const version = new Map(before.map((c) => [c.type, c.version]));
  for (const c of changes) {
    if (c.tools && q.connection) version.set(c.type, (await put(c.type, { version: version.get(c.type), connection: q.connection, tools: c.tools })).version);
    if (c.browser && q.browser) version.set(c.type, (await put(c.type, { version: version.get(c.type), browser: q.browser, on: c.browser === "on" })).version);
    if (c.server && q.server) version.set(c.type, (await put(c.type, { version: version.get(c.type), server: q.server, on: c.server === "on" })).version);
  }
}
/** The PUT that moves a type from the direct entry of a service to its connection, in one write: the tools that it has, at least read. */
export const moveBody = (c: Pick<Choice, "tools" | "version">, connection: string) => ({ version: c.version, connection, tools: c.tools === "all" ? "all" : "read", move: true });
/** The chips of a row: each type that uses the account, with what it uses. */
export function usedChips(types: readonly Choice[]): { type: string; tools: boolean; browser: boolean }[] {
  return types.filter(isChosen).map((c) => ({ type: c.type, tools: !!c.tools && c.tools !== "off", browser: c.browser === "on" }));
}
