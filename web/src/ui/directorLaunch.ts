// The director's start and restart as the page sees them: one shared state, so every card, row and the setup show the same word.
// Memory only. The server decides (GET v1/panel/director: launch + restart); this file polls it while a start runs and counts seconds.
import { computed, reactive, ref, watch } from "vue";
import { api, toast } from "./api";
import { director } from "../next/agents/actions";

interface Launch { state: "idle" | "starting" | "waiting" | "connected" | "failed"; stage?: string | null; startedAt: number | null; deadlineAt: number | null; error?: string }
interface Restart { state: "idle" | "handoff" | "stopping" | "starting" | "done" | "failed"; at: number; detail?: string }

const st = reactive({ launch: null as Launch | null, restart: null as Restart | null, since: 0 });
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | undefined, polling = false;

/** The same rule as the server's launchBusy: booting, or at its idle prompt waiting for hello. A dialog that needs the owner is not busy. */
const bootBusy = (l: Launch | null, t: number) => !!l && l.deadlineAt != null && t <= l.deadlineAt && (l.state === "starting" || (l.state === "waiting" && l.stage === "hello"));
const restartBusy = (r: Restart | null) => r?.state === "handoff" || r?.state === "stopping" || r?.state === "starting";

export async function refreshLaunch(): Promise<void> {
  try {
    const d = await api<{ launch?: Launch; restart?: Restart }>("v1/panel/director");
    st.launch = d.launch ?? null; st.restart = d.restart ?? null;
    if (restartBusy(st.restart) && !st.since) st.since = Date.now();
    if (!restartBusy(st.restart)) st.since = 0;
  } catch { /* agentnet away a moment: keep what is shown */ }
}
/** Poll once a second while a start or restart runs; it stops by itself when both end. Safe to call again. */
export function trackLaunch(): void {
  if (polling) return;
  polling = true; now.value = Date.now();
  timer = setInterval(async () => {
    now.value = Date.now();
    await refreshLaunch();
    if (!busy.value && !director.restarting) { clearInterval(timer); polling = false; }
  }, 1000);
}
/** The server owns the launch state, so a page reads it even when no click on it started the start (auto-start, Telegram, a root restart). */
export const pollMs = { slow: 3000 };
let slow: ReturnType<typeof setTimeout> | undefined;
// one timer for the page, and each wait reads pollMs.slow again: a change of it holds from the next poll on
function watchServer(): void {
  if (slow) return;
  const tick = () => { if (!polling) void refreshLaunch().then(() => { if (busy.value) trackLaunch(); }); slow = setTimeout(tick, pollMs.slow); };
  void refreshLaunch().then(() => { if (busy.value) trackLaunch(); });
  slow = setTimeout(tick, pollMs.slow);
}
const busy = computed(() => bootBusy(st.launch, now.value) || restartBusy(st.restart) || director.restarting);
const kind = computed<"start" | "restart" | null>(() => (restartBusy(st.restart) || director.restarting ? "restart" : bootBusy(st.launch, now.value) ? "start" : null));
const seconds = computed(() => {
  const from = kind.value === "restart" ? st.since || null : st.launch?.startedAt ?? null;
  return from ? Math.max(0, Math.floor((now.value - from) / 1000)) : 0;
});

/** `word` is "Starting… 12 s" or "Restarting… 12 s"; `error` is why a start ended without the director (after its deadline). */
export function useDirectorLaunch() {
  watchServer();
  return {
    busy,
    word: computed(() => (kind.value ? `${kind.value === "restart" ? "Restarting" : "Starting"}… ${seconds.value} s` : null)),
    error: computed(() => (!busy.value && st.launch?.state === "failed" ? st.launch.error ?? "The director did not start." : null)),
    track: () => { void refreshLaunch().then(trackLaunch); trackLaunch(); },
  };
}
// a start that ends without the director (deadline, dialog, crash): say why once
watch(busy, (b, was) => { if (was && !b && st.launch?.state === "failed") toast(st.launch.error ?? "The director did not start."); });
watch(() => director.restarting, (r) => { if (r) trackLaunch(); });
