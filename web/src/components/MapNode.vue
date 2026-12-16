<script setup lang="ts">
// One node of the 2D map: a team's field, a team's name card, the director, an agent card or a quiet fold.
// Its props never change, and it reads only its own values from the map (each through a computed that keeps its value when
// nothing about this node changed), so a change to one agent renders that agent's node and no other.
import { computed, inject } from "vue";
import AgentCard from "./AgentCard.vue";
import MapAsk from "./MapAsk.vue";
import MapNeeds from "./MapNeeds.vue";
import { cardAsk } from "../cardAsk";
import { net } from "../net";
import MapTray from "./MapTray.vue";
import FoldKey from "./FoldKey.vue";
import AgentMark from "../next/pagekit/AgentMark.vue";
import Icon from "../ui/Icon.vue";
import { shortenAt, GOAL_MAX } from "../cardParts";
import { MAP, same, type Person, type Quiet, type Region } from "../mapCtx";
import type { MapHook } from "../next/chat/hooks";
import type { DockLinks } from "../mapPlaces";
import { runsNow } from "../next/agents/agent";

const props = defineProps<{ id: string; kind: "dir" | "team" | "card" | "quiet" | "field" }>();
const m = inject(MAP)!;
const rg = props.id.slice(props.id.indexOf(":") + 1); // a team's id, for a field or a name card

// drag by hand is for a mouse or a pen: a finger on a card still pans the map
const fine = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;

// ---------- agent card and director ----------
// a card that is leaving the map keeps what it last showed: its line goes first, then the card
const person = computed<Person | undefined>((prev) => (props.kind === "card" ? m.byId.value.get(props.id) ?? prev : props.kind === "dir" ? m.root.value ?? undefined : undefined));
const name = computed(() => person.value?.name);
const row = computed(() => person.value?.row ?? null);
const reserve = computed(() => m.reserveOf(props.id));
const lead = computed(() => !!person.value?.lead);
const hook = computed<MapHook | null>((prev) => same(prev, (name.value && m.hookOf(name.value)) || null));
// what waits on the owner: the capsule under the card
const ask = computed(() => (row.value ? cardAsk(row.value.name, m.permitOf(row.value.name), net.checks) : null));
const sel = computed(() => m.selected() === props.id);
const hot = computed(() => m.hotId.value === props.id);
const near = computed(() => !hot.value && m.hotKeys.value.has(props.id));
const kids = computed(() => m.kidsOf(props.id));
const folded = computed(() => m.foldedOf(props.id));
// the line on each dock: a connected dock is a button that turns into an X on hover and focus
const links = computed<DockLinks>((prev) => same(prev, props.kind === "card" || props.kind === "dir" ? m.linksOf(props.id) : { in: null, out: null }));
const hadRoot = computed(() => m.hadRoot());
const stopped = computed(() => m.stopped());
const last = computed<{ dir: string | null; at: number } | null>((prev) => same(prev, m.last() ?? null));

// ---------- team field and name card ----------
const region = computed<Region | undefined>((prev) => (props.kind === "team" ? m.regionOf.value.get(rg) ?? prev : undefined));
const head = computed<{ title: string; goal: string; standing: boolean; n: number; working: number } | null>((prev) => {
  const r = region.value; if (!r) return null;
  return same(prev ?? undefined, { title: r.title, goal: r.goal, standing: !!r.standing, n: r.list.length, working: r.list.filter((p) => p.state === "working").length });
});
const hue = computed<number>((prev) => m.hueOf(rg) || prev || 0);
const lit = computed(() => m.hotRg.value === rg);
const picked = computed(() => m.selected() === "team:" + rg);
const size = computed<{ width: string; height: string } | undefined>((prev) => (props.kind === "field" ? same(prev, m.boxOf(props.id)) : undefined));

// ---------- quiet fold ----------
const quiet = computed<Quiet[]>((prev) => { if (props.kind !== "quiet") return []; const now = m.quietOf(props.id); return now.length || !prev ? same(prev, now) : prev; });
</script>

