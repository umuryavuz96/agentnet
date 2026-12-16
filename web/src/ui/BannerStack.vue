<script setup lang="ts">
// The window's one banner stack (banners.ts): connection lost or back, the director restarting, sessions on an old
// plugin, a new app version. Mounted once per window by the new screens (NextApp.vue) and the old ones (App.vue); a
// chat window has its own. Draws over the top of the window under the title bar, above the page, the chat and the
// split, so the page does not reflow. It publishes its box (bannerBox), so a note that opens later goes below it. A
// banner that comes after an open note (keptBox) goes below the note. When a banner or the note leaves, the stack is
// placed again (restack). Banners draw in arrival order.
// Fades only; reduced motion drops that too.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "./Icon.vue";
import SetupMoveSheet from "./SetupMoveSheet.vue";
import { arrivalOrder, dropBanner, restack, type Banner, type BannerKind } from "./banners";
import { askMoveDirector, bannerBox, dismiss, keptBox, moveDirectorHome, useBanners } from "./useBanners";
import Sheet from "../next/pagekit/Sheet.vue";
import AnButton from "../next/ui/AnButton.vue";

const props = defineProps<{ hide?: readonly BannerKind[] }>();
const { banners, act } = useBanners(() => props.hide ?? []);
const drawn = computed<Banner[]>((shown) => arrivalOrder(shown ?? [], banners.value));
const open = ref<string | null>(null);
const ICON = { warn: "triangle-alert", info: "loader", ok: "circle-check" } as const;

const stack = ref<HTMLElement | null>(null);
function measure() {
  const r = stack.value?.getBoundingClientRect();
  bannerBox.value = r?.height ? { left: r.left, right: r.right, bottom: r.bottom } : null;
}
// Both run before the paint. A banner on screen never moves down: dropBanner only holds a new one off a kept box.
// The box is also published at once, so a note that opens in the same turn already sees the banner.
function entered(el: Element) { dropBanner(keptBox.value, el as HTMLElement); measure(); }
function settle() { restack([...(stack.value?.querySelectorAll<HTMLElement>(".bn") ?? [])], () => keptBox.value); measure(); }
watch(() => !keptBox.value, (gone) => { if (gone) settle(); });
let ro: ResizeObserver | undefined;
// the size changes when a banner comes or goes; a window resize also moves the centred stack
onMounted(() => { ro = new ResizeObserver(measure); ro.observe(stack.value!); addEventListener("resize", measure); });
onBeforeUnmount(() => { ro?.disconnect(); removeEventListener("resize", measure); bannerBox.value = null; });
</script>

<template>
  <div ref="stack" class="bs" aria-label="Notices">
    <TransitionGroup name="bn" @enter="entered" @after-leave="settle">
      <div v-for="b in drawn" :key="b.kind" class="bn" :class="b.tone" :data-kind="b.kind" role="status">
        <Icon :name="b.icon ?? ICON[b.tone]" :size="16" />
        <div class="tx">
          <button v-if="b.details?.length" type="button" class="hd" :aria-expanded="open === b.key" @click="open = open === b.key ? null : b.key"><b>{{ b.title }}</b></button>
          <b v-else>{{ b.title }}</b>
          <span v-if="b.text">{{ b.text }}</span>
          <ul v-if="b.details?.length && open === b.key"><li v-for="d in b.details" :key="d">{{ d }}</li></ul>
        </div>
        <button v-if="b.action" type="button" class="act" :disabled="b.action.busy" @click="act(b.action.id)">{{ b.action.label }}</button>
        <button v-if="b.dismissible" type="button" :class="b.dismissLabel ? 'act' : 'x'" :aria-label="b.dismissLabel ?? 'Dismiss'" @click="dismiss(b.key, b.dismissUrl)"><template v-if="b.dismissLabel">{{ b.dismissLabel }}</template><Icon v-else name="x" :size="14" /></button>
      </div>
    </TransitionGroup>
    <SetupMoveSheet />
    <Sheet :open="askMoveDirector" :width="420" :height="210" label="Move the director to its own folder?" @close="askMoveDirector = false">
      <b>Move the director to its own folder?</b>
      <p class="q">This stops the director for about a minute and starts it in its own folder. Its handoff is saved first.</p>
      <div class="qa"><AnButton @click="askMoveDirector = false">Cancel</AnButton><AnButton kind="danger" @click="moveDirectorHome()">Stop and start director</AnButton></div>
    </Sheet>
  </div>
</template>

<style scoped>
.bs{position:fixed;z-index:40;top:calc(var(--an-space-toolbar, 56px) + 8px);left:50%;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;width:min(calc(100% - 24px),600px);pointer-events:none}
.bn{pointer-events:auto;display:flex;align-items:flex-start;gap:10px;padding:10px 12px 10px 14px;border-radius:14px;background:var(--an-panel, var(--panel));box-shadow:inset 0 0 0 1px var(--an-line, var(--line)),0 6px 22px rgba(0,0,0,.28);color:var(--an-ink, var(--ink));font:var(--an-font-small, 13px/1.4 var(--body, system-ui))}
.bn > :first-child{flex:none;margin-top:1px}
.bn.warn > :first-child{color:var(--an-pend, var(--warn))}
.bn.ok > :first-child{color:var(--an-on, var(--on))}
.bn.info > :first-child{color:var(--an-muted, var(--muted))}
.tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.tx b{font-weight:650}
.tx span,.tx ul{color:var(--an-muted, var(--muted))}
.tx ul{margin:6px 0 0;padding:0;list-style:none;max-height:30vh;overflow:auto;display:flex;flex-direction:column;gap:3px}
.q{margin:0;flex:1;min-height:0;overflow-y:auto;font:var(--an-font-small);color:var(--an-muted)}
.qa{display:flex;justify-content:flex-end;gap:8px}
.hd{all:unset;cursor:pointer}
.act,.x{flex:none;display:inline-flex;align-items:center;justify-content:center;min-height:34px;border:0;border-radius:10px;background:transparent;color:inherit;font:600 13px/1 var(--an-sans, var(--body, system-ui));cursor:pointer}
.act{padding:0 12px;box-shadow:inset 0 0 0 1px var(--an-line, var(--line))}
.act:disabled{opacity:.6;cursor:default}
.x{width:34px;color:var(--an-muted, var(--muted))}
.act:focus-visible,.x:focus-visible,.hd:focus-visible{outline:2px solid var(--an-on, var(--on));outline-offset:2px}
.bn-enter-active,.bn-leave-active{transition:opacity .18s ease}
.bn-enter-from,.bn-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.bn-enter-active,.bn-leave-active{transition:none}}
</style>
