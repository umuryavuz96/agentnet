// The connections list, live: the panel stream's frame `connection` says that something changed, and the list is read again.
// A hidden tab has no stream, so it is read again after each `hello` too: the owner signs in on another tab and comes back.
// The agents' browsers come with it (docs/api.md "Browsers"): the frame `browser` says that a browser.json changed (also a lost
// sign-in), and the frame `sign-in` carries each change of a sign-in window. After a reload the open or last window of each browser is
// read from its route, so the page shows the same state.
import { reactive } from "vue";
import type { BrowserView, SignInView } from "../../../../src/net/browser/types";
import type { RoomView } from "./connections";
import type { ConnectionView, ServiceView } from "../../../../src/net/connections/types";
import { onHello, registerFrame } from "../../frames";
import { watchTopic } from "../../net";
import { api } from "../../ui/api";

export const conn = reactive({
  list: [] as ConnectionView[], services: [] as ServiceView[], browsers: [] as BrowserView[],
  /** the open or last sign-in window of each browser, by browser name */
  signIns: {} as Record<string, SignInView>,
  /** whether a browser in a box can start here, and why not (docs/api.md "Browser in a box") */
  box: { ready: false, reason: null as string | null },
  /** room for awake browsers (docs/api.md "Room"); null until the list is read */
  room: null as RoomView | null,
  /** a browser whose open sign-in the Connections page shows when it opens: another page asks for it (the question's Allow) */
  show: null as string | null,
  loaded: false, err: "",
});

let turn = 0, shown = false;
export async function loadConnections(): Promise<void> {
  const n = ++turn;
  try {
    const [r, b] = await Promise.all([
      api<{ connections: ConnectionView[]; services: ServiceView[] }>("v1/panel/connections"),
      api<{ browsers: BrowserView[]; box?: { ready: boolean; reason: string | null }; room?: RoomView }>("v1/panel/browsers"),
    ]);
    const runs = await Promise.all(b.browsers.map((x) => api<{ signIn: SignInView | null }>(`v1/panel/browsers/${x.name}/sign-in`).then((s) => s.signIn, () => null)));
    if (n !== turn) return;
    const signIns: Record<string, SignInView> = {};
    for (const v of runs) if (v) signIns[v.browser] = newer(conn.signIns[v.browser], v);
    Object.assign(conn, { list: r.connections, services: r.services, browsers: b.browsers, signIns, box: b.box ?? { ready: false, reason: null }, room: b.room ?? null, loaded: true, err: "" });
  } catch (e) { if (n === turn) conn.err = (e as Error).message; }
}
/** A frame can come before an answer that was read earlier: keep the later state of the same window. */
const newer = (had: SignInView | undefined, v: SignInView) => (had && had.started === v.started && (had.ended ?? Infinity) <= (v.ended ?? Infinity) && had.ended !== null && v.ended === null ? had : v);
/** A sign-in that a route answered or a frame carried. */
export function noteSignIn(v: SignInView): void { conn.signIns = { ...conn.signIns, [v.browser]: newer(conn.signIns[v.browser], v) }; }

const changed = () => { if (shown) void loadConnections(); };
registerFrame("connection", changed);
registerFrame("browser", changed);
// An ended window comes with the list read again, so its row never leaves the list while the check's result is on the way.
registerFrame("sign-in", (d) => { if (!shown) return; const v = d.signIn as SignInView | undefined; if (!v) return; if (v.ended) void loadConnections(); else noteSignIn(v); });
onHello(changed);

/** While the page is open. Returns the function that stops it. */
export function showConnections(): () => void {
  shown = true; watchTopic("connections", true); watchTopic("browsers", true); void loadConnections();
  return () => { shown = false; watchTopic("connections", false); watchTopic("browsers", false); };
}