<template>
  <!-- a team's field: a faint area in its colour that shows on hover and when picked -->
  <div v-if="kind === 'field'" :class="['frg', { open: rg === 'open', sel: picked, lit }]" :data-r="rg" :style="{ '--th': hue, ...size }" @click="m.pickTeam(rg)" />
  <div v-else-if="kind === 'team' && head" :class="['frg-h', { open: rg === 'open', nopan: fine }]" :style="{ '--th': hue }" role="button" :tabindex="rg === 'open' ? -1 : 0" :aria-disabled="rg === 'open' ? 'true' : undefined" :aria-pressed="picked ? 'true' : 'false'" :aria-label="rg === 'open' ? head.title : `Team ${head.title}: open team`" @click.stop="rg !== 'open' && m.pickTeam(rg)" @keydown.enter.self.prevent="m.pickTeam(rg)" @keydown.space.self.prevent="m.pickTeam(rg)" @pointerenter="(e) => e.pointerType === 'mouse' && m.onRgHover(rg, true)" @pointerleave="(e) => e.pointerType === 'mouse' && m.onRgHover(rg, false)"><Icon name="users" :size="15" class="fti" /><b class="ftn"><span v-for="(w, i) in head.title.split(' ')" :key="i" class="fw" aria-hidden="true">{{ w }}</span></b><span class="fcnt"><i v-if="head.standing" class="fst" title="Standing team">Standing</i><template v-if="head.working"><em>{{ head.working }} working</em></template>{{ head.n }} {{ head.n === 1 ? "agent" : "agents" }}</span><FoldKey v-if="kids && rg !== 'open'" :n="kids" :folded="folded" noun="member" @fold="m.fold(id)" /><span v-if="head.goal" class="fgoal" :title="head.goal">{{ shortenAt(head.goal, GOAL_MAX) }}</span></div>
  <!-- the director: running, or (while other agents run without it) not running with Resume / Start fresh -->
  <!-- the card, and its background work to its right: the node reserves the tray's width (AgentnetFiberMap), so the card never resizes -->
  <div v-else-if="kind === 'dir' || (kind === 'card' && name)" :class="['cardwrap', { nopan: fine }]" :style="reserve ? { paddingRight: reserve + 'px' } : undefined">
    <!-- docks: where a line enters this card, and where lines to its reports leave it. The map takes the pointer (AgentnetFiberMap) -->
    <component :is="links.in ? 'button' : 'span'" v-if="fine && kind === 'card'" :type="links.in ? 'button' : undefined" :class="['dock', 'in', { linked: links.in }]" data-dock="in" :aria-label="links.in ? `Remove connection to ${links.in}` : undefined"
      :title="links.in ? `Click to remove the line to ${links.in}. Drag to a new boss.` : 'Drag to a new boss. Drop on the empty map to remove the line.'" @click.stop="m.unlink(id, 'in')"><Icon v-if="links.in" name="x" :size="12" /></component>
    <component :is="links.out ? 'button' : 'span'" v-if="fine" :type="links.out ? 'button' : undefined" :class="['dock', 'out', { linked: links.out }]" data-dock="out" :aria-label="links.out ? `Remove connection to ${links.out}` : undefined"
      :title="links.out ? `Click to remove the line to ${links.out}. Drag to add a report.` : 'Drag to an agent to make it report here'" @click.stop="m.unlink(id, 'out')"><Icon v-if="links.out" name="x" :size="12" /></component>
    <AgentCard v-if="kind === 'dir'" :id="id" name="root" :row="row" dir :had-root="hadRoot" :stopped="stopped" :last="last" :hook="hook" :sel="sel" :hot="hot" :near="near" :kids="kids" :folded="folded"
      @pick="m.pick(id)" @details="m.details(id)" @fold="m.fold(id)" @hover="(on, el) => row && m.onHover(id, on, el)" @resume="m.resume()" @fresh="m.fresh()" />
    <AgentCard v-else :id="id" :name="name!" :row="row" :lead="lead" :hook="hook" :sel="sel" :hot="hot" :near="near" :kids="kids" :folded="folded" @pick="m.pick(id)" @details="m.details(id)" @fold="m.fold(id)" @hover="(on, el) => m.onHover(id, on, el)" />
    <div v-if="row" class="under">
      <MapAsk :agent="row.name" :ask="ask" @open="m.pick(id)" />
      <MapNeeds :agent="row.name" :live="row.life === 'live'" :runs="runsNow(row)" :needs="row.life === 'gone' ? [] : row.needs ?? []" @open="m.pick(id)" @token="m.details(id)" />
    </div>
    <MapTray v-if="row?.bg?.length" :agent="name ?? 'root'" :id="id" :bg="row.bg" />
  </div>
  <div v-else-if="kind === 'quiet' && quiet.length" class="fquiet" :data-q="id"><div class="fqh"><span>{{ quiet.length }} quiet</span></div><div v-for="q in quiet" :key="q.id" class="fqr"><AgentMark :name="q.name" :size="14" /><button type="button" @click="m.pick(q.id)">{{ q.name }}</button><span>{{ q.done ? "All done" : "No task list" }}</span></div></div>
</template>

