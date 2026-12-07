// The owner's stop line per usage window, as page state (the logic of components/StopLines.vue, for a page that draws its
// own rows): GET v1/panel/stop-lines every 60 s, a draft per window, PUT of the changed lines only. Root only. A temporary
// override wins while it lasts; the saved lines apply after it ends.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { api } from "../../ui/api";
import { atText, clampLine } from "./usage";

export type StopKey = "five_hour" | "seven_day";
interface Win { key: string; pct: number; resetsAt: number | null }
export interface StopRes {
  saved: Record<StopKey, number>; lines: Record<StopKey, number> & { source: "config" | "override"; override: { limit: number; until: number; why: string } | null };
  windows: Win[]; stoppedBy: StopKey | null; plan: string | null; planWindows: StopKey[]; accountError: string | null; readAt?: number | null; min: number; max: number; error: string | null;
}
export const STOP_NAMES: Record<StopKey, string> = { five_hour: "5 hours", seven_day: "Week" };

/** The last reply, shared by every visit to the page: a new visit shows it at once while it asks again. */
const last = ref<StopRes | null>(null);
export async function loadStopLines() { last.value = await api<StopRes>("v1/panel/stop-lines"); }

export function useStopLines() {
  const d = ref<StopRes | null>(last.value), err = ref(""), draft = ref<Partial<Record<StopKey, number>>>({});
  const state = ref<"idle" | "saving" | "saved" | "error">("idle");
  async function load() { try { await loadStopLines(); d.value = last.value; err.value = ""; } catch (e) { err.value = (e as Error).message; } }
  let t: ReturnType<typeof setInterval> | undefined;
  onMounted(() => { void load(); t = setInterval(() => { if (state.value !== "saving") void load(); }, 60_000); });
  onBeforeUnmount(() => clearInterval(t));

  const cur = (k: StopKey) => draft.value[k] ?? d.value?.saved[k] ?? 95;
  const dirty = computed(() => (Object.keys(draft.value) as StopKey[]).filter((k) => draft.value[k] !== d.value?.saved[k]));
  function set(k: StopKey, v: number) {
    const n = d.value ? clampLine(v, d.value.min, d.value.max) : null;
    if (n == null) return;
    draft.value = { ...draft.value, [k]: n };
    if (state.value !== "saving") state.value = "idle";
  }
  async function save() {
    if (!dirty.value.length) return;
    state.value = "saving";
    try {
      d.value = last.value = await api<StopRes>("v1/panel/stop-lines", { method: "PUT", body: Object.fromEntries(dirty.value.map((k) => [k, draft.value[k]])) });
      draft.value = {}; state.value = "saved"; err.value = "";
    } catch (e) { state.value = "error"; err.value = (e as Error).message; }
  }
  const reset = () => { draft.value = {}; state.value = "idle"; };

  const rows = computed(() => (d.value?.planWindows ?? []).map((k) => {
    const w = d.value!.windows.find((x) => x.key === k) ?? null;
    return { k, name: STOP_NAMES[k], used: w ? w.pct : null, resets: atText(w?.resetsAt), live: d.value!.lines[k], stopped: d.value!.stoppedBy === k };
  }));
  const override = computed(() => (d.value?.lines.source === "override" ? d.value.lines.override : null));
  /** Why a window has no reading, else when the numbers were read. */
  const reading = computed(() => {
    const r = d.value;
    if (!r) return "";
    if (r.accountError) return r.accountError + (r.readAt ? ` Last reading ${atText(r.readAt)}.` : "");
    return r.readAt ? `Read ${atText(r.readAt)}.` : "";
  });
  return { d, err, state, cur, dirty, set, save, reset, rows, override, reading };
}
