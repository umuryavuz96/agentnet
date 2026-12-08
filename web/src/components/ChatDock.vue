<script setup lang="ts">
// The chat of the new screens (next/chat/Chat.vue) inside the old Agents page: beside the page with a draggable divider,
// or over it when there is no room for both (always on a phone). The page's address stays the truth for which chat is
// open; the chat's own parts talk through the new screens' `shell` state, which this component keeps in step with it.
// The new tokens only define --an-* names and .an-* classes, and the chat's look hangs on ".an-app" on the pane, so the
// old page keeps its look (next/tokens.test.ts holds that).
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import "../next/tokens.css";
import "../next/split/split.css";
import ChatPane from "../next/chat/ChatPane.vue";
import Divider from "../next/split/Divider.vue";
import DockSlot from "../next/split/DockSlot.vue";
import StopKey from "../next/agents/StopKey.vue";
import { shell } from "../next/shell/state";
import { useSplit } from "../next/split/useSplit";
import { DETAILS_ROOM, detailsDock, detailsMax } from "../next/split/split";
import { route } from "../router";

const props = defineProps<{
  /** the chat the address names, or none */ agent: string | null;
  /** the address asks for the chat over the page ("mode=full") */ full: boolean;
  /** the agent (row id) whose side panel is open */ inspected: string | null;
  /** what the side panel shows: a row id, "root", "team:<id>", or nothing */ details: string | null;
}>();
const emit = defineEmits<{ show: [name: string]; close: []; full: [on: boolean]; details: [id: string | null, covering: boolean] }>();

// a change of page keeps the chat on screen while the old page fades out
const here = () => route.value.page === "agents";
watch(() => [props.agent, props.full] as const, ([agent, full]) => {
  if (here()) shell.chat = agent ? { agent, beside: !full } : null;
}, { immediate: true });

// The side panel is the split's right pane where it fits (the slot teleports it into `.cd-insp`); `taken` follows its
// width, which the owner can drag.
const root = ref<HTMLElement | null>(null), insp = ref<InstanceType<typeof DockSlot> | null>(null), room = ref(0), taken = ref(DETAILS_ROOM);
const docks = computed(() => detailsDock(room.value, !!props.agent));
const holdsBoth = computed(() => detailsDock(room.value, true));
const { shown: split, leaving, width, room: chatRoom } = useSplit(() => ({ onAgents: true, room: room.value, details: props.details, docked: docks.value, taken: taken.value, holdsBoth: holdsBoth.value }), root);
const held = computed(() => split.value.docked && !!split.value.details);
const max = computed(() => detailsMax(room.value, !!props.agent));
defineExpose({ docks, holdsBoth });
// the address names a chat from the start: its pane does not come in. A pane that opens later does.
const still = ref(!!props.agent);
watch(() => split.value.mode, (mode) => { if (mode === "page") still.value = false; });
// the same for the details panel the address names (an agent's row may come after the first load)
const stillPanel = ref(!!(props.details || route.value.query.agent || route.value.query.team));
watch([held, () => props.details], ([h, d], [was]) => { if (!d || (was && !h)) stillPanel.value = false; });
// The split's mode is known only once the room is measured. Until that is on screen (data-fresh) the page's parts take
// their places for it without motion (pages/Agents.vue).
const fresh = ref(true);
// a tab, "+" or an agent's name in the chat picks another agent
watch(() => shell.chat?.agent, (a) => { if (a && a !== props.agent && here()) emit("show", a); });
// the full chat button and its keys switch the shell; the address keeps it across a reload
watch(() => shell.chat?.beside, (beside) => { if (beside !== undefined && beside === props.full && here()) emit("full", !beside); });
// the chat's Details button is the old side panel
watch(() => props.inspected, (id) => { if ((shell.inspector?.id ?? null) !== id) shell.inspector = id ? { kind: "agent", id } : null; }, { immediate: true });
watch(() => shell.inspector, (t) => { if ((t?.id ?? null) !== props.inspected) emit("details", t?.id ?? null, split.value.mode === "pane" && !holdsBoth.value); });

let ro: ResizeObserver | undefined;
onMounted(() => {
  const measure = () => { room.value = root.value!.clientWidth; shell.width = innerWidth; };
  ro = new ResizeObserver(measure); ro.observe(root.value!); measure();
  requestAnimationFrame(() => requestAnimationFrame(() => { fresh.value = false; }));
});
onBeforeUnmount(() => { ro?.disconnect(); shell.chat = null; shell.inspector = null; });
const covering = computed(() => split.value.mode === "pane");
</script>

<template>
  <div ref="root" class="cd" :data-split="split.mode" :data-held="split.full || undefined" :data-insp="held || undefined" :data-fresh="fresh || undefined" :style="{ '--insp-w': taken + 'px' }">
    <div class="cd-page" :inert="covering || undefined" :style="split.full ? { marginRight: held ? width + 20 + 'px' : `calc(${width + 20}px - var(--pad-r))` } : undefined">
      <slot :held="split.details" :docked="split.docked" :dock="split.docked ? insp?.$el : null" />
    </div>
    <section v-if="split.mode !== 'page'" class="cd-pane an-slot an-app" :data-still="still || undefined" :data-leaving="leaving.pane || undefined" :inert="leaving.pane || undefined" :style="split.mode === 'both' ? { width: width + 20 + 'px', '--pane-w': width + 'px' } : undefined" aria-label="Chat">
      <Divider v-if="split.mode === 'both'" :width="width" :room="chatRoom" />
      <ChatPane :agent="split.agent" :place="split.mode === 'both' ? 'pane' : 'main'" :full="split.full" @close="emit('close')" />
    </section>
    <DockSlot v-show="held" ref="insp" class="cd-insp" :data-still="stillPanel || undefined" :data-leaving="leaving.panel || undefined" :inert="leaving.panel || undefined" :max="max" @width="taken = $event" />
    <StopKey :window-agent="null" />
  </div>