<style scoped>
.cardwrap{position:relative;display:flex;box-sizing:content-box}
/* a 24 px hit area with a 10 px dot, on the spots the lines use (mapLayout DOCK 40 down, SPINE 20 in); shown by opacity only */
.dock{position:absolute;z-index:3;width:24px;height:24px;opacity:0;cursor:crosshair;transition:opacity var(--hv-d) var(--hv-e)}
.dock::after{content:"";position:absolute;inset:7px;border-radius:50%;background:var(--cd);box-shadow:0 0 0 2px var(--sel);transition:transform var(--hv-d) var(--hv-e)}
.dock:hover::after{transform:scale(1.35)}
.dock.in{left:-12px;top:28px}
.dock.out{left:8px;bottom:calc(-12px - var(--mgrow,0px))}
.cardwrap:hover .dock{opacity:1}
/* a connected dock is a button: on hover and focus its dot fills and grows by transform, and the X fades in over it */
button.dock{margin:0;padding:0;border:0;background:none;color:var(--cd)}
.dock svg{position:absolute;z-index:1;left:6px;top:6px;opacity:0;transform:scale(.6);transition:opacity var(--hv-d) var(--hv-e),transform var(--hv-d) var(--hv-e)}
:global(.fm:not(.wiring) .cardwrap button.dock.linked:is(:hover,:focus-visible)){opacity:1}
:global(.fm:not(.wiring) .cardwrap button.dock.linked:is(:hover,:focus-visible)::after){background:var(--sel);transform:scale(1.5)}
:global(.fm:not(.wiring) .cardwrap button.dock.linked:is(:hover,:focus-visible) svg){opacity:1;transform:none}
.dock:focus-visible{outline:2px solid var(--sel);outline-offset:1px;border-radius:50%}
@media (prefers-reduced-motion:reduce){.dock,.dock::after,.dock svg{transition:none}}
/* what waits on the owner: it starts at the card's drawn bottom edge, outside the node's box */
.under{position:absolute;left:16px;width:calc(var(--cw) - 32px);top:calc(100% + var(--mgrow,0px))}
/* it lies over what is under the card, so that node draws above the rest */
:global(.vue-flow__node:has(:is(.mapask,.mapneed))){z-index:4!important}
/* a team's field: a faint area in its colour, shown on hover and when picked */
.frg{--tc:hsl(var(--th,0) var(--ts) var(--tl));position:relative;border-radius:22px;cursor:pointer}
.frg::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:color-mix(in srgb,var(--tc) 7%,transparent);opacity:0;transition:opacity var(--hv-d) var(--hv-e)}
.frg.lit::before{opacity:1}
.frg.sel::before{opacity:1;box-shadow:inset 0 0 0 1.5px var(--sel)}
.frg.open{cursor:default}
.frg.open::before{display:none}
.frg-h{--tc:hsl(var(--th,0) var(--ts) var(--tl));position:relative;isolation:isolate;display:grid;grid-template-columns:auto 1fr auto auto;align-items:center;gap:3px 8px;margin:0;width:var(--cw);box-sizing:border-box;padding:9px 14px 10px;border:0;border-radius:16px;background:none;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.frg-h.open{--tc:var(--fiber)}
/* its surface is a layer that ends where the map draws its bottom edge (--mgrow), as an agent card's does */
.frg-h::before{content:"";position:absolute;inset:0;bottom:calc(0px - var(--mgrow,0px));z-index:-1;border-radius:inherit;background:color-mix(in srgb,var(--tc) 12%,var(--cd));box-shadow:0 0 0 .75px color-mix(in srgb,var(--tc) 22%,var(--cdl)),var(--nd)}
.frg-h[data-short]{clip-path:inset(-60px -60px calc(0px - var(--mgrow) - 3px) -60px)}
.frg-h[aria-disabled]{cursor:default}
/* the fold key sits on the name row, after the count, as on an agent card's foot */
.frg-h .fkid{margin:-2px -6px -2px 0}
.frg-h:focus-visible{outline:2px solid var(--sel);outline-offset:3px}
.fti{color:var(--tc)}
.ftn{min-width:0;font-weight:600;font-size:14px;line-height:18px;overflow-wrap:anywhere}
.fw{display:inline-block;max-width:100%;margin-right:.26em}
.fw:last-child{margin-right:0}
.fcnt{font-size:12px;line-height:18px;color:var(--muted);white-space:nowrap}
.fst{display:inline-block;height:16px;margin-right:8px;padding:0 5px;border-radius:5px;font-style:normal;font-weight:550;font-size:10.5px;line-height:16px;background:color-mix(in srgb,var(--ink) 7%,transparent)}
.fcnt em{font-style:normal;color:var(--on);margin-right:8px}
.fgoal{grid-column:1/-1;margin:0;color:var(--muted);font-size:12px;line-height:16px;overflow-wrap:anywhere}
.fquiet{width:var(--cw);box-sizing:border-box;border-radius:16px;padding:9px 12px;background:color-mix(in srgb,var(--cd) 55%,var(--cv));box-shadow:0 0 0 .75px var(--cdl);display:flex;flex-direction:column;gap:5px;font-size:12.5px;cursor:default}
.fqh{font-weight:550;font-size:12px;line-height:1;color:var(--muted)}
.fqr{display:flex;align-items:center;gap:8px}.fqr span:last-child{margin-left:auto;color:var(--muted)}
.fqr button{border:0;background:none;color:var(--ink);font:inherit;cursor:pointer;padding:0;text-align:left}
.fqr button:focus-visible{outline:2px solid var(--sel);outline-offset:2px;border-radius:4px}
</style>
