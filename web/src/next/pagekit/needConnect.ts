// The connect window of a server need (src/net/needs.ts connectOf): the card's "Connect <service>" opens the Connections page's own window
// (ConnectSheet.vue) over the page that the owner is on. After a good sign-in the setup that names the server gets the connection in place
// of its direct server entry, in one write with move: the agent's own file when the need says `connect.agent` (PUT /v1/panel/who/agent/{agent}),
// else its identity (PUT /v1/panel/who/{type}), which every agent of that identity reads. Closing the window before that changes nothing.
import { reactive } from "vue";
import type { ConnectionView } from "../../../../src/net/connections/types";
import type { Need, NeedConnect } from "../../../../src/net/store";
import type { Intent } from "./connections";
import { moveBody, whoPath, type Choice, type WhoAnswer } from "./who";

/** The one window of the app: which agent and which need opened it. `n` counts the presses, so the same card opens it again. */
export const needConnect = reactive({ agent: "", need: null as Need | null, n: 0 });
export function askConnect(agent: string, need: Need) { needConnect.agent = agent; needConnect.need = need; needConnect.n++; }
/** When a setup got the connection here, by `<identity> <server>` or `agent <name> <server>`: until a newer need, the next thing to do is a new start. */
export const givenAt = reactive<Record<string, number>>({});
export const givenKey = (c: Pick<NeedConnect, "type" | "agent">, server: string) => `${c.agent ? `agent ${c.agent}` : c.type} ${server}`;
export const given = (n: Need): boolean => !!n.connect && (givenAt[givenKey(n.connect, n.what)] ?? 0) > n.at;
export const connectText = (n: Need): string => (n.connect ? `Connect ${n.connect.label}` : "");

type Row = Pick<ConnectionView, "name" | "service" | "state" | "added">;
/** The connection of that service that the window signs in to: a ready one first, else the newest. */
export function connectionOf(service: string, list: readonly Row[]): string | null {
  const of = list.filter((c) => c.service === service).sort((a, b) => Number(b.state === "ready") - Number(a.state === "ready") || b.added - a.added);
  return of[0]?.name ?? null;
}
/** A service with no connection yet: Connect. One that has a connection: its sign-in. The setup window's ideas use it too. */
export function intentOf(c: Pick<NeedConnect, "service">, list: readonly Row[]): Intent {
  const name = connectionOf(c.service, list);
  return name ? { kind: "tools", name } : { kind: "new", service: c.service };
}
/** The answer of the move: the identity route names `type`, the agent route names `agent`. */
export type Moved = Pick<Choice, "tools" | "version">;
/** The place that names the server gets the connection in place of its direct entry: at least read, all when it had all. The place comes from
 *  the need (src/net/needs.ts placeOf): `agent` is the agent's own file, else the identity `type`. Throws the route's text. */
export async function giveMove(c: Pick<NeedConnect, "type" | "agent">, connection: string, get: (path: string) => Promise<unknown>, put: (path: string, body: Record<string, unknown>) => Promise<Moved>): Promise<Moved> {
  if (c.agent) {
    const path = `v1/panel/who/agent/${encodeURIComponent(c.agent)}`;
    return put(path, moveBody(await get(`${path}?connection=${encodeURIComponent(connection)}`) as Moved, connection));
  }
  const choice = (await get(whoPath({ connection })) as WhoAnswer).types.find((x) => x.type === c.type);
  if (!choice) throw new Error(`The type ${c.type} has no setup that agentnet can change`);
  return put(`v1/panel/who/${encodeURIComponent(c.type)}`, moveBody(choice, connection));
}
/** What the window says after the move. `identity`: the move changed that identity, so its other agents get it too. */
export const givenLine = (agent: string, label: string, live: boolean, identity?: string): string =>
  `${agent} gets ${label} at its next start.${identity ? ` All agents of the identity ${identity} get it too.` : ""}${live ? " A restart now cuts off what it does." : ""}`;
