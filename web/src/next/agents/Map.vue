<script setup lang="ts">
// The team map (FiberMapView.swift): the tree of bosses and reports on a dot ground that runs to the window's edges,
// panned by drag or wheel and zoomed 0.4 to 2. A click selects a card and opens its popover; a double click opens the
// agent's chat in its own window; a right click shows the row menu. The camera moves the tree as one picture
// (transform only); map.ts holds the numbers.
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, watch } from "vue";
import { net, teams, type AgentRow } from "../../net";
import { agentHue } from "../../components/chat/agentHue";
import Menu from "../ui/Menu.vue";
import type { MenuItem } from "../ui/menu";
import { openChatWindow } from "../chat/windows";
import MapNode from "./MapNode.vue";
import MapPopover from "./MapPopover.vue";
import MapFeed from "./MapFeed.vue";
import { mapKey } from "./mapCtx";
import { chatBeside, closeTerminal, showDetails, restartItems } from "./actions";
import { isGone, ROOT } from "./agent";
import { buildTree, centerCam, fitCam, linkPath, linksOf, nodeOf, popoverPlace, quietTeams, screenRect, wheelFactor, zoomAt, ZOOM_STEP, type Cam, type Rect } from "./map";

const p = defineProps<{ selected: string | null; team: string | null; /** the window is wide enough for the wide message card */ wide: boolean }>();
const emit = defineEmits<{ select: [string | null]; team: [string] }>();

const tree = computed(() => buildTree(Object.values(net.agents), teams.list));
const top = computed(() => nodeOf(tree.value));
const quiet = computed(() => quietTeams(teams.list, tree.value));
const chosen = computed(() => (p.selected ? [...tree.value.rows.values()].find((a) => a.id === p.selected) ?? null : null));
const chosenTeam = computed(() => (chosen.value ? tree.value.teamOf.get(chosen.value.name)?.name ?? null : null));

// ----- boxes and links, in tree coordinates (offsets, so the camera's transform does not move them) -----
const view = ref<HTMLElement | null>(null), content = ref<HTMLElement | null>(null);
const size = ref({ w: 0, h: 0 }), natural = ref({ w: 0, h: 0 }), lead = ref(0);
const boxes = new Map<string, Rect>();
const lines = ref<{ key: string; d: string; hue: string | null; child: string | null; busy: boolean }[]>([]);
function measure() {
  const root = content.value;
  if (!root || !view.value) return;
  boxes.clear();
  for (const el of root.querySelectorAll<HTMLElement>("[data-box]")) {
    let x = 0, y = 0, e: HTMLElement | null = el;
    while (e && e !== root) { x += e.offsetLeft; y += e.offsetTop; e = e.offsetParent as HTMLElement | null; }
    boxes.set(el.dataset.box!, { x, y, w: el.offsetWidth, h: el.offsetHeight });
  }
  natural.value = { w: root.offsetWidth, h: root.offsetHeight };
  const next = linksOf(tree.value).flatMap((l) => {
    const a = boxes.get(l.from), b = boxes.get(l.to);
    return a && b ? [{ key: `${l.from}>${l.to}`, d: linkPath(a, b, l.elbow), hue: l.hue ? `hsl(${agentHue(l.hue)} var(--an-hue-s) var(--an-hue-l))` : null, child: l.child, busy: !!l.child && tree.value.rows.get(l.child)?.state === "working" }] : [];
  });
  if (JSON.stringify(next) !== JSON.stringify(lines.value)) lines.value = next;
}
let frame = 0;
const remeasure = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { measure(); void place(); }); };

// ----- camera -----
const cam = ref<Cam>({ x: 0, y: 0, k: 1 });
/** How the last camera change travels: a drag and the wheel at once, Fit and zoom on a .25 s ease, centring on a spring. */
const travel = ref<"" | "fit" | "spring">("");
let manual = false;
const move = (c: Cam, how: "" | "fit" | "spring") => { travel.value = how; cam.value = c; };
const fit = (how: "" | "fit" = "fit") => { manual = false; if (size.value.w && natural.value.w) move(fitCam(size.value, natural.value, lead.value), how); };
const zoom = (f: number) => { manual = true; move(zoomAt(cam.value, f, { x: size.value.w / 2, y: size.value.h / 2 }), "fit"); };
defineExpose({ fit: () => fit(), zoomIn: () => zoom(ZOOM_STEP), zoomOut: () => zoom(1 / ZOOM_STEP) });

/** The selected card the camera keeps in the middle; set a moment after the click, so a double click still lands. */
const centred = ref<string | null>(null);
function centre(how: "" | "spring") {
  const r = centred.value ? boxes.get(centred.value) : null;
  if (r) { manual = true; move(centerCam(cam.value, r, size.value, lead.value), how); }
}
let wait: ReturnType<typeof setTimeout> | undefined;
watch(() => chosen.value?.name ?? null, (name) => {
  clearTimeout(wait); centred.value = null; spot.value = null;
  if (name) wait = setTimeout(() => { centred.value = name; measure(); centre("spring"); void place(); }, 280);
});
watch([() => natural.value.w, () => natural.value.h], () => { if (centred.value) centre("spring"); else if (!manual) fit(""); });
watch(() => [size.value.w, size.value.h], () => { if (centred.value) centre("spring"); else if (!manual) fit(""); void place(); });

