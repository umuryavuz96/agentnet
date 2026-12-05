// A clock for the times that count up in the chat; it runs only while `live` says something is counting. A window that
// is not in front (ambient.ts) counts once a second at most.
import { onBeforeUnmount, ref, watch } from "vue";
import { ambient } from "../../ambient";

export function useNow(every: number, live: () => boolean) {
  const now = ref(Date.now());
  let t: ReturnType<typeof setInterval> | undefined;
  watch(() => (live() ? (ambient.value ? every : Math.max(every, 1000)) : 0), (ms) => {
    clearInterval(t);
    if (ms) { now.value = Date.now(); t = setInterval(() => (now.value = Date.now()), ms); }
  }, { immediate: true });
  onBeforeUnmount(() => clearInterval(t));
  return now;
}
