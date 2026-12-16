// Feeds the window's banner stack (banners.ts): the stream's state with a 1.5 s grace and a short "back" line, the
// director's restart, sessions on an old plugin, and the desktop app's own update. One state for the whole window;
// the new screens and the old ones mount the same stack (BannerStack.vue).
import { moveOffer, openMove, refreshMoveOffer } from "./setupMove";
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { serviceDown } from "../agentClosed";
import { net, retryStream } from "../net";
import { directorName } from "../director";
import { bridge, type AppUpdateState } from "../next/desktop";
import { watchDirectorRestart } from "../next/agents/actions";
import { actionWords, reachable, reloadAll, reloading, rowText, stale } from "../next/agents/stale";
import { api } from "./api";
import { bannerList, restartOn, type PostUpdateNotice, type Banner, type BannerAction, type BannerBox, type KeptBox, type BannerKind } from "./banners";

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
export const dismiss = (key: string, url?: string) => { dismissed.add(key); if (url) void api(url, { method: "POST", body: {} }).catch(() => { /* the banner stays closed in this window */ }); };

/** The notice of the one-time step after an update, and the question before its button stops the director. */
const postUpdate = ref<PostUpdateNotice | null>(null);
export const askMoveDirector = ref(false);
const lookPost = () => api<{ notice: PostUpdateNotice | null }>("v1/panel/post-update").then((r) => { postUpdate.value = r.notice; }).catch(() => { /* an older server has no notice */ });
/** The confirmed button: the director writes its handoff, stops and starts again in its own folder (the same restart as Restart fresh).
 *  The notice is read again when the restart ends: before that the old director still runs outside its folder. */
export const moveDirectorHome = (poll?: number) => { askMoveDirector.value = false; return api("v1/panel/post-update/move-director", { method: "POST", body: {} }).then(() => watchDirectorRestart(poll)).then(lookPost).catch(() => { /* the director card shows why */ }); };

/** The director's own row: the live one of its name, else the last. */
const directorRow = () => Object.values(net.agents).find((a) => a.name === directorName());
const restarting = () => restartOn(directorRow());

export function useBanners(hide: () => readonly BannerKind[] = () => []) {
  const down = ref(false), back = ref(false), tick = ref(Date.now());
  let clock: ReturnType<typeof setInterval> | undefined; // the elapsed seconds of a restart
  // when the banner first showed (the handoff before it is not counted)
  const restartSince = ref(0);
  watch(restarting, (r) => { restartSince.value = r ? Date.now() : 0; tick.value = Date.now(); }, { immediate: true });
  let grace: ReturnType<typeof setTimeout> | undefined, backTimer: ReturnType<typeof setTimeout> | undefined;
  const appUpdate = ref<AppUpdateState | null>(null);
  let off: (() => void) | undefined;

  watch(() => serviceDown(net), (d) => {
    clearTimeout(grace);
    if (d) { clearTimeout(backTimer); back.value = false; grace = setTimeout(() => { down.value = true; }, DOWN_GRACE_MS); return; }
    // only a banner that was shown gets a "back" line
    if (down.value) { down.value = false; back.value = true; backTimer = setTimeout(() => { back.value = false; }, BACK_MS); }
  }, { immediate: true });

  // a director that comes up by any road (this banner, Resume on its card) has changed where it runs: read the notice again
  watch(() => Object.values(net.agents).find((a) => a.name === directorName())?.life, (l) => { if (l === "live") void lookPost(); });

  onMounted(() => {
    clock = setInterval(() => { if (restartSince.value) tick.value = Date.now(); if (Date.now() % 10000 < 1000) void refreshMoveOffer(); }, 1000);
    void lookPost(); void refreshMoveOffer();
    const u = bridge()?.update;
    if (!u) return;
    off = u.onChange((s) => { appUpdate.value = s; });
    void u.state().then((s) => { if (s) appUpdate.value = s; });
  });
  onBeforeUnmount(() => { clearInterval(clock); clearTimeout(grace); clearTimeout(backTimer); off?.(); });

  const banners = computed<Banner[]>(() => bannerList({
    down: down.value, back: back.value, lastFrameAt: net.lastFrameAt, restarting: restarting(), restartingFor: restartSince.value ? Math.max(0, Math.floor((Math.max(tick.value, restartSince.value) - restartSince.value) / 1000)) : undefined,
    stale: { count: stale.value.length, reachable: reachable(stale.value), lines: stale.value.map((s) => `${s.name}: ${rowText(s)}`), busy: reloading.busy, words: actionWords(stale.value) },
    appUpdate: appUpdate.value?.phase === "ready" && appUpdate.value.version ? { version: appUpdate.value.version } : null,
    postUpdate: postUpdate.value, setupMove: moveOffer.value, dismissed, hide: hide(),
  }));

  function act(id: BannerAction) {
    if (id === "retry") retryStream();
    else if (id === "reload") void reloadAll();
    else if (id === "move-director") askMoveDirector.value = true;
    else if (id === "preview-setup-move") void openMove();
    else void bridge()?.update?.restart();
  }
  return { banners, act };
}
