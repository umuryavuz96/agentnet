// The connections list, live: the panel stream's frame `connection` says that something changed, and the list is read again.
// A hidden tab has no stream, so it is read again after each `hello` too: the owner signs in on another tab and comes back.
import { reactive } from "vue";
import type { ConnectionView, Service } from "../../../../src/net/connections/types";
import { onHello, registerFrame } from "../../frames";
import { watchTopic } from "../../net";
import { api } from "../../ui/api";

export const conn = reactive({ list: [] as ConnectionView[], services: [] as Service[], loaded: false, err: "" });

let turn = 0, shown = false;
export async function loadConnections(): Promise<void> {
  const n = ++turn;
  try {
    const r = await api<{ connections: ConnectionView[]; services: Service[] }>("v1/panel/connections");
    if (n === turn) Object.assign(conn, { list: r.connections, services: r.services, loaded: true, err: "" });
  } catch (e) { if (n === turn) conn.err = (e as Error).message; }
}
const changed = () => { if (shown) void loadConnections(); };
registerFrame("connection", changed);
onHello(changed);

/** While the page is open. Returns the function that stops it. */
export function showConnections(): () => void {
  shown = true; watchTopic("connections", true); void loadConnections();
  return () => { shown = false; watchTopic("connections", false); };
}