// ----- the popover -----
const pop = ref<InstanceType<typeof MapPopover> | null>(null);
const spot = ref<{ x: number; y: number; maxH: number | null } | null>(null);
const popWidth = computed(() => Math.max(260, Math.min(360, size.value.w - lead.value - 24)));
async function place() {
  await nextTick();
  const name = centred.value, card = name ? boxes.get(name) : null, el = pop.value;
  if (!name || !card || !el) return;
  const others = [...boxes].filter(([k]) => k !== name && !k.startsWith("team:")).map(([, r]) => screenRect(r, cam.value));
  const next = popoverPlace(screenRect(card, cam.value), others, { w: popWidth.value, h: el.natural() }, size.value, lead.value);
  const cur = spot.value;
  if (!cur || cur.x !== next.x || cur.y !== next.y || cur.maxH !== next.maxH) spot.value = next;
}
watch(cam, () => void place());

// ----- pointer and wheel -----
function wheel(e: WheelEvent) {
  if ((e.target as Element).closest(".pop, .feed")) return;
  e.preventDefault();
  manual = true;
  const r = view.value!.getBoundingClientRect(), line = e.deltaMode === 1 ? 16 : 1;
  if (e.metaKey || e.ctrlKey) move(zoomAt(cam.value, wheelFactor(e.deltaY * line), { x: e.clientX - r.left, y: e.clientY - r.top }), "");
  else move({ ...cam.value, x: cam.value.x - e.deltaX * line, y: cam.value.y - e.deltaY * line }, "");
}
let drag: { x: number; y: number; cx: number; cy: number; moved: boolean; id: number } | null = null;
let dragged = false;
function down(e: PointerEvent) {
  dragged = false;
  if (e.button !== 0 || (e.target as Element).closest(".pop, .foot")) return;
  drag = { x: e.clientX, y: e.clientY, cx: cam.value.x, cy: cam.value.y, moved: false, id: e.pointerId };
}
function drift(e: PointerEvent) {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved) { if (Math.hypot(dx, dy) < 4) return; drag.moved = true; view.value!.setPointerCapture(drag.id); }
  manual = true;
  move({ ...cam.value, x: drag.cx + dx, y: drag.cy + dy }, "");
}
const up = () => { dragged = !!drag?.moved; drag = null; };
const ground = (e: Event) => !(e.target as Element).closest("[data-box], .pop, .foot");
const groundClick = (e: MouseEvent) => { if (!dragged && ground(e)) emit("select", null); };
const groundDouble = (e: MouseEvent) => { if (ground(e)) fit(); };
// the browser scrolls a clipped box to show a focused card; the camera is the only thing that moves the tree
const unscroll = () => { const v = view.value!; if (v.scrollLeft || v.scrollTop) { v.scrollLeft = 0; v.scrollTop = 0; } };

// ----- cards -----
const menuAt = ref<{ x: number; y: number } | null>(null), menuFor = ref<AgentRow | null>(null);
const items = computed<MenuItem[]>(() => {
  const a = menuFor.value;
  if (!a) return [];
  return [
    { label: "Open Chat", icon: "panel-right", run: () => chatBeside(a.name) },
    { label: "Open Chat in New Window", icon: "app-window", run: () => openChatWindow(a.name) },
    { label: "Show Details", icon: "info", keys: "⌥⌘I", run: () => showDetails(a) },
    { label: "Close Terminal Window", icon: "x", sep: true, disabled: isGone(a), run: () => void closeTerminal(a.name) },
    ...restartItems(a),
  ];
});
provide(mapKey, {
  agent: (name) => tree.value.rows.get(name),
  isSelected: (a) => p.selected === a.id,
  isTeam: (id) => p.team === id,
  click: (a, e) => { if (dragged || e.detail > 1) return; emit("select", p.selected === a.id ? null : a.id); },
  open: (a) => { emit("select", a.id); openChatWindow(a.name); },
  menu: (a, e) => { menuFor.value = a; menuAt.value = { x: e.clientX, y: e.clientY }; },
  team: (id) => { if (!dragged) emit("team", id); },
});
function key(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.defaultPrevented || menuAt.value || !p.selected) return;
  e.preventDefault(); emit("select", null);
}

