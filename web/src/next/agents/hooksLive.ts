// What the map cards say about hooks, from one stream that the cards on screen share.
//   GET v1/panel/hooks-live (SSE: hooks {now, agents: {name: MapHook}})
import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import { url } from "../../ui/api";
import type { MapHook } from "../chat/hooks";

const said = shallowRef<Record<string, MapHook>>({});
let es: EventSource | null = null, users = 0;
function open() {
  es = new EventSource(url("v1/panel/hooks-live"));
  es.addEventListener("hooks", (e) => {
    const d = JSON.parse((e as MessageEvent).data) as { now: number; agents: Record<string, MapHook> };
    const skew = Date.now() - d.now; // starts on this page's clock
    for (const h of Object.values(d.agents)) if (h.live) h.live.since += skew;
    said.value = d.agents;
  });
  es.addEventListener("error", () => { said.value = {}; }); // the stream says it again when it is back
}
export function useMapHooks() {
  onMounted(() => { if (!users++ && typeof EventSource !== "undefined") open(); });
  onBeforeUnmount(() => { if (!--users) { es?.close(); es = null; said.value = {}; } });
  return said;
}
