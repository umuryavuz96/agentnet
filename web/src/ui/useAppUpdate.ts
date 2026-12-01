// The desktop app's own updater (desktop/src/updater.js) as the Settings page shows it: its state, a check, and when it last looked.
import { computed, onBeforeUnmount, ref } from "vue";
import type { AppUpdateState, UpdateBridge } from "../next/desktop";
import { appUpdateView } from "./appUpdate";

/** Call in a component's setup. */
export function useAppUpdate(bridge: UpdateBridge) {
  const state = ref<AppUpdateState | null>(null), asked = ref(false);
  const take = (s: AppUpdateState | null) => { if (s) state.value = s; };
  onBeforeUnmount(bridge.onChange(take));
  void bridge.state().then(take);
  async function check() {
    asked.value = true;
    try { take(await bridge.check()); } finally { asked.value = false; }
  }
  const view = computed(() => (state.value ? appUpdateView(state.value) : null));
  const busy = computed(() => asked.value || !!view.value?.busy);
  return { state, view, busy, asked, check, restart: () => void bridge.restart() };
}
