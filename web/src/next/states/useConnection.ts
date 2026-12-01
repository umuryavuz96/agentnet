// The connection's live state: watches the stream, asks v1/health while it is not live, and counts how long that has
// lasted (only while the tab is visible: a hidden tab closes its stream on purpose). Rules: connection.ts.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { net, retryStream, staleSince } from "../../net";
import { url } from "../../ui/api";
import { connectionState, readHealth, type Health } from "./connection";

const TICK = 400, PROBE_EVERY = 3000, PROBE_TIMEOUT = 4000;

export function useConnection() {
  const health = ref<Health>(null);
  const offMs = ref(0);
  let offSince: number | null = null, asked = 0, asking = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function probe() {
    if (asking) return;
    asking = true; asked = Date.now();
    try {
      const r = await fetch(url("v1/health"), { cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT) });
      health.value = readHealth(r.status, await r.json().catch(() => null));
    } catch { health.value = "down"; }
    asking = false;
  }
  function tick() {
    const live = net.connected && !staleSince.value;
    if (live || document.hidden) { offSince = null; offMs.value = 0; if (live) health.value = null; return; }
    offSince ??= Date.now(); offMs.value = Date.now() - offSince;
    if (Date.now() - asked >= PROBE_EVERY) void probe();
  }
  onMounted(() => { tick(); timer = setInterval(tick, TICK); });
  onBeforeUnmount(() => clearInterval(timer));

  const state = computed(() => connectionState({ connected: net.connected, stale: !!staleSince.value, health: health.value, offMs: offMs.value }));
  const retry = () => { retryStream(); void probe(); };
  return { state, retry };
}
