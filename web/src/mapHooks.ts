// What the map cards say about hooks, from the page's one stream; the map hands each node its own agent's part (mapCtx.ts).
//   GET v1/panel/hooks-live (SSE: hooks {now, agents: {name: MapHook}}, permits {agents: {name: Permit}})
import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import { url } from "./ui/api";
import type { MapHook } from "./next/chat/hooks";
import type { Permit } from "./next/chat/shelf";

export function hookFeed() {
  const hooks = shallowRef<Record<string, MapHook>>({});
  const permits = shallowRef<Record<string, Permit>>({});
  let es: EventSource | null = null;
  const open = () => {
    if (typeof EventSource === "undefined") return;
    es = new EventSource(url("v1/panel/hooks-live"));
    es.addEventListener("hooks", (e) => {
      const d = JSON.parse((e as MessageEvent).data) as { now: number; agents: Record<string, MapHook> };
      const skew = Date.now() - d.now; // starts on this page's clock
      for (const h of Object.values(d.agents)) if (h.live) h.live.since += skew;
      hooks.value = d.agents;
    });
    es.addEventListener("permits", (e) => { permits.value = (JSON.parse((e as MessageEvent).data) as { agents: Record<string, Permit> }).agents; });
    es.addEventListener("error", () => { hooks.value = {}; permits.value = {}; }); // the stream says it again when it is back
  };
  const close = () => { es?.close(); es = null; hooks.value = {}; permits.value = {}; };
  return { hooks, permits, open, close };
}
/** The map's reader: open while the map is mounted. */
export function useMapHooks() {
  const feed = hookFeed();
  onMounted(feed.open);
  onBeforeUnmount(feed.close);
  return feed;
}

const shared = hookFeed();
let users = 0;
/** Every agent's waiting ask for the Agents page rows: one stream for all rows, open while one row is mounted. */
export function useWaitingAsks() {
  onMounted(() => { if (!users++) shared.open(); });
  onBeforeUnmount(() => { if (!--users) shared.close(); });
  return shared.permits;
}
