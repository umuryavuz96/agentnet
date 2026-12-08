// What the map cards say about hooks, from the page's one stream; the map hands each node its own agent's part (mapCtx.ts).
//   GET v1/panel/hooks-live (SSE: hooks {now, agents: {name: MapHook}})
import { onBeforeUnmount, onMounted, shallowRef } from "vue";
import { url } from "./ui/api";
import type { MapHook } from "./next/chat/hooks";

export function hookFeed() {
  const hooks = shallowRef<Record<string, MapHook>>({});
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
    es.addEventListener("error", () => { hooks.value = {}; }); // the stream says it again when it is back
  };
  const close = () => { es?.close(); es = null; hooks.value = {}; };
  return { hooks, open, close };
}
/** The map's reader: open while the map is mounted. */
export function useMapHooks() {
  const feed = hookFeed();
  onMounted(feed.open);
  onBeforeUnmount(feed.close);
  return feed.hooks;
}