</template>

<style scoped>
/* the page box keeps the old app's insets; the pane runs to the window's top, right and bottom edges, so the chat sits
   where it sits on the new screens (next/shell/Shell.vue) */
.cd{--pad-y:16px;--pad-r:20px;position:relative;flex:1;min-width:0;min-height:0;display:flex}
:global(.shell.embed .cd){--pad-y:12px;--pad-r:12px}
.cd-page{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.cd-page > :deep(*){flex:1;min-height:0}
/* Each pane is a slot of the split (next/split/split.css `.an-slot`, which owns its right margin): it runs to the
   window's right edge at rest (--an-slot-rest) and travels the room it takes from what stands left of it (--an-slot). */
.cd-pane{position:relative;flex:none;min-width:0;min-height:0;display:flex;flex-direction:column;margin-block:calc(-1 * var(--pad-y));--an-slot-rest:calc(-1 * var(--pad-r));--an-slot:var(--pane-w);padding:0 20px 26px}
.cd:is([data-split="both"],[data-held]) > .cd-page{padding-right:var(--an-space-gap)}
/* the map runs to the divider (drawn on the page box's last 1 px), as the new screens' map does: the page's air there
   cut the cards short of the line and read as a bar (owner 9858). Its Fit button stays where it was. */
.cd:is([data-split="both"],[data-held]) :deep(.anv-b > :is(.fm,.o3)){margin-right:calc(1px - var(--an-space-gap));border-right:0;border-top-right-radius:0;border-bottom-right-radius:0}
/* beside a chat no card shows or takes a click under the folded sidebar's icons (AGENT-971): the card layer fades out
   in the 16 px before --bleed and ends there. The map box and its dotted ground still reach the window's edge, so no
   bar shows behind the icons (AGENT-999). With no --bleed the rule cuts nothing. */
.cd:is([data-split="both"],[data-held]) :deep(.anv-b > .fm .fst){clip-path:inset(0 0 0 calc(var(--bleed,0px) - 16px));mask-image:linear-gradient(90deg,transparent calc(var(--bleed,0px) - 16px),#000 var(--bleed,0px))}
/* the map's header band stops at the divider too, so the line runs through the toolbar and the two headers read apart (owner 10283) */
.cd:is([data-split="both"],[data-held]) :deep(.anv:has(> .anv-h.ov))::before{right:calc(1px - var(--an-space-gap))}
.cd:is([data-split="both"],[data-held]) :deep(.fm .fit){right:calc(11px + var(--an-space-gap) + var(--cover,0px))}
.cd:is([data-split="both"],[data-held]) :deep(.o3-fit){right:calc(9px + var(--an-space-gap) + var(--cover,0px))}
/* covering: the page keeps its place and size under the chat, out of sight */
.cd[data-split="pane"] > .cd-page{opacity:0;pointer-events:none}
.cd[data-split="pane"] > .cd-pane{position:absolute;z-index:25;inset:calc(-1 * var(--pad-y)) calc(-1 * var(--pad-r)) calc(-1 * var(--pad-y)) 0;margin:0;padding:0 var(--pad-r) var(--pad-y) 0}
/* the details panel's pane (next/split/DockSlot.vue): right of the page, or of the chat, at the window's right edge */
.cd-insp{--an-slot-rest:calc(-1 * var(--pad-r));--an-slot:calc(var(--insp-w) - var(--pad-r))}
/* a card panel's lit top edge (a flush one has no shadow: next/split/DockSlot.vue) */
.cd-insp > :deep(.side-panel.side-panel:not([data-surface="flush"])){box-shadow:inset 0 1px 0 rgba(255,255,255,.06)}
.cd[data-insp][data-split="page"] > .cd-page{padding-right:12px}
/* right of a chat the panel stands off the chat's own reach to the window's edge, so neither moves when the other
   comes or goes: each then travels that much more */
.cd[data-split="both"] > .cd-insp{margin-left:var(--pad-r);--an-slot:var(--insp-w)}
.cd[data-insp] > .cd-pane{--an-slot:calc(var(--pane-w) + var(--pad-r))}
.cd[data-insp][data-split="pane"] > .cd-pane{right:calc(var(--insp-w) - var(--pad-r))}
/* a window too narrow for both fades the chat in; the full chat has its own transition (split.css) */
.cd[data-split="pane"]:not([data-held]) > .cd-pane:not([data-still]){animation:cd-cover .2s ease-in-out}
@keyframes cd-cover{from{opacity:0}}
@media (max-width:760px){
  .cd{--pad-y:12px;--pad-r:12px}
  .cd[data-split="pane"] > .cd-pane{inset:-12px;padding:0 4px 8px}
}
@media (prefers-reduced-motion:reduce){.cd[data-split="pane"]:not([data-held]) > .cd-pane{animation:none}}
</style>
<style>
/* the full chat's transition (next/split/split.css) moves these */
.an-vt-full .cd > .cd-insp{view-transition-name:an-split-insp}
.an-vt-full .cd:not([data-held]) > .cd-pane{view-transition-name:an-chat-side}
.an-vt-full .cd[data-held] > .cd-pane{view-transition-name:an-chat-full}
</style>
