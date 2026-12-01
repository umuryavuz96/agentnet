// A clock for the times that count up in the chat; it runs only while `live` says something is counting.
import { onBeforeUnmount, ref, watch } from "vue";

export function useNow(every: number, live: () => boolean) {
  const now = ref(Date.now());
  let t: ReturnType<typeof setInterval> | undefined;
  watch(live, (on) => {
    clearInterval(t);
    if (on) { now.value = Date.now(); t = setInterval(() => (now.value = Date.now()), every); }
  }, { immediate: true });
  onBeforeUnmount(() => clearInterval(t));
  return now;
}
