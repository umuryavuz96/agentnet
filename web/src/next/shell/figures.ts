// The sidebar's figures from the existing stores and routes (Sidebar.swift SideFigures): asks from the live stream,
// usage from the usage poll, failing hooks, routing mode, plan name and version once a minute. A failed request keeps the last value.
import { computed, onBeforeUnmount, onMounted, reactive } from "vue";
import { api } from "../../ui/api";
import { usage, useAgentnet, useUsage } from "../../net";
import { waitingItems } from "../../waiting";
import type { Figures } from "./nav";

const slow = reactive({ failingHooks: 0, mode: null as string | null, version: null as string | null, plan: null as string | null, up: null as boolean | null });

async function load() {
  try {
    const r = await api<{ hooks: { name: string; script: string; enabled: boolean; failures: number }[] }>("v1/panel/hooks");
    slow.failingHooks = r.hooks.filter((h) => (h.failures ?? 0) > 0).length;
  } catch { /* keep */ }
  try { slow.mode = (await api<{ mode: { mode: string } | null }>("v1/panel/routing")).mode?.mode ?? null; } catch { /* keep */ }
  try { slow.plan = (await api<{ plan: string | null }>("v1/panel/stop-lines")).plan; } catch { /* keep */ }
  try { const h = await api<{ name?: string; version?: string }>("v1/health"); slow.version = h.version ?? null; slow.up = h.name === "agentnet"; }
  catch { slow.up = false; }
}

export const figures = computed<Figures>(() => ({
  asks: waitingItems.value.length,
  usagePct: usage.data?.windows.weekly.accountPct ?? null,
  failingHooks: slow.failingHooks, mode: slow.mode, version: slow.version,
}));
/** Read the minute figures now (after the server comes back). */
export const refreshFigures = () => void load();
/** The Claude plan's name for the account header ("Max"), or null when the server does not say. */
export const planName = computed(() => slow.plan);
/** The service as the sidebar foot says it: null while the first check runs. */
export const serviceUp = computed(() => slow.up);

/** Call once from the app's root component: opens the live stream and the polls, closes them on unmount. */
export function useShellData() {
  let stopNet: (() => void) | undefined, stopUsage: (() => void) | undefined, timer: ReturnType<typeof setInterval> | undefined;
  onMounted(() => { stopNet = useAgentnet(); stopUsage = useUsage(); void load(); timer = setInterval(load, 60_000); });
  onBeforeUnmount(() => { stopNet?.(); stopUsage?.(); clearInterval(timer); });
}