let sizes: ResizeObserver | undefined, edits: MutationObserver | undefined;
onMounted(() => {
  const v = view.value!;
  lead.value = parseFloat(getComputedStyle(v).getPropertyValue("--lead")) || 0;
  sizes = new ResizeObserver(() => {
    lead.value = parseFloat(getComputedStyle(v).getPropertyValue("--lead")) || 0;
    if (size.value.w !== v.clientWidth || size.value.h !== v.clientHeight) size.value = { w: v.clientWidth, h: v.clientHeight };
    remeasure();
  });
  sizes.observe(v); sizes.observe(content.value!);
  edits = new MutationObserver(remeasure);
  edits.observe(content.value!, { childList: true, characterData: true, subtree: true });
  v.addEventListener("wheel", wheel, { passive: false });
  addEventListener("keydown", key, true);
  size.value = { w: v.clientWidth, h: v.clientHeight };
  measure(); fit("");
  if (chosen.value) { centred.value = chosen.value.name; centre(""); void place(); }
});
onBeforeUnmount(() => { clearTimeout(wait); cancelAnimationFrame(frame); sizes?.disconnect(); edits?.disconnect(); view.value?.removeEventListener("wheel", wheel); removeEventListener("keydown", key, true); });
watch(() => [teams.list, Object.keys(net.agents).length], () => void nextTick(remeasure));
</script>

<template>
  <div ref="view" class="map" role="region" aria-label="Team map" :data-zoom="cam.k.toFixed(3)" @pointerdown="down" @pointermove="drift" @pointerup="up" @pointercancel="up" @click="groundClick" @dblclick="groundDouble" @scroll="unscroll">
    <div ref="content" class="tree" :class="travel" :style="{ transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.k})` }">
      <svg class="links" :width="natural.w" :height="natural.h" aria-hidden="true">
        <path v-for="l in lines" :key="l.key" :d="l.d" :class="{ team: l.hue, lit: l.child && l.child === chosen?.name }" :style="l.hue ? { '--h': l.hue } : undefined" />
        <path v-for="l in lines.filter((x) => x.busy)" :key="'b' + l.key" :d="l.d" class="busy" :style="{ '--h': l.hue ?? undefined }" />
      </svg>
      <MapNode :node="top"><template #absent><slot name="absent" /></template></MapNode>
    </div>
    <Transition name="mpop">
      <div v-if="chosen && centred === chosen.name" :key="chosen.id" class="spot" :style="{ width: popWidth + 'px', transform: spot ? `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)` : undefined, visibility: spot ? 'visible' : 'hidden' }">
        <MapPopover ref="pop" :agent="chosen" :team="chosenTeam" :style="spot?.maxH ? { maxHeight: spot.maxH + 'px' } : undefined"
          @beside="chatBeside(chosen.name)" @window="openChatWindow(chosen.name)" @details="showDetails(chosen)" @close="closeTerminal(chosen.name)" />
      </div>
    </Transition>
    <MapFeed class="bottom" :quiet="quiet" :wide="wide" @team="(id) => emit('team', id)" />
    <Menu :open="!!menuAt" :at="menuAt" :items="items" :label="menuFor ? `${menuFor.name} actions` : 'Agent actions'" @close="menuAt = null" />
  </div>
</template>

<style scoped>
/* the dot ground: 2 px dots every 24, offset 12, ink 8 % */
.map{position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;touch-action:none;cursor:grab;user-select:none;background:radial-gradient(circle,var(--an-ink-8) 1px,transparent 1.5px) 0 0 / 24px 24px var(--an-bg)}
.map:active{cursor:grabbing}
.tree{position:absolute;left:0;top:0;width:max-content;padding:84px 40px 120px;transform-origin:0 0}
.tree.fit{transition:transform .25s var(--an-ease-page)} /* FiberMapView.swift:293: fit .25 s ease in and out */
.tree.spring{transition:transform var(--an-dur-spring) var(--an-ease-spring)}
.links{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
.links path{fill:none;stroke:color-mix(in srgb,var(--an-ink) 26%,transparent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.links path.team{stroke:color-mix(in srgb,var(--h) 62%,transparent)}
.links path.lit{stroke:var(--an-sel);stroke-width:2.5}
/* work flows down a busy link: a light that breathes over the line (LayerMotion.swift) */
.links path.busy{stroke:var(--h,var(--an-lit));stroke-width:2;opacity:0;animation:flow 1.8s var(--an-ease-page) infinite alternate}
@keyframes flow{to{opacity:.85}}
.spot{position:absolute;left:0;top:0;z-index:3;display:flex}
.spot > :deep(.pop){flex:1;min-width:0}
.mpop-enter-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop)}
.mpop-enter-active > :deep(.pop){transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.mpop-leave-active{transition:opacity calc(var(--an-dur-pop) * .6) var(--an-ease-hover);pointer-events:none}
.mpop-enter-from,.mpop-leave-to{opacity:0}
.mpop-enter-from > :deep(.pop){transform:scale(.97)}
.bottom{position:absolute;left:var(--lead);right:var(--an-space-page-sides);bottom:var(--an-space-page-bottom);z-index:2}
@media (prefers-reduced-motion:reduce){.tree.fit,.tree.spring,.mpop-enter-active,.mpop-leave-active,.mpop-enter-active > :deep(.pop){transition:none}.links path.busy{animation:none}}
</style>
