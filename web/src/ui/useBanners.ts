// Feeds the window's banner stack (banners.ts): the stream's state with a 1.5 s grace and a short "back" line, the
// director's restart, sessions on an old plugin, and the desktop app's own update. One state for the whole window;
// the new screens and the old ones mount the same stack (BannerStack.vue).
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { serviceDown } from "../agentClosed";
import { net, retryStream } from "../net";
import { directorName } from "../director";
import { bridge, type AppUpdateState } from "../next/desktop";
import { director } from "../next/agents/actions";
import { actionWords, reachable, reloadAll, reloading, rowText, stale } from "../next/agents/stale";
import { bannerList, type Banner, type BannerAction, type BannerBox, type KeptBox, type BannerKind } from "./banners";

/** A drop shorter than this shows nothing, so a quick reconnect never flashes a banner. */
export const DOWN_GRACE_MS = 1500;
/** "Connection is back" stays this long. */
export const BACK_MS = 3500;

/** Where the window's stack is now (BannerStack.vue measures it). What it would cover moves below it (bannerClearance). */
export const bannerBox = shallowRef<BannerBox | null>(null);
/** The box an open note keeps (TriageTip.vue sets it). A banner that comes later takes the place under it (bannerDrop). */
export const keptBox = shallowRef<KeptBox | null>(null);

/** Keys of banners the owner closed. A banner with a new key (another count, another version) is shown again. */
export const dismissed = reactive(new Set<string>());
export const dismiss = (key: string) => { dismissed.add(key); };

/** The director is restarting: this window asked for it, or its row says it is stopping or starting. */
const restarting = () => director.restarting || ["stopping", "starting"].includes(Object.values(net.agents).find((a) => a.name === directorName())?.life ?? "");

export function useBanners(hide: () => readonly BannerKind[] = () => []) {
  const down = ref(false), back = ref(false);
  let grace: ReturnType<typeof setTimeout> | undefined, backTimer: ReturnType<typeof setTimeout> | undefined;
  const appUpdate = ref<AppUpdateState | null>(null);
  let off: (() => void) | undefined;

  watch(() => serviceDown(net), (d) => {
    clearTimeout(grace);
    if (d) { clearTimeout(backTimer); back.value = false; grace = setTimeout(() => { down.value = true; }, DOWN_GRACE_MS); return; }
    // only a banner that was shown gets a "back" line
    if (down.value) { down.value = false; back.value = true; backTimer = setTimeout(() => { back.value = false; }, BACK_MS); }
  }, { immediate: true });

  onMounted(() => {
    const u = bridge()?.update;
    if (!u) return;
    off = u.onChange((s) => { appUpdate.value = s; });
    void u.state().then((s) => { if (s) appUpdate.value = s; });
  });
  onBeforeUnmount(() => { clearTimeout(grace); clearTimeout(backTimer); off?.(); });

  const banners = computed<Banner[]>(() => bannerList({
    down: down.value, back: back.value, lastFrameAt: net.lastFrameAt, restarting: restarting(),
    stale: { count: stale.value.length, reachable: reachable(stale.value), lines: stale.value.map((s) => `${s.name}: ${rowText(s)}`), busy: reloading.busy, words: actionWords(stale.value) },
    appUpdate: appUpdate.value?.phase === "ready" && appUpdate.value.version ? { version: appUpdate.value.version } : null,
    dismissed, hide: hide(),
  }));

  function act(id: BannerAction) {
    if (id === "retry") retryStream();
    else if (id === "reload") void reloadAll();
    else void bridge()?.update?.restart();
  }
  return { banners, act };
}
