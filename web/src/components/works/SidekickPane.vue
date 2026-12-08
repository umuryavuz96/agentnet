<script setup lang="ts">
// The shell's one Sidekick pane (docs/plans/goal-handover-and-sidekick-split-2026-12-08.md 7 and 8): the right column of every
// page, outside the page transition, so a change of page never remounts it. The address says what it shows (works/panel.ts).
// It takes its width first and the page splits the rest; where that leaves too little it floats; a phone gets a sheet; `sk=full`
// covers the content right of the sidebar. It owns the pane's keys: ⌘⇧K, ⌘⇧F and Esc.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import "../../next/tokens.css";
import DockSlot from "../../next/split/DockSlot.vue";
import WorkPanel from "./WorkPanel.vue";
import { fullKey, sidekickDocks, sidekickMax } from "../../next/split/split";
import { shell } from "../../next/shell/state";
import { openChat } from "../../next/pagekit/open";
import { route } from "../../router";
import { HOME, away, dismiss, isFull, setFull, shownKey, toggleHome, up } from "../../works/panel";
import { detach } from "../../works/detached";
import { works } from "../../works/store";

const props = defineProps<{ /** what the sidebar takes from the window */ side: number }>();

const mq = matchMedia("(max-width:760px)"), phone = ref(mq.matches), win = ref(innerWidth);
const measure = () => { phone.value = mq.matches; win.value = innerWidth; };
const room = computed(() => win.value - props.side);
const open = computed(() => shownKey.value !== null && !away.on);
const full = computed(() => open.value && !phone.value && isFull.value);
const fits = computed(() => !phone.value && sidekickDocks(room.value));
const docked = computed(() => fits.value && !full.value);
const max = computed(() => sidekickMax(room.value, !!shell.chat));
const taken = ref(560);
// a pane the address names from the start does not come in; one that opens later does
const still = ref(open.value);

let returnTo: HTMLElement | null = null;
watch(open, (on) => {
  if (on) { returnTo = document.activeElement as HTMLElement | null; return; }
  still.value = false;
  const t = returnTo; returnTo = null;
  void nextTick(() => { if (t?.isConnected && document.activeElement === document.body) t.focus({ preventScroll: true }); });
});
watch(() => open.value && phone.value, (sheet) => { document.documentElement.style.overflow = sheet ? "hidden" : ""; });
// a Status line cites a chat message: off the Agents page, go to that chat (pages/Agents.vue does it there)
watch(() => works.cite?.n, () => { const c = works.cite; if (c && route.value.page !== "agents") openChat(c.agent); });

/** Full screen and back, as a picture that grows from the pane's edge (next/split/split.css). */
function flip(on: boolean) {
  const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> } };
  if (!doc.startViewTransition || matchMedia("(prefers-reduced-motion:reduce)").matches) { setFull(on); return; }
  doc.documentElement.style.setProperty("--an-full-shift", `${Math.max(0, room.value - taken.value)}px`);
  doc.documentElement.classList.add("an-vt-sk");
  void doc.startViewTransition(async () => { setFull(on); await nextTick(); }).finished.finally(() => doc.documentElement.classList.remove("an-vt-sk"));
}

// Esc, one layer a press: a menu or dialog first, a field drops its focus, then one level up, then out of full, then shut
function key(e: KeyboardEvent) {
  if (e.repeat || e.defaultPrevented) return;
  if (e.shiftKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); toggleHome(); return; }
  if (!open.value) return;
  const t = e.target as HTMLElement | null, inside = !!t?.closest?.("[data-sidekick]");
  if (inside && !phone.value && fullKey(e, false)) { e.preventDefault(); flip(!full.value); return; }
  if (e.key !== "Escape") return;
  // outside the pane it takes Esc only when nothing else holds it: no focus, and no other side panel
  if (!inside && (t !== document.body || document.querySelector(".side-panel:not([data-sidekick])"))) return;
  if (document.querySelector('[role="menu"],[role="alertdialog"]')) return;
  if (inside && t!.matches("input, textarea, [contenteditable='true']")) { e.preventDefault(); t!.blur(); return; }
  e.preventDefault();
  if (shownKey.value !== HOME) up(); else if (full.value) flip(false); else dismiss();
}
onMounted(() => { addEventListener("resize", measure); addEventListener("keydown", key); });
onBeforeUnmount(() => { removeEventListener("resize", measure); removeEventListener("keydown", key); document.documentElement.style.overflow = ""; });
</script>

