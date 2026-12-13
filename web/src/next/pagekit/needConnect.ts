// The connect window of a server need (src/net/needs.ts connectOf): the card's "Connect <service>" opens the Connections page's own window
// (ConnectSheet.vue) over the page that the owner is on. After a good sign-in the agent's type gets the connection in place of its direct
// server entry, in one write (PUT /v1/panel/who/{type} with move). Closing the window before that changes nothing.
import { reactive } from "vue";
import type { ConnectionView } from "../../../../src/net/connections/types";
import type { Need, NeedConnect } from "../../../../src/net/store";
import type { Intent } from "./connections";
import { moveBody, whoPath, type Choice, type WhoAnswer } from "./who";

/** The one window of the app: which agent and which need opened it. `n` counts the presses, so the same card opens it again. */
export const needConnect = reactive({ agent: "", need: null as Need | null, n: 0 });
export function askConnect(agent: string, need: Need) { needConnect.agent = agent; needConnect.need = need; needConnect.n++; }
/** When the type of an agent got the connection here, by `<type> <server>`: until a newer need, the next thing to do is a new start. */
export const givenAt = reactive<Record<string, number>>({});
export const givenKey = (c: NeedConnect, server: string) => `${c.type} ${server}`;
export const given = (n: Need): boolean => !!n.connect && (givenAt[givenKey(n.connect, n.what)] ?? 0) > n.at;
export const connectText = (n: Need): string => (n.connect ? `Connect ${n.connect.label}` : "");

type Row = Pick<ConnectionView, "name" | "service" | "state" | "added">;
/** The connection of that service that the window signs in to: a ready one first, else the newest. */
export function connectionOf(service: string, list: readonly Row[]): string | null {
  const of = list.filter((c) => c.service === service).sort((a, b) => Number(b.state === "ready") - Number(a.state === "ready") || b.added - a.added);
  return of[0]?.name ?? null;
}
/** A service with no connection yet: Connect. One that has a connection: its sign-in. */
export function intentOf(c: NeedConnect, list: readonly Row[]): Intent {
  const name = connectionOf(c.service, list);
  return name ? { kind: "tools", name } : { kind: "new", service: c.service };
}
/** The type gets the connection in place of its direct entry: at least read, all when it had all. Throws the route's text. */
export async function giveType(type: string, connection: string, get: (path: string) => Promise<WhoAnswer>, put: (path: string, body: Record<string, unknown>) => Promise<Choice>): Promise<Choice> {
  const choice = (await get(whoPath({ connection }))).types.find((x) => x.type === type);
  if (!choice) throw new Error(`The type ${type} has no setup that agentnet can change`);
  return put(`v1/panel/who/${encodeURIComponent(type)}`, moveBody(choice, connection));
}
/** What the window says after the move. */
export const givenLine = (agent: string, label: string, live: boolean): string =>
  `${agent} gets ${label} at its next start.${live ? " A restart now cuts off what it does." : ""}`;
