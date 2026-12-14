<script setup lang="ts">
// A slim tip above the board. Shown only when a director exists and prompt triage is not working. The server decides (triageState):
// no UserPromptSubmit triage hook at all (offer to add it), or the hook's last 5 log records are all "not_logged_in"/"no_claude" skips. Anything else shows nothing. "Not now" is remembered per tip in localStorage (may be blocked).
import { computed, onBeforeUnmount, onMounted, onUpdated, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import { api } from "../ui/api";
import { bannerClearance } from "../ui/banners";
import { bannerBox, keptBox } from "../ui/useBanners";

const props = defineProps<{ director: boolean; refresh: number }>();
const emit = defineEmits<{ add: []; /** how far down the shown tip reaches from its own place, 0 when it is shut */ inset: [px: number] }>();
const KEY = { add: "anv-triage-tip", key: "anv-triage-key-tip" } as const;
const triage = ref<string | null>(null), hidden = ref<Record<string, boolean>>({});
const read = (k: string) => { try { return localStorage.getItem(k) === "1"; } catch { return false; } };
hidden.value = { add: read(KEY.add), key: read(KEY.key) };

async function load() {
  try { triage.value = (await api<{ triage: string }>("v1/panel/director")).triage; } catch { triage.value = null; }
}
onMounted(load); watch(() => props.refresh, load);

const kind = computed<"add" | "key" | null>(() => (!props.director ? null : triage.value === "off" ? "add" : triage.value === "nologin" ? "key" : null));
const show = computed(() => !!kind.value && !hidden.value[kind.value]);
const last = ref<"add" | "key">("add"); // keeps the text while the tip closes
watch(kind, (k) => { if (k) last.value = k; }, { immediate: true });
// the card keeps its full height while the row is shut, so the height is known in the same turn the tip opens
const root = ref<HTMLElement | null>(null), card = ref<HTMLElement | null>(null), height = ref(0), shift = ref(0);
// its own place, without the shift it has now (also in the middle of the close)
function place() {
  const el = root.value!, r = el.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top - parseFloat(getComputedStyle(el).marginTop) };
}
// the close of the row still runs (none with reduced motion)
const closing = () => !!root.value?.getAnimations().some((a) => (a as CSSTransition).transitionProperty === "grid-template-rows");
// the box the open tip takes, so a banner that comes later goes under it. A closing tip holds it until its row is shut,
// so no banner moves through it.
function keep() {
  if (!show.value) { if (!closing()) keptBox.value = null; return; }
  const h = card.value?.offsetHeight;
  if (!root.value || !h) { keptBox.value = null; return; }
  const p = place(), top = p.top + shift.value;
  keptBox.value = { left: p.left, right: p.right, top, bottom: top + h, rise };
}
// the stack says that no banner is above the tip any more: back to its own top, at once
function rise() { if (shift.value) { shift.value = 0; keep(); } }
// The tip takes its place when it opens: under a banner that is there first. A later banner does not move it; it only
// moves up, when the banners above it are gone.
function settle() {
  if (!root.value) return;
  shift.value = show.value ? bannerClearance(bannerBox.value, place()) : 0;
  keep();
}
watch(show, settle, { flush: "post" });
let ro: ResizeObserver | undefined;
onMounted(() => { ro = new ResizeObserver(() => { height.value = card.value?.offsetHeight ?? 0; keep(); }); ro.observe(card.value!); settle(); });
onUpdated(keep); // a page that moves or narrows the tip re-renders it
// On a page change Vue unmounts at once, but the old page still fades: the box is free when the tip leaves the DOM.
onBeforeUnmount(() => {
  ro?.disconnect();
  const el = root.value, mine = keptBox.value;
  const free = () => { if (el?.isConnected) requestAnimationFrame(free); else if (keptBox.value === mine) keptBox.value = null; };
  free();
});
watch(() => (show.value ? height.value + shift.value : 0), (px) => emit("inset", px));
function dismiss() { const k = last.value; hidden.value = { ...hidden.value, [k]: true }; try { localStorage.setItem(KEY[k], "1"); } catch { /* not remembered */ } }
</script>

<template>
  <div class="tt" ref="root" :class="{ open: show }" :style="{ marginTop: shift + 'px' }" :inert="!show || undefined" @transitionend.self="keep">
    <div class="tt-in">
      <section ref="card" class="tt-c" role="status" aria-label="Prompt triage">
        <Icon name="sparkles" :size="16" class="tt-i" />
        <p v-if="last === 'add'">Prompt triage is off. It sorts each prompt and tells the director when to form a team and which model to use. Without it the director works alone.</p>
        <p v-else>Prompt triage is installed but Claude Code is not logged in, so it skips every prompt. Run claude once and log in.</p>
        <span class="tt-b">
          <button v-if="last === 'add'" type="button" class="tt-p" @click="emit('add')">Add prompt triage</button>
          <button type="button" class="tt-g" @click="dismiss">Not now</button>
        </span>
      </section>
    </div>
  </div>
</template>

<style scoped>
.tt{display:grid;grid-template-rows:0fr;opacity:0;transition:grid-template-rows .3s cubic-bezier(.2,.8,.2,1),opacity .24s var(--ease)}
.tt.open{grid-template-rows:1fr;opacity:1}
.tt:not(.open){visibility:hidden;transition:grid-template-rows .3s cubic-bezier(.2,.8,.2,1),margin-top .3s cubic-bezier(.2,.8,.2,1),opacity .24s var(--ease),visibility 0s .3s}
/* the opening reveal clips with clip-path, so the open tip never has an overflow box: its text wraps in full once the row has grown.
   Closed (row 0, hidden) keeps overflow:hidden so the folded text adds no scroll area. */
.tt-in{min-height:0;clip-path:inset(0)}
.tt:not(.open) .tt-in{overflow:hidden}
.tt-c{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;padding:8px 12px;border:1px solid color-mix(in srgb,var(--on) 40%,var(--line));--an-r:14px;--an-inset:13px;border-radius:var(--an-r);background:color-mix(in srgb,var(--on) 6%,var(--panel))}
.tt-c p{flex:1 1 260px;margin:0;font-size:13px;line-height:1.4;min-width:0}
.tt-c a{color:var(--ink);text-underline-offset:2px}
.tt-i{flex:none;color:var(--on)}
.tt-b{display:flex;gap:8px;margin-left:auto}
.tt-b button{min-height:36px;padding:0 14px;border-radius:var(--an-r-in);font:600 13px/1 var(--body);cursor:pointer}
.tt-p{border:0;background:var(--on);color:#06210f}
.tt-g{border:1px solid var(--line);background:transparent;color:var(--ink)}
.tt-b button:focus-visible,.tt-c a:focus-visible{outline:2px solid var(--on);outline-offset:2px}
@media (max-width:520px){.tt-b{width:100%}.tt-b button{flex:1;min-height:44px}}
@media (prefers-reduced-motion:reduce){.tt,.tt:not(.open){transition:none}}
</style>