<template>
  <!-- the column keeps its width under the full screen, so the page below does not change size -->
  <div class="sk-col" :style="full && fits ? { width: taken + 'px' } : undefined">
    <div v-if="open && phone" class="sk-scrim" @click="dismiss" />
    <Transition :name="phone ? 'sk-sheet' : 'sk-side'">
      <DockSlot v-if="open" class="sk-pane" :class="{ full, float: !docked && !full }" :docked="docked" :max="max" :data-still="still || undefined" :style="{ '--an-slot': taken + 'px' }" @width="(px: number) => { if (!full) taken = px; }">
        <WorkPanel :target="shownKey!" :sheet="phone" :full="full" @close="dismiss" @full="flip(!full)" @detach="detach" />
      </DockSlot>
    </Transition>
  </div>
</template>

<style scoped>
.sk-col{display:flex;min-width:0;min-height:0}
.sk-pane.an-dock > :deep(.side-panel.side-panel){min-width:440px;height:100%}
/* too narrow to take room: a clear box over the window with the panel at its right side */
.sk-pane.float{position:fixed;inset:0;z-index:55;pointer-events:none}
.sk-pane.float > :deep(.side-panel){pointer-events:auto}
.sk-pane.full{position:fixed;top:0;right:0;bottom:0;left:var(--side-w,0px);z-index:45}
.sk-pane.full > :deep(.side-panel.side-panel){position:absolute;inset:0;width:auto;max-width:none;border:0;border-left:1px solid var(--line);border-radius:0;box-shadow:none}
.sk-scrim{position:fixed;inset:0;z-index:60}
/* docked it travels as the split's panes do (split.css .an-slot); floating it slides a little and fades */
.sk-pane.an-dock.sk-side-leave-active{--an-slot-out:1}
.sk-pane.float:is(.sk-side-enter-active,.sk-side-leave-active){transition:transform .3s cubic-bezier(.2,.8,.2,1),opacity .2s ease}
.sk-pane.float:is(.sk-side-enter-from,.sk-side-leave-to){transform:translateX(24px);opacity:0}
.sk-sheet-enter-active > :deep(.side-panel),.sk-sheet-leave-active > :deep(.side-panel){transition:transform .32s cubic-bezier(.2,.8,.2,1)}
.sk-sheet-enter-active,.sk-sheet-leave-active{transition:opacity .32s ease}
.sk-sheet-enter-from > :deep(.side-panel),.sk-sheet-leave-to > :deep(.side-panel){transform:translateY(100%)}
@media (max-width:760px){.sk-col{display:contents}}
@media (prefers-reduced-motion:reduce){
  .sk-pane.an-dock.sk-side-leave-active{--an-slot-out:0;opacity:0}
  .sk-pane.float:is(.sk-side-enter-active,.sk-side-leave-active){transition:opacity .15s}
  .sk-pane.float:is(.sk-side-enter-from,.sk-side-leave-to){transform:none}
  .sk-sheet-enter-active > :deep(.side-panel),.sk-sheet-leave-active > :deep(.side-panel){transition:none}
  .sk-sheet-enter-from,.sk-sheet-leave-to{opacity:0}
  .sk-sheet-enter-from > :deep(.side-panel),.sk-sheet-leave-to > :deep(.side-panel){transform:none}
}
</style>
<style>
.an-vt-sk .sk-pane:not(.full) > .side-panel{view-transition-name:an-sk-side}
.an-vt-sk .sk-pane.full > .side-panel{view-transition-name:an-sk-full}
</style>
