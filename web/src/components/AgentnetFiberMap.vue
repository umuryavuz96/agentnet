<script setup lang="ts">
// 2D map, "Fiber tree" (board page 02): agent cards under their boss, one block per team, neutral lines from the director to
// every team and from each boss to its reports, a message as light running up to the nearest shared boss and down.
// The canvas is Vue Flow (@vue-flow/core): it owns pan, zoom and the node layer. The places come from mapLayout.ts (a team is a
// block: its lead on top, the reports in a grid of columns; teams fill the pane in rows; every place on the 20 px dot grid).
// The lines (MapLines.vue) sit inside Vue Flow's transformed pane and are computed here from the same positions the nodes are
// drawn at, so they never lag a card (the React Flow model: an edge is a function of its nodes' current boxes).
// A change of layout moves the nodes by tweening their positions (transform only); the lines follow every frame.
// A pan or zoom moves only the pane's transform: no node or line renders, and nothing lays out (REQUIREMENTS.md). Each node
// (MapNode.vue) reads its own values only, so one agent's change renders that card and its line.
// Motion: the layout comes first and the draw second (mapDraw.ts has the times). Nothing is placed before it is measured;
// cards that are there move to their new places, and only then a new card's line grows from its boss and the card comes in
// as the line arrives. A leaving line goes first, then its card.
// Lines stay still otherwise: only a real message runs a beam along them (owner, 2026-11-30).
import gsap from "gsap";
import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { VueFlow, useVueFlow, getSmoothStepPath, Position, type Node } from "@vue-flow/core";
import "@vue-flow/core/dist/style.css";
import { net, clock, teams, layoutKey, teamsKey, placing, ctxView, loadTeams, type AgentRow } from "../net";
import { api, toast } from "../ui/api";
import { bounds, dockDrop, dockLinks, dockTargets, dragAlong, unlink, fitFields, handPlaces, loadMapPrefs, mapPrefs, openUnder, pushAside, saveMapPrefs, shiftSaved, snap, undoPush, type Push, type Spot } from "../mapPlaces";
import { directorName, mapShows } from "../director";
import { selectedNodeId } from "../mapSelect";
import { crewState } from "../crewTree";
import ModelLabel from "./ModelLabel.vue";
import Chip from "./chat/Chip.vue";
import { oldFailedStarts, startFailedWords } from "../startFailed";
import { stopAgent } from "../next/agents/despawn";
import { agoWords } from "../trail";
import MapNode from "./MapNode.vue";
import { useMapHooks } from "../mapHooks";
import { marked, reserveOf as trayReserve, type ChildLink } from "../next/agents/children";
import { panelOf } from "../next/chat/questions";
import MapLines from "./MapLines.vue";
import TrailPeek from "./TrailPeek.vue";
import { wheelView } from "../mapWheel";
import { gridLook, linePath, GRID } from "../mapGrid";
import { DRAW as PLAN, drawPlan, lineLen, playTogether } from "../mapDraw";
import { ledTeams, treeParent } from "../mapTeams";
import { clean, focusView, holdOrRelease, holds, layoutMap, lerpPlace, pinPlaces, places, samePlace, treeRoute, trunkRoute, type Box, type LNode, type Place, type Pt } from "../mapLayout";
import { needKey } from "../needs";
import { MAP, same, type Flight, type MapCtx, type Line, type Person, type Port, type Quiet, type Region } from "../mapCtx";

const props = defineProps<{ selected: string | null; cover?: number; /** pixels at the top that something lies over: the camera keeps the cards below them */ inset?: number; hadRoot?: boolean; stopped?: boolean; last?: { dir: string | null; at: number } | null; /** an agent the owner just made: show it */ reveal?: string | null }>();
const emit = defineEmits<{ select: [id: string]; details: [id: string]; resume: []; fresh: []; /** the first layout is placed and its draw starts */ drawn: [] }>();

const strip = (n: string) => n.replace(/#\d+$/, "");
const live = computed(() => { const all = Object.values(net.agents); return all.filter((a) => mapShows(a, undefined, all, net.now) && !placing.has(a.name)); });
// AGENT-1273: old failed starts leave the map; one chip holds them, a click lists them with their reason and Remove
const oldFails = computed(() => oldFailedStarts(Object.values(net.agents), net.now));
const failsOpen = ref(false), failsBusy = ref("");
const removeFail = async (name: string) => { failsBusy.value = name; try { await stopAgent(name); } finally { failsBusy.value = ""; } };
watch(() => oldFails.value.length, (n) => { if (!n) failsOpen.value = false; });
const byName = computed(() => new Map(live.value.map((a) => [strip(a.name), a])));
const people = computed<Person[]>(() => {
  const rows = live.value, names = new Set(rows.map((a) => strip(a.name)));
  const tl = ledTeams(teams.list, names, strip); // a team without a live lead is no block: its members are single cards
  const bossOf = (a: AgentRow) => { const b = a.boss ? strip(a.boss) : null; return b && b !== strip(a.name) && names.has(b) ? b : null; };
  const kids = new Set(rows.map((a) => bossOf(a)).filter(Boolean) as string[]);
  return rows.map((a) => {
    const n = strip(a.name), b = bossOf(a), mine = tl.filter((t) => t.members.map(strip).includes(n));
    const t = n === directorName() ? null : mine.find((x) => b && x.members.map(strip).includes(b)) ?? mine[0] ?? null;
    // a team's lead is the one its record names. Outside any team, a lead is whoever has reports.
    const lead = n !== directorName() && (t ? !!t.lead && strip(t.lead) === n : kids.has(n));
    return { id: a.id, name: n, row: a, state: crewState(a), lead, boss: treeParent(n, b, t, strip), team: n === directorName() ? "director" : t?.id ?? "open", orphan: !a.boss && n !== directorName() };
  });
});
const byId = computed(() => new Map(people.value.map((p) => [p.id, p])));
const root = computed(() => people.value.find((p) => p.name === directorName()) ?? null);
const regions = computed<Region[]>(() => {
  const tl = ledTeams(teams.list, new Set(people.value.map((p) => p.name)), strip);
  const rs: Region[] = tl.map((t) => ({ id: t.id, title: t.name && !t.name.includes("/") ? t.name : t.id, goal: t.goal ?? "", standing: !!t.standing, list: people.value.filter((p) => p.team === t.id) })).filter((r) => r.list.length);
  rs.sort((a, b) => b.list.length - a.list.length);
  return rs; // agents outside a team are single cards (the tree), not a region
});
const regionOf = computed(() => new Map(regions.value.map((r) => [r.id, r])));
const openTasks = (p: Person) => (p.row.tasks ?? []).some((t) => t.status !== "done");
const isQuiet = (p: Person) => mapPrefs.auto && !p.orphan && !mapPrefs.positions[p.name] && p.state === "idle" && p.id !== selId.value && !p.lead && !openTasks(p) && !p.row.needs?.length;

// ---------- the tree: what hangs under what (nodes of the map) ----------
// node ids: an agent card is its agent id; a team's name card "rg:<team>", its field "f:<team>"; a quiet fold "q:<boss name>"
// or "q:<team>" for the team's own top level
type Kind = "dir" | "team" | "card" | "quiet" | "field";
interface TNode { id: string; kind: Kind; rg: string; kids: TNode[] }
const quietLists = new Map<string, Person[]>();
/** Cards whose reports are folded away (a card's own choice; it survives a data refresh, and a card that goes keeps nothing). */
const folded = ref<Set<string>>(new Set());
/** The director's connected cards are its teams; a team's name card's are its members; any other card's are the agents that report to it. */
const kidsOf = (id: string) => {
  if (id === ROOT_ID()) return fullTree.value.length;
  if (id.startsWith("rg:")) return regionOf.value.get(id.slice(3))?.list.length ?? 0;
  const p = byId.value.get(id); return p ? people.value.filter((q) => q.boss === p.name).length : 0;
};
const foldedOf = (id: string) => folded.value.has(id);
/** The pinned card: one whose reports were just folded or unfolded, or one just tapped to open its chat. Every card keeps its place
 *  (owner 11926, 12012) through the layouts that follow (a card measured, a card that left, the map pane narrowed by the chat) until
 *  the tree changes in another way. `sig` is the tree it was first laid out for; `focus`: the tap pinned it, the chat closing frees it.
 *  A join, or a leave while a card is folded, starts a hold instead (holdOrRelease) that lasts until an unfold or Fit. */
let pinned: { id: string; sig: string | null; focus?: boolean } | null = null;
// `lastSig`, `wasFolded` and `known` are the tree, the fold state and the agents of the last layout; `held`: see holds() (mapLayout.ts)
let held = false, wasFolded = false, lastSig: string | null = null, known = new Set<string>();
const release = () => { held = false; lastSig = null; needFit = true; };
const fold = (id: string) => {
  const n = new Set(folded.value), unfold = n.delete(id); if (!unfold) n.add(id); folded.value = n;
  if (unfold && held) { release(); pinned = null; } // the gap closes and joined cards go to their real places
  else pinned = { id, sig: null };
};
/** The card the camera centres in the free map area: the one last tapped, until the map is panned, zoomed or fitted by hand. */
let focusOn: string | null = null;
const fullTree = computed(() => {
  quietLists.clear();
  const build = (list: Person[], boss: string | null, all: Person[], rg: string): TNode[] => {
    if (boss && folded.value.has(list.find((p) => p.name === boss)?.id ?? "")) return [];
    const joined = boss && rg !== "open" ? people.value.filter((p) => p.team === "open" && p.boss === boss) : []; // connected to a member of this team
    const here = [...list.filter((p) => (boss ? p.boss === boss : !p.boss || !list.some((b) => b.name === p.boss))), ...joined];
    const fold = all.length > 3 ? here.filter(isQuiet) : [];
    const out: TNode[] = here.filter((p) => !fold.includes(p)).map((p) => ({ id: p.id, kind: "card", rg, kids: build(p.team === "open" && rg !== "open" ? people.value.filter((q) => q.team === "open") : list, p.name, all, rg) }));
    if (fold.length) { const id = "q:" + (boss ?? rg); quietLists.set(id, fold); out.push({ id, kind: "quiet", rg, kids: [] }); }
    return out;
  };
  // a folded team keeps its name card only (the same fold as an agent card's)
  const blocks = regions.value.map((r) => ({ id: r.id, rg: r.id, solo: false, head: { id: "rg:" + r.id, kind: "team" as Kind, rg: r.id, kids: folded.value.has("rg:" + r.id) ? [] : build(r.list, null, r.list, r.id) } }));
  // Agents outside a team: each one a single card with its own line to its boss (no block, no name card). Idle ones fold into one quiet card.
  const open = people.value.filter((p) => p.team === "open"), top = open.filter((p) => !p.boss || !people.value.some((b) => b.name === p.boss && b.team !== "director"));
  const idle = open.length > 3 ? top.filter(isQuiet) : [];
  const singles = top.filter((p) => !idle.includes(p)).map((p) => ({ id: "s:" + p.id, rg: "open", solo: true, head: { id: p.id, kind: "card" as Kind, rg: "open", kids: build(open, p.name, open, "open") } }));
  if (idle.length) { quietLists.set("q:open", idle); singles.push({ id: "s:q:open", rg: "open", solo: true, head: { id: "q:open", kind: "quiet" as Kind, rg: "open", kids: [] } }); }
  return [...blocks, ...singles];
});
/** What hangs under the director; nothing while the director is folded. `fullTree` stays, so the fold button keeps its count and can unfold. */
const tree = computed(() => folded.value.has(ROOT_ID()) ? [] : fullTree.value);
const ROOT_ID = () => root.value?.id ?? "root";
/** The width a node keeps free to the right of its card for its background work (0 for a node with no child to draw). */
const reserveOf = (id: string): number => trayReserve((id === ROOT_ID() ? root.value : byId.value.get(id))?.row.bg, Math.max(Date.now(), net.now));
/** The selection as a node id: the director is selected by name, its node is keyed by its row id. */
const selId = computed(() => selectedNodeId(props.selected, directorName(), root.value?.id));
const showDir = computed(() => !!root.value || live.value.length > 0);

// ---------- messages ----------
const KIND: Record<string, [string, string]> = { task: ["#f2b04a", "T"], report: ["#3ecf8e", "R"], question: ["#6aa8ff", "?"], answer: ["#b48cff", "A"], info: ["#38c6d9", "i"] };
const kindOf = (k: string) => KIND[k] ?? KIND.info;
type MsgIn = { id: number | null; from: string; to: string; kind: string };
const flight = ref<Flight | null>(null);
const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let lastMsg: number | null = net.messages.reduce<number | null>((mx, m) => (m.id != null && (mx == null || m.id > mx) ? m.id : mx), null);
let raf = 0;
// one beam at a time: a message that arrives while one is flying waits for it to land (the newest two are kept)
const waiting: MsgIn[] = [];
function startFlight(m: MsgIn) {
  if (flight.value) { waiting.push(m); if (waiting.length > 2) waiting.shift(); return; }
  const to = byName.value.get(strip(m.to))?.id, col = kindOf(m.kind)[0];
  if (reduce) { glow(to, col, 200); return; } // reduced motion: no travel, the receiver's glow fades in and out
  flight.value = { from: strip(m.from), to: strip(m.to), kind: m.kind, id: m.id }; fs = { t0: 0, D: 0, landed: false, miss: 0 };
  cancelAnimationFrame(raf); raf = requestAnimationFrame(beamFrame);
}
function endFlight() { flight.value = null; const n = waiting.shift(); if (n) startFlight(n); }
watch(() => net.messages.length, () => {
  const fresh = net.messages.filter((m) => m.id != null && (lastMsg == null || m.id > lastMsg)); if (!fresh.length) return;
  lastMsg = Math.max(...fresh.map((m) => m.id!));
  for (const m of fresh.filter((x) => Date.now() - x.at < 10_000).slice(-3)) startFlight(m);
});

// ---------- canvas ----------
const host = ref<HTMLElement | null>(null), dots = ref<SVGSVGElement | null>(null);
const W = ref(900), H = ref(600);
/** A narrow map pane (a phone, a small window, a chat beside the map). The map still pans and zooms: it never scrolls. */
const narrow = computed(() => W.value < 760);
const CW = computed(() => (narrow.value ? 280 : 320));
const vf = useVueFlow("agentnet-map");
const KMIN = 0.4, KMAX = 2;
/** The dotted canvas moves with the camera: one dot per cell, on the stage's grid crossings. A pan only translates the
 *  layer (by less than a cell); its tiles are redrawn when the zoom changes the cell. */
let dotCell = 0;
function applyDots() {
  const v = vf.viewport.value, g = dots.value; if (!g) return;
  const d = gridLook({ x: v.x, y: v.y, k: v.zoom }), p = g.querySelector("pattern"), c = g.querySelector("circle"); if (!p || !c) return;
  if (d.cell !== dotCell) {
    dotCell = d.cell;
    for (const a of ["width", "height"]) p.setAttribute(a, String(d.cell));
    c.setAttribute("cx", String(d.cell / 2)); c.setAttribute("cy", String(d.cell / 2)); c.setAttribute("r", String(d.r));
  }
  const at = (n: number) => (((n % d.cell) + d.cell) % d.cell) - d.cell;
  g.style.transform = `translate(${at(d.x)}px,${at(d.y)}px)`;
}
// While the camera moves the map carries data-moving (set on the element, so nothing renders): the cards' ambient motion
// stops (each running animation is a layer Chrome re-layers on every pan frame; prod trace at 100 agents: 20.2 ms main
// thread per pan frame with it, 14.5 to 16.3 without), the peek is hidden, hover is left as it is and the shared clock waits.
// A wheel or a drag by hand also raises a shield over the stage (data-shield), so cards passing under the resting pointer
// are never hit-tested into hover.
let movingT = 0;
const isMoving = () => host.value?.dataset.moving !== undefined;
function settle() {
  const h = host.value; clearTimeout(movingT); if (!h || !isMoving()) return;
  if (dragging) { movingT = window.setTimeout(settle, 180); return; } // a drag held still is still a pan: no hover under it
  delete h.dataset.moving; delete h.dataset.shield; clock.heldUntil = 0;
  // a hover that the camera carried away from the pointer ends once the browser knows what is under it again
  window.setTimeout(() => { const v = hover.value; if (!v || isMoving()) return; const el = cardEl(v.id); if (el?.matches(":hover")) void place(v.id, el); else if (!pop.value?.matches(":hover")) hover.value = null; }, 150);
}
function onCamera() {
  applyDots(); const h = host.value; if (!booted || !h) return;
  if (!isMoving()) { h.dataset.moving = ""; clearTimeout(hoverT); clearTimeout(leaveT); clearTimeout(rgT); }
  clock.heldUntil = Date.now() + 400;
  clearTimeout(movingT); movingT = window.setTimeout(settle, 180);
}
watch(() => vf.viewport.value, onCamera, { flush: "sync" });
const shield = () => { if (host.value) host.value.dataset.shield = ""; };
let userView = false, booted = false, needFit = true;
const setView = (x: number, y: number, k: number) => void vf.setViewport({ x, y, zoom: k });
/** Camera glide (GSAP, transform only): Fit and bringing a picked card into view travel there; a touch of the map stops it. */
let camTween: gsap.core.Tween | null = null;
const stopCam = () => { camTween?.kill(); camTween = null; };
const gctx = gsap.context(() => {});
function glideTo(to: { x: number; y: number; k: number }, glide: boolean, duration = 0.55, delay = 0): boolean {
  // a relayout during a glide (a card measured again as the chat opens) goes on gliding to the new target, never cuts
  if (camTween && !userView) glide = true;
  stopCam(); const v = vf.viewport.value, from = { x: v.x, y: v.y, k: v.zoom };
  if (!glide || reduce || !booted || (Math.abs(to.x - from.x) <= 1 && Math.abs(to.y - from.y) <= 1 && Math.abs(to.k - from.k) <= 0.005)) { setView(to.x, to.y, to.k); return false; }
  const cam = { ...from };
  camTween = gsap.to(cam, { ...to, duration, delay, ease: "power3.out", onUpdate: () => setView(cam.x, cam.y, cam.k), onComplete: () => { camTween = null; } });
  return true;
}
const local = (e: { clientX: number; clientY: number }) => { const r = host.value!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
/** The wheel of the shared map camera (mapWheel.ts), taken before Vue Flow sees it. */
const onWheel = (e: WheelEvent) => {
  e.preventDefault(); e.stopPropagation(); stopCam(); shield(); focusOn = null;
  const to = wheelView(e, vf.viewport.value, local(e), H.value, KMIN, KMAX); userView = true; setView(to.x, to.y, to.zoom);
};
// a drag pans (Vue Flow); a click that ends a drag does not pick the card under it
let down: { x: number; y: number } | null = null, panned = false, dragging = false;
// the release is heard on the window: a drag may end outside the map
const onDown = (e: PointerEvent) => { stopCam(); focusOn = null; if (startHand(e)) return; down = { x: e.clientX, y: e.clientY }; for (const t of ["pointerup", "pointercancel"] as const) window.addEventListener(t, onUp, { capture: true, once: true }); };
const onMove = (e: PointerEvent) => {
  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 5) { panned = true; dragging = true; userView = true; if (e.pointerType === "mouse") shield(); } // not for touch: a second finger must reach the pane to pinch
  else if (!e.buttons && host.value?.dataset.shield !== undefined) settle(); // the pointer moves again after a wheel pan: the map is live at once
};
const onUp = () => { down = null; dragging = false; if (host.value) delete host.value.dataset.shield; if (panned) setTimeout(() => { panned = false; }, 60); };
const swallow = (e: MouseEvent) => { if (panned) { e.stopPropagation(); e.preventDefault(); } };
// ---------- by hand: drag a card to a place of its own, or pull a dock to another card to change who reports to whom ----------
/** The key a node's place is saved under: an agent's name, a team's name card. Fields and quiet folds have none. */
const keyOf = (id: string): string | null => (id === ROOT_ID() ? directorName() : id.startsWith("rg:") ? id : byId.value.get(id)?.name ?? null);
/** The key a card's place is saved under: its agent, or for a quiet fold its own id, so a fold opened under a team stays there. */
const placeKey = (id: string): string | null => keyOf(id) ?? (id.startsWith("q:") ? id : null);
const savedOf = (id: string): Spot | undefined => { const k = placeKey(id); return k ? mapPrefs.positions[k] : undefined; };
let handMoved = new Set<string>();
let drag: { id: string; key: string; x: number; y: number; from: Place; on: boolean; kin: { id: string; key: string; from: Place }[] } | null = null;
const wire = ref<{ dock: "in" | "out"; id: string; sx: number; sy: number; x0: number; y0: number; x: number; y: number; ex: number; ey: number; to: string | null; bad: boolean } | null>(null);
let wireOk = new Set<string>();
const SNAP = 36; // px: inside this, the line end jumps to a valid dock
let dropEl: Element | null = null;
const markDrop = (el: Element | null) => { if (el === dropEl) return; dropEl?.removeAttribute("data-drop"); el?.setAttribute("data-drop", ""); dropEl = el; };
/** The agent under the pointer: a card, or a team's name card (its lead). */
const nameOfId = (id: string) => id.startsWith("rg:") ? regionOf.value.get(id.slice(3))?.list.find((p) => p.lead)?.name : id === ROOT_ID() ? directorName() : byId.value.get(id)?.name;
function agentAt(x: number, y: number): { name: string; el: Element } | null {
  const el = document.elementFromPoint(x, y)?.closest(".vue-flow__node"); if (!el || !host.value?.contains(el)) return null;
  const name = nameOfId(el.getAttribute("data-id") ?? "");
  return name ? { name, el } : null;
}
/** The valid card whose far dock is nearest the pointer inside SNAP px; else the valid card under it. A card that cannot take
 *  the drop is `bad`: letting go there does nothing (the empty map is the only place a drop removes a line). */
function wireTarget(e: PointerEvent, w: { dock: "in" | "out"; id: string }) {
  const far = w.dock === "out" ? "in" : "out"; let best = SNAP, snap: { el: Element; name: string; x: number; y: number } | null = null;
  for (const el of host.value!.querySelectorAll(".vue-flow__node[data-ok]")) {
    const d = el.querySelector(`[data-dock="${far}"]`); if (!d) continue;
    const r = d.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, dist = Math.hypot(e.clientX - cx, e.clientY - cy);
    const name = nameOfId(el.getAttribute("data-id") ?? ""); if (dist < best && name) { best = dist; snap = { el, name, ...local({ clientX: cx, clientY: cy }) }; }
  }
  const at = agentAt(e.clientX, e.clientY), ok = at && at.el.getAttribute("data-id") !== w.id && wireOk.has(at.name);
  return { snap, el: snap?.el ?? (ok ? at!.el : null), to: snap?.name ?? (ok ? at!.name : null), bad: !snap && !!at && at.el.getAttribute("data-id") !== w.id && !ok };
}
function startHand(e: PointerEvent): boolean {
  if (!fine || e.button !== 0 || e.pointerType === "touch") return false;
  const t = e.target as Element, node = t.closest(".vue-flow__node"), id = node?.getAttribute("data-id"); if (!id) return false;
  const dock = t.closest<HTMLElement>("[data-dock]");
  if (dock) {
    const r = dock.getBoundingClientRect(), a = local({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }), p = local(e);
    const kind = dock.dataset.dock as "in" | "out";
    wire.value = { dock: kind, id, sx: p.x, sy: p.y, x0: a.x, y0: a.y, x: p.x, y: p.y, ex: p.x, ey: p.y, to: null, bad: false };
    wireOk = dockTargets(kind, keyOf(id) ?? "", linkRows.value, directorName());
    host.value!.dataset.wire = kind;
    for (const el of host.value!.querySelectorAll(".vue-flow__node")) { const i = el.getAttribute("data-id") ?? ""; if (i !== id) el.setAttribute(wireOk.has(nameOfId(i) ?? "") ? "data-ok" : "data-no", ""); }
    e.preventDefault(); clearTimeout(hoverT); hover.value = null;
  } else {
    const key = keyOf(id), from = cur.get(id);
    if (!key || !from || !t.closest(".fcard, .frg-h") || t.closest("[data-ask], [data-tray], .fkid")) return false;
    const kin = dragAlong(id, cur.keys(), upOfTree()).flatMap((c) => { const k = keyOf(c), f = cur.get(c); return k && f ? [{ id: c, key: k, from: f }] : []; });
    drag = { id, key, x: e.clientX, y: e.clientY, from, on: false, kin };
  }
  window.addEventListener("pointermove", handMove, true);
  for (const k of ["pointerup", "pointercancel"] as const) window.addEventListener(k, handUp, true);
  window.addEventListener("keydown", handKey, true);
  return true;
}
/** Puts one node at a place at once; its lines and its team's field follow. No other card moves or changes size. */
function setSpot(id: string, p: Place) {
  cur.set(id, p); target.set(id, p); from.set(id, p);
  const n = vf.findNode(id); if (n) n.position = { x: p.x, y: p.y };
  const next = new Map(target); fitFields(next, new Set([id]), upOfTree());
  for (const [fid, f] of next) if (fid.startsWith("f:") && f !== target.get(fid)) { cur.set(fid, f); target.set(fid, f); from.set(fid, f); const fn = vf.findNode(fid); if (fn) fn.position = { x: f.x, y: f.y }; }
  handMoved.add(id); frame.value++;
}
function handMove(e: PointerEvent) {
  if (wire.value) { const p = local(e); if (Math.hypot(p.x - wire.value.sx, p.y - wire.value.sy) >= 5) panned = true; /* a drag, so its click removes nothing */ clearTimeout(hoverT); hover.value = null; /* no card popover under a pulled line */ const t = wireTarget(e, wire.value); wire.value = { ...wire.value, x: p.x, y: p.y, ex: t.snap?.x ?? p.x, ey: t.snap?.y ?? p.y, to: t.to, bad: t.bad }; markDrop(t.el); return; }
  const d = drag; if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (!d.on) {
    if (Math.hypot(dx, dy) < 5) return;
    d.on = true; panned = true; userView = true; clearTimeout(hoverT); hover.value = null; cancelAnimationFrame(mRaf); mRaf = 0;
    if (host.value) host.value.dataset.drag = "";
  }
  const k = vf.viewport.value.zoom, x = d.from.x + dx / k, y = d.from.y + dy / k;
  setSpot(d.id, { ...d.from, x, y, vx: x + d.from.mid, vy: d.from.vy + (y - d.from.y) });
  for (const m of d.kin) setSpot(m.id, { ...m.from, x: m.from.x + dx / k, y: m.from.y + dy / k, vx: m.from.vx + dx / k, vy: m.from.vy + dy / k });
}
function endHand() {
  window.removeEventListener("pointermove", handMove, true);
  for (const k of ["pointerup", "pointercancel"] as const) window.removeEventListener(k, handUp, true);
  window.removeEventListener("keydown", handKey, true);
  drag = null; wire.value = null; markDrop(null); if (host.value) { delete host.value.dataset.drag; delete host.value.dataset.wire; for (const el of host.value.querySelectorAll("[data-ok], [data-no]")) { el.removeAttribute("data-ok"); el.removeAttribute("data-no"); } }
  if (panned) setTimeout(() => { panned = false; }, 60);
}
function handUp(e: PointerEvent) {
  const w = wire.value, d = drag, cancelled = e.type === "pointercancel";
  if (w && !cancelled && !w.bad) void connectBy(w, w.to);
  const now = d?.on ? cur.get(d.id) : null;
  endHand();
  if (!d || !now) return;
  if (cancelled) { setSpot(d.id, d.from); for (const m of d.kin) setSpot(m.id, m.from); }
  else {
    const positions: Record<string, Spot> = { [d.key]: { x: snap(now.x), y: snap(now.y) } };
    for (const m of d.kin) { const c = cur.get(m.id)!; positions[m.key] = { x: snap(c.x), y: snap(c.y) }; }
    // a folded team's hidden members keep their offset from the name card: their saved spots move with it
    if (d.id.startsWith("rg:")) Object.assign(positions, shiftSaved(mapPrefs.positions, (regionOf.value.get(d.id.slice(3))?.list ?? []).filter((q) => !cur.has(q.id)).flatMap((q) => [q.name, "q:" + q.name]).concat("q:" + d.id.slice(3)), snap(now.x) - snap(d.from.x), snap(now.y) - snap(d.from.y)));
    saveMapPrefs({ positions }); relayout();
  }
}
/** Escape puts the dragged card back, or drops the pulled connection. */
function handKey(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  e.stopPropagation(); e.preventDefault();
  const d = drag; if (d?.on) { setSpot(d.id, d.from); for (const m of d.kin) setSpot(m.id, m.from); }
  endHand();
}
async function setConnection(agent: string, boss: string | null) {
  const r = await api<{ was: string | null }>("v1/panel/map/boss", { method: "POST", body: { agent, boss } });
  void loadTeams();
  return r;
}
async function connectBy(w: { dock: "in" | "out"; id: string }, on: string | null) {
  const name = keyOf(w.id); if (!name) return;
  const row = w.id === ROOT_ID() ? root.value?.row : byId.value.get(w.id)?.row;
  const ch = dockDrop(w.dock, { name, boss: row?.boss ? strip(row.boss) : null }, on); if (ch) await change(ch);
}
const linkRows = computed(() => people.value.map((p) => ({ name: p.name, boss: p.row.boss ? strip(p.row.boss) : null })));
const linksOf = (id: string) => dockLinks(keyOf(id) ?? "", linkRows.value);
/** The X on a connected dock: that line goes, by the same path as a drop on the empty map. */
function unlinkBy(id: string, dock: "in" | "out") {
  const ch = unlink(dock, keyOf(id) ?? "", linksOf(id)); if (ch) void change(ch);
}
async function change(ch: { agent: string; boss: string | null }) {
  try {
    const { was } = await setConnection(ch.agent, ch.boss);
    if (ch.boss) toast(`${ch.agent} now reports to ${ch.boss}`);
    else toast(`${ch.agent} has no boss now`, was ? { label: "Undo", run: () => void setConnection(ch.agent, was).catch((e: Error) => toast(e.message)) } : null, 8000);
  } catch (e) { toast((e as Error).message); }
}
// the same right-angled routing as a real line: out the pulled dock's side, into the far dock's side
const wirePath = computed(() => { const w = wire.value; if (!w) return ""; const out = w.dock === "out";
  return getSmoothStepPath({ sourceX: w.x0, sourceY: w.y0, sourcePosition: out ? Position.Bottom : Position.Left, targetX: w.ex, targetY: w.ey, targetPosition: out ? Position.Left : Position.Bottom, borderRadius: 10 })[0]; });
const refit = () => { userView = false; release(); pinned = null; focusOn = null; relayout(true); };
// the agent the owner just made from the map: when its card is there, the camera shows it
watch(() => !!props.reveal && people.value.some((p) => p.name === props.reveal), (there) => { if (there) refit(); }, { flush: "post" });
const onDbl = (e: MouseEvent) => { if (!(e.target as Element).closest(".fcard, .fquiet, .fit, .ffail, .ffl, [data-ask], .frg-h, [data-tray]")) refit(); };

// ---------- layout and motion ----------
// Places: target (from the layout) and cur (drawn now). A move tweens cur to target; every frame writes the nodes' positions
// and drawn heights and bumps `frame`, so the lines recompute from the same numbers in the same render.
const cur = new Map<string, Place>(), from = new Map<string, Place>(), target = new Map<string, Place>();
const frame = ref(0), size = ref({ w: 1, h: 1 });
const EST: Record<Kind, number> = { dir: 230, team: 81, card: 197, quiet: 80, field: 0 };
const dims = (id: string, kind: Kind) => { const n = vf.findNode(id); const h = n?.dimensions.height; return h && h > 0 ? h : EST[kind]; };
const nodeKinds = new Map<string, Kind>();
// nodes placed at an estimated height: their first measured one is taken at once, not grown into
let guessed = new Set<string>();
/** A card's own height changes at once; `--mgrow` is how far its drawn bottom edge is from that, so the edge travels with
 *  its lines (the card's paint layers end there; `data-short` clips content that is still below it). */
const grown = new Map<string, number>();
function growCard(id: string, h: number) {
  const real = vf.findNode(id)?.dimensions.height; if (!real) return;
  const g = Math.round((h - real) * 100) / 100; if (g === (grown.get(id) ?? 0)) return;
  const el = nodeEl(id)?.firstElementChild as HTMLElement | null | undefined; if (!el) return;
  grown.set(id, g); el.style.setProperty("--mgrow", g + "px"); el.toggleAttribute("data-short", g < 0);
}
const nodesRef = shallowRef<Node[]>([]);
const MOVE = 320;
// leave: the line, then the card (enter: mapDraw.ts)
const UNDRAW = 180, OUT = 200, FADE = 300;
const EASE = "cubic-bezier(.22,1,.36,1)", LINE_EASE = "cubic-bezier(.25,1,.5,1)";
const ease = (t: number) => 1 - (1 - t) ** 3;
let t0 = 0, mRaf = 0, holdUntil = 0; // the other cards close up only after a leaving line and card have mostly gone
function tick(t: number) {
  const u = t < t0 ? 0 : reduce ? 1 : Math.min(1, (t - t0) / MOVE), e = ease(u);
  let moved = false; // lines and fields are worked out again only when a place really changed
  for (const [id, b] of target) {
    const p = lerpPlace(from.get(id) ?? b, b, e);
    const o = cur.get(id); if (!o || !samePlace(o, p)) { cur.set(id, p); moved = true; }
    const n = vf.findNode(id);
    if (n && (n.position.x !== p.x || n.position.y !== p.y)) n.position = { x: p.x, y: p.y };
    if (!id.startsWith("f:")) growCard(id, p.h);
  }
  if (moved) frame.value++;
  mRaf = u < 1 ? requestAnimationFrame(tick) : 0;
}
/** When each node that is coming in starts to show: until then it has no place to move from. */
const showAt = new Map<string, number>();
function unseen(id: string, at: number) { const t = showAt.get(id); if (t !== undefined && t <= at) showAt.delete(id); return t !== undefined && t > at; }
/** Starts a move from where everything is drawn now (interruptible); a node nobody has seen yet is put at its place.
 *  Says how long until the nodes are in place. */
function moveTo(next: Map<string, Place>, now: boolean): number {
  const at = performance.now(), hold = now ? 0 : Math.max(0, holdUntil - at);
  from.clear(); for (const [id, b] of next) { const a = now || unseen(id, at) ? undefined : cur.get(id); from.set(id, !a ? b : guessed.has(id) ? { ...a, h: b.h, bus: b.bus } : a); }
  target.clear(); for (const [id, b] of next) target.set(id, b);
  cancelAnimationFrame(mRaf);
  now ||= [...next].every(([id, b]) => samePlace(from.get(id)!, b));
  // the first frame is written here, in the frame the change happened, so nothing paints at the new size with the old places
  t0 = now ? at - MOVE : at + hold; tick(at);
  return now ? Math.max(0, holdUntil - at) : hold + (reduce ? 0 : MOVE); // reduced motion: the nodes are put in place, no travel
}
/** A layout waits for the nodes Vue Flow has not measured yet (a card that joined; every card on the first open) and for
 *  fonts that are still loading, WAIT ms at most: nothing is placed or drawn at a guessed size, to move a moment later. */
const WAIT = 300;
let waitT = 0, waitOver = false, waitGlide = false;
const unsized = () => document.fonts?.status === "loading" || vf.getNodes.value.some((n) => n.data.k !== "field" && !gone.has(n.id) && !(n.dimensions.height > 0));
/** The free space a card keeps under it for the sign-in it needs (MapNeeds.vue), as drawn; a question's capsule keeps none. */
const roomOf = (id: string): number => (byId.value.get(id)?.row.needs?.length ? nodeEl(id)?.querySelector<HTMLElement>(".under")?.offsetHeight ?? 0 : 0);
/** Lays the map out from the nodes' measured heights and moves there. */
function relayout(glide = false) {
  const h = host.value; if (!h || !ready.value) return;
  W.value = h.clientWidth; H.value = h.clientHeight;
  const cw = CW.value, L = parseFloat(getComputedStyle(h).getPropertyValue("--bleed")) || 0;
  const ctl = narrow.value ? h.closest(".anv")?.querySelector<HTMLElement>(":scope > .anv-h.ov") : null;
  const M = 24, TOP = Math.max(60, ctl ? ctl.offsetTop + ctl.offsetHeight : 0), BOT = 0, aw = W.value - 2 * M - L, ah = H.value - TOP - BOT - 2 * M;
  // the camera works under what lies over the top of the map; the card places do not change with it
  const T = TOP + (props.inset ?? 0), fh = H.value - T - BOT - 2 * M;
  const ln = (t: TNode): LNode => ({ id: t.id, w: cw + reserveOf(t.id), card: cw, h: dims(t.id, t.kind), room: roomOf(t.id), dock: t.kind === "quiet" ? 20 : undefined, kids: t.kids.map(ln) });
  const dir: LNode | null = showDir.value ? { id: ROOT_ID(), w: cw + reserveOf(ROOT_ID()), card: cw, h: dims(ROOT_ID(), "dir"), kids: [] } : null;
  const m = layoutMap(dir, tree.value.map((t) => ({ id: t.id, solo: t.solo, root: ln(t.head) })), aw / Math.max(1, ah), narrow.value);
  const next = places(m, (id) => ({ w: cw + reserveOf(id), card: cw, h: dims(id, nodeKinds.get(id) ?? "card"), room: roomOf(id) }), dir?.id ?? null);
  syncNodes(next); // new nodes mount unseen, so they can be measured
  if (!waitOver && unsized()) {
    waitGlide ||= glide;
    if (!waitT) { waitT = window.setTimeout(() => { waitOver = true; relayout(); }, WAIT); void document.fonts?.ready.then(() => { if (waitT) relayout(); }); }
    return;
  }
  clearTimeout(waitT); waitT = 0; waitOver = false; glide ||= waitGlide; waitGlide = false;
  const ts = treeSig(), folding = pinned && !pinned.focus && pinned.sig === null ? pinned.id : null; // a fold's own change is no join or leave
  const joined = lastSig !== null && [...byId.value.keys()].some((id) => !known.has(id));
  held = holds(held, wasFolded, !folding && lastSig !== null && lastSig !== ts, false, joined);
  known = new Set(byId.value.keys());
  lastSig = ts; wasFolded = [...folded.value].some((id) => id === ROOT_ID() || byId.value.has(id) || (id.startsWith("rg:") && regionOf.value.has(id.slice(3))));
  if (pinned) { if (pinned.sig === null) pinned.sig = ts; else if (pinned.sig !== ts) pinned = null; }
  if (!mapPrefs.auto) { held = false; pinned = null; }
  const kept = held ? holdOrRelease(next, target, upOfTree(), folding?.startsWith("rg:") ? "f:" + folding.slice(3) : undefined) : null;
  if (held && !kept) { held = false; pinned = null; needFit = true; } // a hold never keeps a card above its boss (G721)
  const pin = held ? ROOT_ID() : pinned?.id; // a held map keeps its camera too
  if (kept) for (const [id, p] of kept) next.set(id, p);
  else if (pin) for (const [id, p] of pinPlaces(next, target, pin)) next.set(id, p); // a fold or unfold changes only what is under the card (mapLayout.ts)
  const laid = new Map(next), up = upOfTree();
  // a team just closed: the cards its opening pushed aside go back to their spots, unless moved by hand or the spot is taken (G889)
  const shut = folding?.startsWith("rg:") && folded.value.has(folding) ? folding : null, pushes = shut ? mapPrefs.pushed[shut] : undefined;
  if (shut && pushes) {
    const idOf = new Map([...next.keys()].flatMap((id) => { const k = placeKey(id); return k ? [[k, id] as const] : []; }));
    const taken = [...next].filter(([id]) => !id.startsWith("f:") && !pushes[placeKey(id) ?? ""]).map(([id, p]) => { const s = savedOf(id); return { x: s?.x ?? p.x, y: s?.y ?? p.y, w: p.w, h: p.h }; });
    const back = undoPush(pushes, (k) => mapPrefs.positions[k], (k) => next.get(idOf.get(k) ?? ""), taken);
    saveMapPrefs({ positions: back, pushed: { [shut]: null } });
  }
  const hand = handPlaces(next, target, savedOf, mapPrefs.auto, up);
  handMoved = hand.moved;
  for (const [id, p] of hand.places) next.set(id, p);
  // a team just opened: its members come back at their offset from the name card, then cards in the way move aside, saved (G887)
  const team = folding?.startsWith("rg:") && !folded.value.has(folding) ? folding : null;
  if (team && next.has(team)) {
    const underTeam = (id: string) => { for (let n: string | undefined = id, i = 0; n && i < 40; n = up.get(n), i++) if (n === team) return true; return false; };
    const shown = [...next.keys()].filter((id) => id !== team && !id.startsWith("f:") && underTeam(id));
    const opened = shown.filter((id) => !target.has(id)), plain = opened.filter((id) => !savedOf(id));
    const placed = openUnder(next, laid, team, plain);
    fitFields(next, new Set(placed), up);
    const was = new Map(next), wasSaved = new Set([...next.keys()].filter((id) => savedOf(id)));
    const pushed = pushAside(next, new Set([team, "f:" + team.slice(3), ...shown]), up);
    fitFields(next, pushed, up);
    const notes: Record<string, Push> = {};
    for (const id of pushed) { const k = placeKey(id), a = was.get(id), b = next.get(id); if (k && a && b) notes[k] = { from: { x: Math.round(a.x), y: Math.round(a.y) }, to: { x: snap(b.x), y: snap(b.y) }, saved: wasSaved.has(id) }; }
    saveMapPrefs({ pushed: { [team]: Object.keys(notes).length ? notes : null } });
    const save: Record<string, Spot> = {};
    for (const id of [...opened, ...pushed]) { const k = placeKey(id), p = next.get(id); if (k && p) save[k] = { x: snap(p.x), y: snap(p.y) }; }
    for (const id of [...placed, ...pushed]) handMoved.add(id);
    if (Object.keys(save).length) saveMapPrefs({ positions: save });
  }
  // auto placement off: what the map placed now is the card's own place from here on
  if (!mapPrefs.auto) {
    const fresh: Record<string, Spot> = {};
    for (const [id, p] of next) { const k = keyOf(id); if (k && !mapPrefs.positions[k]) fresh[k] = { x: Math.round(p.x), y: Math.round(p.y) }; }
    if (Object.keys(fresh).length) saveMapPrefs({ positions: fresh });
  }
  // the box the camera fits: the layout's, or with cards placed by hand the box around everything drawn
  const bb = handMoved.size ? bounds(next) : { x: 0, y: 0, w: m.w, h: m.h };
  size.value = pin ? { w: Math.max(size.value.w, bb.w), h: Math.max(size.value.h, bb.h) } : { w: bb.w, h: bb.h };
  const first = !booted, fresh = [...entering];
  const inPlace = moveTo(next, first), moves = !first && !reduce && inPlace >= MOVE;
  guessed = new Set([...m.at.keys()].filter((id) => !vf.findNode(id)?.dimensions.height));
  // the draw: after the move, never during it
  enterAfter = first ? 0 : inPlace;
  void nextTick(() => { if (fresh.length) enter(fresh, enterAfter); lit.value = true; });
  // camera: fit on open, resize and Fit; a live change keeps the camera, unless the user has not moved it and the map no
  // longer fits (a card grew or an agent joined, so the lowest card would slide off the bottom)
  const fk = narrow.value ? Math.max(0.7, Math.min(1, aw / bb.w)) : Math.max(KMIN, Math.min(aw / bb.w, fh / bb.h, 1.6));
  const fit = narrow.value ? { k: fk, x: L + M + (aw - bb.w * fk) / 2 - bb.x * fk, y: T + (ctl ? 8 : M) - bb.y * fk } : { k: fk, x: L + M + Math.max(0, (aw - bb.w * fk) / 2) - bb.x * fk, y: T + M + Math.max(0, (fh - bb.h * fk) / 2) - bb.y * fk };
  const v = vf.viewport.value, spill = !userView && (v.y + (bb.y + bb.h) * v.zoom > H.value - BOT - M + 1 || v.zoom > fit.k + 0.01);
  let to = { x: v.x, y: v.y, k: v.zoom };
  if (!pin && !userView && (needFit || spill)) { if (spill && !needFit) glide = true; to = fit; }
  if (m.at.size) needFit = false;
  // pan the picked card into view, only while the user has not moved the camera
  const sel = selId.value ? next.get(selId.value) : null;
  if (sel && !userView && !pin) {
    const sx = to.x + sel.x * to.k, sy = to.y + sel.y * to.k, sw = sel.w * to.k, sh = sel.h * to.k;
    if (sx < L + M || sx + sw > W.value - (props.cover ?? 0) - M || sy < T + M || sy + sh > H.value - BOT) {
      to = { ...to, x: to.x + (L + (W.value - L - (props.cover ?? 0)) / 2 - (sx + sw / 2)), y: to.y + ((H.value - BOT) / 2 - (sy + sh / 2)) }; glide = true;
    }
  }
  // a tapped card: the camera brings the card's middle (its tray beside it left out) to the middle of the map area the chat leaves free, at the zoom it has (owner 12012)
  const fc = focusOn ? next.get(focusOn) : null;
  if (fc) { to = focusView({ ...fc, w: CW.value }, v.zoom, { left: L, right: W.value - (props.cover ?? 0), top: T, bottom: H.value - BOT }); glide = true; }
  // a camera that follows a move of the cards travels with them: same time, same curve. A camera that travels to show a
  // new card is a move too: the card draws once the picture stands still.
  const hold = moves ? inPlace - MOVE : 0;
  if (glideTo(to, glide, moves || fresh.length ? MOVE / 1000 : undefined, hold / 1000) && fresh.length) enterAfter = Math.max(enterAfter, hold + MOVE);
  booted = true;
}
/** Node to boss, as the tree hangs now. */
function upOfTree(): Map<string, string> {
  const up = new Map<string, string>(), walk = (t: TNode) => t.kids.forEach((k) => { up.set(k.id, t.id); walk(k); });
  for (const { head } of tree.value) { if (showDir.value) up.set(head.id, ROOT_ID()); walk(head); }
  return up;
}
/** Adds new nodes (returned, to come in), keeps the rest, and lets gone ones leave at their last place before removal. */
const gone = new Map<string, number>(), entering = new Set<string>();
let enterAfter = 0;
function syncNodes(next: Map<string, Place>): string[] {
  const have = new Map(vf.getNodes.value.map((n) => [n.id, n])), add: Node[] = [];
  const kindOf2 = (id: string): Kind => (id === ROOT_ID() ? "dir" : id.startsWith("rg:") ? "team" : id.startsWith("f:") ? "field" : id.startsWith("q:") ? "quiet" : "card");
  for (const [id, b] of next) {
    const k = kindOf2(id); nodeKinds.set(id, k);
    if (gone.has(id)) { clearTimeout(gone.get(id)); gone.delete(id); const n = have.get(id); if (n) n.class = ""; }
    if (!have.has(id)) add.push({ id, type: "m", position: { x: b.x, y: b.y }, data: { k }, zIndex: k === "field" ? 0 : 2, class: "fm-new", draggable: false, selectable: false, connectable: false, focusable: false });
  }
  if (add.length) { vf.addNodes(add); for (const n of add) entering.add(n.id); }
  for (const [id, n] of have) {
    if (next.has(id) || gone.has(id)) continue;
    n.class = "fm-gone"; target.delete(id); holdUntil = performance.now() + UNDRAW + OUT / 2;
    gone.set(id, window.setTimeout(() => { gone.delete(id); vf.removeNodes([id]); cur.delete(id); nodeKinds.delete(id); grown.delete(id); }, UNDRAW + OUT + 40));
  }
  nodesRef.value = vf.getNodes.value;
  return add.map((n) => n.id);
}
const nodeEl = (id: string) => host.value?.querySelector<HTMLElement>(`.vue-flow__node[data-id="${CSS.escape(id)}"]`) ?? null;
const cardEl = (id: string) => nodeEl(id)?.querySelector<HTMLElement>(".fcard") ?? null;
/** The draw (mapDraw.ts): each node's line grows from its boss to it, and the node comes in as the line arrives (fade; a
 *  card or name card also grows from 0.96). Top down, the nodes under one boss a short step apart, the whole of it inside
 *  the cap however many there are. `after` is when the move before it ends; Reduced motion: plain fades, same order. */
function enter(ids: string[], after = 0) {
  void fiberGeo.value; // who hangs under whom, as drawn now
  const upOf = (id: string) => link.get(id)?.up ?? quietUp.get(id) ?? null, isField = (id: string) => nodeKinds.get(id) === "field";
  const byPlace = (a: string, b: string) => { const p = target.get(a), q = target.get(b); return (p?.y ?? 0) - (q?.y ?? 0) || (p?.x ?? 0) - (q?.x ?? 0); };
  const cardMs = reduce ? FADE : PLAN.card;
  // a line takes time by its length where the layout puts it (its boss may still be on its way there); reduced motion: nothing grows
  const ends: Links = new Map(), folds = routes((id) => target.get(id) ?? null, ends, new Map());
  const lenOf = (id: string) => { const pts = ends.get(id)?.pts ?? folds.find((l) => l.key === id)?.pts; return pts && !reduce ? lineLen(pts) : undefined; };
  const plan = drawPlan(ids.filter((id) => !isField(id)).sort(byPlace).map((id) => ({ id, up: upOf(id), line: upOf(id) != null, len: lenOf(id) })), cardMs);
  const anims: Animation[] = [], words: (() => void)[] = [], shows: [string, number][] = [];
  for (const id of ids) {
    entering.delete(id);
    const n = vf.findNode(id), el = nodeEl(id)?.firstElementChild as HTMLElement | null | undefined, field = isField(id);
    // a team's field comes in with its name card
    const t = plan.at.get(field ? "rg:" + id.slice(2) : id) ?? { line: null, lineMs: 0, card: 0 }, delay = after + t.card;
    showAt.set(id, Infinity); shows.push([id, delay]);
    if (el) anims.push(el.animate([reduce || field ? { opacity: 0, offset: 0 } : { opacity: 0, transform: "scale(.96)", offset: 0 }], { duration: cardMs, delay, easing: reduce ? "ease" : EASE, fill: "backwards" }));
    if (n) n.class = ""; // the animation holds it unseen from here
    if (!el) continue;
    // team signage comes in word by word (GSAP; the words are aria-hidden copies, the name itself is never split)
    if (!reduce && id.startsWith("rg:")) words.push(() => { const ws = el.querySelectorAll(".fw"); if (ws.length) gsap.from(ws, { yPercent: 70, opacity: 0, duration: 0.4, ease: "power3.out", stagger: 0.04, delay: delay / 1000, clearProps: "transform,opacity" }); });
    // reduced motion: a line fades in with its card
    if (t.line != null) anims.push(...draw(id, after + (reduce ? t.card : t.line), t.lineMs));
  }
  playTogether(anims, () => { const now = performance.now(); for (const [id, delay] of shows) showAt.set(id, now + delay); gctx.add(() => { for (const w of words) w(); }); }); // `words`: what starts with the clock
}
/** The line to a node draws from its boss to the card; the boss's ring shows with it when it is new. */
function draw(key: string, delay: number, ms: number): Animation[] {
  const path = host.value?.querySelector<SVGPathElement>(`.fb[data-k="${CSS.escape(key)}"]`), out: Animation[] = []; if (!path) return out;
  // the picked and hovered overlays of this line draw with it, so a chat open on load does not show its chain before the map
  for (const p of [path, ...(host.value?.querySelectorAll<SVGPathElement>(`.fbo[data-o="${CSS.escape(key)}"]`) ?? [])]) {
    if (reduce) out.push(p.animate([{ opacity: 0, offset: 0 }], { duration: FADE, delay, easing: "ease", fill: "backwards" }));
    // pathLength is 1: a dash of 1 shifted by a hair over 1 shows nothing, not even a round cap
    else out.push(p.animate([{ strokeDasharray: "1 2", strokeDashoffset: "1.01" }, { strokeDasharray: "1 2", strokeDashoffset: "0" }], { duration: ms, delay, easing: LINE_EASE, fill: "backwards" }));
  }
  const port = "a:" + (path.dataset.up || key);
  if (!seenPorts.has(port)) host.value?.querySelectorAll(`.fport[data-k="${CSS.escape(port)}"], .fpo[data-o="${CSS.escape(port)}"]`).forEach((c) => out.push(c.animate([{ opacity: 0, offset: 0 }], { duration: 120, delay, fill: "backwards" })));
  return out;
}

// ---------- lines: from the places drawn this frame ----------
type Links = Map<string, { up: string; pts: Pt[]; rg: string }>;
const link: Links = new Map();
// a quiet fold has no link of its own (its line is an extra); its boss sets when it comes in on load
const quietUp = new Map<string, string>();
const chainOf = (n: string) => { const c = [n]; while (link.has(c[0]) && !c.includes(link.get(c[0])!.up)) c.unshift(link.get(c[0])!.up); return c; };
const box = (id: string): Place | null => cur.get(id) ?? null;
/** The lines between the places `box` gives: into `link` the line to each node from its boss, into `quietUp` the boss of
 *  each quiet fold, whose lines it returns. */
function routes(box: (id: string) => Place | null, link: Links, quietUp: Map<string, string>) {
  const extra: { key: string; pts: Pt[]; rg: string }[] = [];
  const d = showDir.value ? box(ROOT_ID()) : null;
  for (const { rg, head } of tree.value) {
    const hb = box(head.id); if (!hb) continue;
    const lead = head.kind === "team" ? regionOf.value.get(rg)?.list.find((p) => p.lead) : byId.value.get(head.id);
    const over = head.kind === "team" && lead?.boss && lead.boss !== directorName() ? people.value.find((p) => p.name === lead.boss && p.team !== rg) : undefined;
    const ob = over ? box(over.id) : null;
    const hand = handMoved.has(head.id) || handMoved.has(ROOT_ID());
    const trunk = lead?.orphan ? null : ob ? treeRoute(ob, hb) : d ? (hand ? treeRoute(d, hb) : trunkRoute(d, hb, hb.vx, hb.vy)) : null;
    if (head.kind === "quiet") { if (trunk) { quietUp.set(head.id, ROOT_ID()); extra.push({ key: head.id, pts: trunk, rg }); } continue; }
    if (trunk) link.set(head.id, { up: ob ? over!.id : ROOT_ID(), rg, pts: trunk });
    const walk = (t: TNode, up: string, ub: Box) => {
      for (const k of t.kids) {
        const kb = box(k.id); if (!kb) continue;
        const pts = treeRoute(ub, kb, k.kind === "quiet" ? 20 : undefined);
        if (k.kind === "quiet") { quietUp.set(k.id, up); extra.push({ key: k.id, pts, rg }); } else { link.set(k.id, { up, rg, pts }); walk(k, k.id, kb); }
      }
    };
    walk(head, head.id, hb);
  }
  return extra;
}
const fiberGeo = computed(() => {
  void frame.value; void nodesRef.value;
  link.clear(); quietUp.clear(); const extra = routes(box, link, quietUp);
  return { links: [...link.entries()].map(([key, l]) => ({ key, pts: l.pts, rg: l.rg })), extra };
});

// ---------- hover: a peek next to the card and its chain lit (desktop with a mouse only) ----------
const fine = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
const hover = ref<{ id: string; x: number; y: number; on: boolean; ox?: string } | null>(null), pop = ref<HTMLElement | null>(null);
let hoverT = 0, leaveT = 0;
// One clock for hover: nothing changes until `hover.on` flips, and every part (card, lines, ports, neighbours, peek) reads that
// one flag in the same render, with the same duration and easing (--hv-d, --hv-e). In waits HV_IN so a pass-over does nothing;
// out waits HV_OUT so the pointer can reach the peek.
const HV_IN = 70, HV_OUT = 120;
const hotId = computed(() => (hover.value?.on ? hover.value.id : null));
const shown = ref<{ id: string; x: number; y: number; ox?: string } | null>(null);
watch(hover, (v) => { if (v) shown.value = v; }, { flush: "sync" });
function onHover(id: string, on: boolean, el: HTMLElement) {
  if (!fine || narrow.value || isMoving()) return;
  clearTimeout(leaveT); clearTimeout(hoverT);
  if (!on) { leaveT = window.setTimeout(() => { hover.value = null; }, HV_OUT); return; }
  if (hotId.value === id) return;
  hoverT = window.setTimeout(() => void place(id, el), HV_IN);
}
// a team's field lights with a hovered card inside it, or with its own header, on the same clock
const rgHov = ref<string | null>(null); let rgT = 0;
const onRgHover = (id: string, on: boolean) => { if (!fine || narrow.value || isMoving()) return; clearTimeout(rgT); rgT = window.setTimeout(() => { rgHov.value = on ? id : null; }, on ? HV_IN : HV_OUT); };
const hotRg = computed(() => { const id = hotId.value; return (id && byId.value.get(id)?.team) || rgHov.value; });
const popIn = () => clearTimeout(leaveT);
const popOut = () => { leaveT = window.setTimeout(() => { hover.value = null; }, HV_OUT); };
async function place(id: string, el: HTMLElement) {
  if (dragging || !el.isConnected) return;
  const was = hover.value; hover.value = { id, x: was?.x ?? 0, y: was?.y ?? 0, on: false, ox: was?.ox }; await nextTick(); const pe = pop.value, h = host.value; if (!pe || !h) return;
  const m = h.getBoundingClientRect(), r = el.getBoundingClientRect(), pw = pe.offsetWidth, ph = pe.offsetHeight, right = W.value - (props.cover ?? 0) - 8;
  // right of the card first (its lines enter on the left), then left of it; kept inside the part of the map the panel leaves free
  let x = r.right - m.left + 12, ox = "left"; if (x + pw > right) { x = r.left - m.left - 12 - pw; ox = "right"; } x = Math.max(8 + (parseFloat(getComputedStyle(h).getPropertyValue("--bleed")) || 0), Math.min(x, right - pw));
  const y = Math.max(8, Math.min(r.top - m.top, H.value - 52 - ph - 8));
  hover.value = { id, x, y, on: true, ox }; // it grows from the corner next to its card
}
const peek = computed(() => {
  const id = shown.value?.id; if (!id) return null; const p = byId.value.get(id); if (!p) return null;
  const r = p.row, c = ctxView(r), tasks = r.tasks ?? [], cur = tasks.find((t) => t.status === "in_progress"), done = tasks.filter((t) => t.status === "done").length, now = net.now || Date.now();
  const team = regions.value.find((x) => x.list.some((q) => q.id === id));
  // a row with `model` draws the model label before its text
  const rows: [label: string, text: string, model?: string][] = [];
  if (r.model) rows.push(["Model", r.effort ? ` · ${r.effort}` : "", r.model]);
  if (c) rows.push(["Context", `${Math.round(c.pct)}%`]);
  if (r.cost != null) rows.push(["Cost so far", `$${r.cost.toFixed(2)}`]);
  if (tasks.length) rows.push(["Task", `${done}/${tasks.length}${cur ? ` · ${cur.text}` : ""}`]);
  if (r.lastMsg) rows.push(["Last message", `${r.lastMsg.dir === "in" ? "from" : "to"} ${strip(r.lastMsg.peer)}, ${agoWords(now - r.lastMsg.at)}`]);
  if (p.boss) rows.push(["Boss", p.boss]);
  if (team) rows.push(["Team", team.title]);
  const since = r.spawnedAt ?? r.lifeSince; if (since) rows.push(["Up for", agoWords(now - since).replace(" ago", "").replace("now", "under 2 min")]);
  return { name: p.name, row: r, rows };
});
watch(() => selId.value, () => { hover.value = null; });

/** The picked chain (agent: up to the director; team: its lines) and the hovered chain (up to the director and every report under it). */
const selKeys = computed(() => {
  const sel = selId.value, g = fiberGeo.value; if (!sel) return new Set<string>();
  if (sel.startsWith("team:")) { const t = sel.slice(5); return new Set([...g.links, ...g.extra].filter((l) => l.rg === t).map((l) => l.key)); }
  return new Set(chainOf(sel));
});
const hotKeys = computed(() => {
  const id = hotId.value, g = fiberGeo.value; if (!id) return new Set<string>();
  const out = new Set(chainOf(id)); for (const l of g.links) if (chainOf(l.key).includes(id)) out.add(l.key);
  return out;
});
const idleIds = computed(() => new Set(people.value.filter((p) => p.state === "idle").map((p) => p.id)));
/** A line inside a team takes the team's colour; the trunks from the director and the "No team" group stay neutral. */
const lineHue = (key: string, rg: string) => (key.startsWith("rg:") || rg === "open" ? null : hueOf.value.get(rg) ?? null);
/** Keeps each item that says the same as before, and the whole list when every item was kept. */
function kept<T>(prev: T[] | undefined, next: T[], key: (x: T) => string): T[] {
  const old = new Map(prev?.map((x) => [key(x), x]));
  const out = next.map((x) => same(old.get(key(x)), x));
  return prev && out.length === prev.length && out.every((x, i) => x === prev[i]) ? prev : out;
}
// the order never changes (moving a path in the DOM would cut its transition): the hovered and the picked chain are overlays
// above every line, shown by opacity, so a shared trunk shows their colour
const paths = computed<Line[]>((prev) => { const g = fiberGeo.value, sk = selKeys.value, hk = hotKeys.value; return kept(prev, [...g.links, ...g.extra].map((l) => ({ key: l.key, up: link.get(l.key)?.up ?? "", d: linePath(l.pts), sel: sk.has(l.key), hot: hk.has(l.key), th: lineHue(l.key, l.rg), q: idleIds.value.has(l.key) || !link.has(l.key) })), (x) => x.key); });
/** A ring where a line leaves its boss (one per boss; a line's end runs into the card's edge). */
const ports = computed<Port[]>((prev) => {
  const pm = new Map<string, Port>(), sk = selKeys.value, hk = hotKeys.value;
  for (const l of [...fiberGeo.value.links, ...fiberGeo.value.extra]) {
    const q = l.pts[0], up = link.get(l.key)?.up ?? l.key, k = "a:" + up; let c = pm.get(k);
    if (!c) { c = { k, x: q[0], y: q[1], sel: false, hot: false, th: l.rg === "open" ? null : hueOf.value.get(l.rg) ?? null }; pm.set(k, c); }
    c.sel ||= sk.has(l.key); c.hot ||= hk.has(l.key);
  }
  return kept(prev, [...pm.values()], (x) => x.k);
});
/** A line that leaves is drawn once more at its last place and runs back into its boss, before its card goes. */
const ghosts = ref<{ key: string; d: string; th: number | null }[]>([]);
let ghostN = 0;
const seenPorts = new Set<string>();
watch(ports, (_now, was) => { seenPorts.clear(); for (const p of was ?? []) seenPorts.add(p.k); });
watch(paths, (now, was) => {
  if (!booted || !lit.value || !was) return; // until the first draw is lit, lines come in with their cards (enter), never on their own
  const had = new Set(was.map((p) => p.key)), keys = new Set(now.map((p) => p.key));
  // a new line to a card that was already there (the director arrives: the trunks appear) draws too, after its boss is in
  const late = now.filter((p) => !had.has(p.key) && !entering.has(p.key)).map((p) => [p.key, entering.has(p.up) ? enterAfter + PLAN.card : 0] as const);
  if (late.length) void nextTick(() => { for (const [k, delay] of late) draw(k, delay, PLAN.line); });
  const out = was.filter((p) => !keys.has(p.key)); if (!out.length) return;
  const gs = out.map((p) => ({ key: "g" + ghostN++, d: p.d, th: p.th })), ks = new Set(gs.map((x) => x.key));
  ghosts.value = [...ghosts.value, ...gs];
  window.setTimeout(() => { ghosts.value = ghosts.value.filter((x) => !ks.has(x.key)); }, (reduce ? OUT : UNDRAW) + 40);
  void nextTick(() => { for (const g of gs) host.value?.querySelector(`.fb[data-g="${g.key}"]`)?.animate(reduce ? [{ opacity: 1 }, { opacity: 0 }] : [{ strokeDasharray: "1 2", strokeDashoffset: "0" }, { strokeDasharray: "1 2", strokeDashoffset: "1.01" }], { duration: reduce ? OUT : UNDRAW, easing: LINE_EASE, fill: "forwards" }); });
});

/** One calm hue per team, stable across reloads (hash of the id); greens, ambers and reds stay free for state. */
// five line colours (cyan, blue, indigo, violet, magenta), all clear of the state colours. Each team keeps the hue its id hashes to unless an earlier
// region took it or it sits next to the previous region's hue on the wheel; then the next free hue in turn.
const HUES = [195, 225, 260, 295, 330];
const hashId = (id: string) => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };
const hueOf = computed(() => {
  const m = new Map<string, number>(), used = new Set<number>(); let prev = -9;
  for (const r of regions.value) {
    if (r.id === "open") continue;
    const n = HUES.length, start = hashId(r.id) % n, near = (i: number) => prev >= 0 && (Math.abs(i - prev) <= 1 || Math.abs(i - prev) === n - 1);
    let i = start;
    for (let j = 0; j < n; j++) { const c = (start + j) % n; if (!used.has(c) && !near(c)) { i = c; break; } if (j === n - 1) { const f = [...Array(n).keys()].map((k) => (start + k) % n).find((k) => !used.has(k)); i = f ?? start; } }
    used.add(i); prev = i; m.set(r.id, HUES[i]);
  }
  return m;
});
const teamHue = (id: string) => hueOf.value.get(id) ?? 0;

// ---------- the message light ----------
const route = computed<Pt[] | null>(() => {
  const f = flight.value; void fiberGeo.value; if (!f) return null;
  const a = byName.value.get(f.from), b = byName.value.get(f.to); if (!a || !b) return null;
  const ca = chainOf(a.id), cb = chainOf(b.id); let i = 0; while (i < ca.length && i < cb.length && ca[i] === cb[i]) i++;
  if (!ca.every((n, j) => j === 0 || link.has(n)) && ca.length < 2 && a.name !== directorName()) return null;
  const pts: Pt[] = [];
  for (let j = ca.length - 1; j >= i; j--) { const l = link.get(ca[j]); if (l) pts.push(...[...l.pts].reverse()); }
  for (let j = i; j < cb.length; j++) { const l = link.get(cb[j]); if (l) pts.push(...l.pts); }
  const c = clean(pts);
  return c.length > 1 ? c : null;
});
const beamD = computed(() => (route.value ? linePath(route.value) : null));
const beamCol = computed(() => (flight.value ? kindOf(flight.value.kind)[0] : "#38c6d9"));
// The message beam is drawn outside Vue: each frame sets a dash on two paths and the ends of their gradient.
const beamEls: MapCtx["beamEls"] = { tailA: null, tailB: null, grad: null };
let fs = { t0: 0, D: 0, landed: false, miss: 0 };
// the beam's tail follows LAG ms behind its tip, so the beam is as long as it is fast: it grows out of the sender, is longest
// mid-way (MAXLEN at most) and closes up into the receiver
const LAG = 170, MAXLEN = 170;
const inOut = (u: number) => { const v = Math.min(1, Math.max(0, u)); return v < 0.5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2; };
/** A card's ring glows in the message colour: in over `inMs`, a short hold, then a slow fade (opacity of the ring only). */
function glow(id: string | undefined, col: string, inMs: number, peak = 1, hold = 250, out = 800) {
  const el = id ? cardEl(id) : null; if (!el) return;
  el.style.setProperty("--gk", col); el.dataset.glow = "";
  const T = inMs + hold + out, an = el.animate([{ opacity: peak, offset: inMs / T, easing: "linear" }, { opacity: peak, offset: (inMs + hold) / T, easing: "ease-out" }], { duration: T, easing: "ease-out", pseudoElement: "::after" });
  an.id = "glow"; an.onfinish = () => { if (!el.getAnimations({ subtree: true }).some((x) => x.id === "glow" && x.playState === "running")) delete el.dataset.glow; };
}
function beamFrame(t: number) {
  const f = flight.value, { tailA: a, tailB: b, grad: gr } = beamEls; if (!f) return;
  const L = a && beamD.value ? a.getTotalLength() : 0;
  // no route (an end is not on the map) or not rendered yet: give it a few frames, then drop it
  if (!a || !b || !gr || !L) { if (++fs.miss > 6) endFlight(); else raf = requestAnimationFrame(beamFrame); return; }
  if (!fs.t0) { fs.t0 = t; fs.D = Math.max(600, Math.min(1400, 420 + L * 0.9)); glow(byName.value.get(f.from)?.id, beamCol.value, 100, 0.9, 40, 360); } // the sender blinks as the beam leaves
  const e = t - fs.t0, pos = L * inOut(e / fs.D), from = Math.max(L * inOut((e - LAG) / fs.D), pos - MAXLEN), len = pos - from;
  const h = a.getPointAtLength(pos), q = a.getPointAtLength(from), da = `${len} ${L + 20}`, off = String(-from), show = len > 0.5 ? "" : "0";
  for (const x of [a, b]) { x.setAttribute("stroke-dasharray", da); x.setAttribute("stroke-dashoffset", off); x.style.opacity = show; }
  gr.setAttribute("x1", String(q.x)); gr.setAttribute("y1", String(q.y)); gr.setAttribute("x2", String(h.x)); gr.setAttribute("y2", String(h.y));
  if (e >= fs.D && !fs.landed) { fs.landed = true; glow(byName.value.get(f.to)?.id, beamCol.value, 150); }
  if (e > fs.D + LAG + 20) { endFlight(); return; }
  raf = requestAnimationFrame(beamFrame);
}
const sheetOpen = computed(() => narrow.value && !!selId.value);

/** The map waits (hidden) for the team list, so the load motion plays once on the settled layout; at most half a second. */
const ready = ref(false), lit = ref(false); let readyT = 0;
// the page keeps its loading state over the map until here, so a reload never shows an empty map (G956)
watch(lit, (l) => { if (l) emit("drawn"); });
void loadMapPrefs();
watch([() => live.value.length > 0, () => teams.list.length, () => mapPrefs.loaded], ([has, tn, loaded]) => {
  if (ready.value || !has || !loaded) return;
  if (tn) ready.value = true; else readyT ||= window.setTimeout(() => { ready.value = true; }, 500);
}, { immediate: true });

// One layout pass per change. The structure (who hangs where) and the measured heights both feed it; a height change is
// handled in the same frame Vue Flow measured it (its ResizeObserver runs after layout and before paint).
const treeSig = (): string => tree.value.map((t) => { const s = (n: TNode): string => n.id + "(" + n.kids.map(s).join(",") + ")"; return s(t.head); }).join("|");
const structSig = computed(() => [ready.value, CW.value, showDir.value, ROOT_ID(), ...[ROOT_ID(), ...byId.value.keys()].map((id) => reserveOf(id)), treeSig()].join("|"));
// a team's field is left out: its size is what the layout gives it, so it would call for a layout on every frame of a move
const heightSig = computed(() => vf.getNodes.value.filter((n) => n.data.k !== "field").map((n) => n.id + ":" + Math.round(n.dimensions.height * 2)).join("|"));
// First open, and every open after the map was rebuilt (a tab switch, 2D/3D, a route back): the same layout as any later
// change. The nodes mount unseen, Vue Flow measures them, then they are placed and the draw runs.
watch(structSig, () => relayout(booted && !userView), { immediate: true }); // before the host is mounted this waits for onMounted
watch(heightSig, () => relayout());
// a sign-in that comes or goes: the room under its card is measured once the strip is drawn
const needSig = computed(() => [...byId.value.values()].flatMap((p) => (p.row.needs ?? []).map((n) => p.id + needKey(n))).join("|"));
watch(needSig, () => { if (booted) relayout(true); }, { flush: "post" });

let ro: ResizeObserver | null = null, timer = 0;
// A size that changes frame after frame (a split pane on its way in or out, a window being dragged) must not re-layout
// the map on each frame: that re-ran the layout and moved every card (the split flash, 2026-12-06). Each frame only
// restarts the settle timer, so the map re-fits once, when the size has stopped (soon, 120 ms after the last frame).
const resized = () => {
  // the observer's first call, and any call that brings no new size, changes nothing: the first open fits by itself
  const h = host.value; if (!booted || !h || (h.clientWidth === W.value && h.clientHeight === H.value)) return;
  needFit = true; soon();
};
// glides: a selection that opens the chat lands here 120 ms in, and a plain relayout cut the split's camera glide short
const soon = () => { clearTimeout(timer); timer = window.setTimeout(() => { relayout(true); }, 120); };
watch([layoutKey, teamsKey, () => selId.value, () => props.cover], () => { if (booted) soon(); });
// the tip over the top came or went: fit again, unless the user moved the camera. One that comes (during the open) sets the
// camera at once, so nothing is on its way outside the view; one that goes lets the camera glide back.
watch(() => props.inset, (inset) => { needFit = true; if (booted) relayout(!inset); });
// the switch: off keeps every card where it is drawn; on lays the whole map out again
watch(() => mapPrefs.auto, (on) => { if (!booted) return; if (on) { handMoved = new Set(); release(); pinned = null; } relayout(on); });
onMounted(() => { applyDots(); relayout(); ro = new ResizeObserver(resized); host.value && ro.observe(host.value); });
onBeforeUnmount(() => { endHand(); stopCam(); gctx.revert(); ro?.disconnect(); clearTimeout(timer); clearTimeout(waitT); clearTimeout(readyT); clearTimeout(hoverT); clearTimeout(leaveT); clearTimeout(rgT); clearTimeout(movingT); clock.heldUntil = 0; cancelAnimationFrame(raf); cancelAnimationFrame(mRaf); for (const t of gone.values()) clearTimeout(t); });
/** A tap on a card opens its chat and centres the card in the free map area: the camera moves, no card moves (pinned). */
const pick = (id: string) => { if (panned) return; focusOn = id; pinned = { id, sig: null, focus: true }; emit("select", id); soon(); };
// the chat closed: a tap's pin ends, so the map fits its pane again as before
watch(selId, (id) => { if (!id && pinned?.focus) { pinned = null; focusOn = null; } });
/** A team is selectable on its name card and its field; cards inside keep their own click. */
const pickTeam = (id: string) => { if (panned || id === "open") return; emit("select", "team:" + id); };
const fieldBox = (id: string) => { void frame.value; const p = cur.get(id); return p ? { width: p.w + "px", height: p.h + "px" } : undefined; };
const quietOf = (id: string): Quiet[] => { void tree.value; return (quietLists.get(id) ?? []).map((q) => ({ id: q.id, name: q.name, done: !!q.row.tasks?.length })); };
/** A click on a background child: a service job opens the agent's panel (Background jobs), any other child opens its chat at the call that started it. */
function child(id: string, link: ChildLink) {
  if (panned) return;
  if (link.to === "job") { marked.job = link.id; emit("details", id); return; }
  emit("select", id);
  if (link.call) { const p = panelOf(link.agent); p.tool = { item: link.call, n: (p.tool?.n ?? 0) + 1 }; }
}
watch(selId, (id) => { if (marked.child && byId.value.get(id ?? "")?.name !== marked.child.agent) marked.child = null; });
const { hooks, permits } = useMapHooks();
provide(MAP, {
  hookOf: (name) => hooks.value[name], permitOf: (name) => permits.value[name],
  selected: () => selId.value, hadRoot: () => props.hadRoot, stopped: () => !!props.stopped, last: () => props.last,
  byId, root, regionOf, quietOf, boxOf: fieldBox, hueOf: teamHue, hotId, hotKeys, hotRg,
  zoom: () => vf.viewport.value.zoom, cardW: () => CW.value, reserveOf, child, kidsOf, foldedOf, fold, linksOf, unlink: unlinkBy,
  pick, pickTeam, details: (id) => emit("details", id), resume: () => emit("resume"), fresh: () => emit("fresh"), onHover, onRgHover,
  paths, ports, ghosts, flight, beamD, beamCol, beamEls,
});
</script>

<template>
  <section ref="host" :class="['fm', 'fm-fiber', { pre: !ready || !lit, narrow, wiring: !!wire }]" aria-label="2D map: agents by team" :style="{ '--cover': (cover ?? 0) + 'px', '--cw': CW + 'px' }" @pointerdown.capture="onDown" @pointermove.capture="onMove" @wheel.capture="onWheel" @click.capture="swallow" @dblclick="onDbl">
    <!-- the dotted canvas, under everything; applyDots() places its tiles -->
    <svg ref="dots" class="fdots" aria-hidden="true">
      <defs>
        <pattern id="fm-dots" patternUnits="userSpaceOnUse" width="20" height="20"><circle cx="10" cy="10" r=".75" /></pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#fm-dots)" />
    </svg>
    <VueFlow id="agentnet-map" class="fst" :min-zoom="KMIN" :max-zoom="KMAX" :zoom-on-scroll="false" :pan-on-scroll="false" :zoom-on-double-click="false" :prevent-scrolling="true" :nodes-draggable="false" :nodes-connectable="false" :elements-selectable="false" :disable-keyboard-a11y="true" :fit-view-on-init="false">
      <!-- both slots only place a component: what changes on the map renders inside it, not with the pane -->
      <template #zoom-pane><MapLines /></template>
      <template #node-m="{ id, data }"><MapNode :id="id" :kind="data.k" /></template>
    </VueFlow>
    <div class="fshield" aria-hidden="true" />
    <!-- the connection being pulled from a dock -->
    <svg v-if="wire" class="fwire" aria-hidden="true"><path :d="wirePath" /><circle :cx="wire.ex" :cy="wire.ey" r="4" /></svg>
    <!-- the peek stays mounted with its last content and only its `on` class flips, so it leaves on the same frame as the rest -->
    <div v-if="shown && peek" ref="pop" :class="['fpop', { on: hover?.on }]" :style="{ left: shown.x + 'px', top: shown.y + 'px', '--ox': shown.ox }" role="tooltip" :aria-hidden="hover?.on ? undefined : 'true'" @pointerenter="popIn" @pointerleave="popOut">
      <TrailPeek :row="peek.row" />
      <dl><template v-for="r in peek.rows" :key="r[0]"><dt>{{ r[0] }}</dt><dd><ModelLabel v-if="r[2]" :model="r[2]" />{{ r[1] }}</dd></template></dl>
    </div>
    <button type="button" class="fit" aria-label="Fit map to view" @click="refit">Fit</button>
    <button v-if="oldFails.length" type="button" class="ffail" :aria-expanded="failsOpen" aria-label="Failed starts" @click="failsOpen = !failsOpen"><Chip tone="warn" :text="oldFails.length + (oldFails.length === 1 ? ' failed start' : ' failed starts')" /></button>
    <div v-if="oldFails.length" :class="['ffl', { on: failsOpen }]" role="dialog" aria-label="Failed starts" :aria-hidden="failsOpen ? undefined : 'true'" :inert="!failsOpen">
      <div v-for="f in oldFails" :key="f.id" class="ffr"><span class="ffn">{{ f.name }}</span><span class="ffw" :title="startFailedWords(f.startFailed)">{{ startFailedWords(f.startFailed) }}</span><button type="button" class="ffx" :disabled="failsBusy === f.name" @click="removeFail(f.name)">Remove</button></div>
    </div>
  </section>
</template>

<style scoped>
/* A calm tree. Layers: plain canvas < team fields < thin lines, rings and the message beam < team name cards, cards and quiet folds. */
.fm{--cv:#161618;--cd:#1e1e21;--cdl:rgba(255,255,255,.1);--ts:60%;--tl:62%;--fiber:color-mix(in srgb,var(--ink) 26%,var(--cv));--dot:color-mix(in srgb,var(--ink) 23%,var(--cv));--hv-d:.22s;--hv-e:cubic-bezier(.2,.8,.2,1);position:relative;flex:1;min-width:0;min-height:0;overflow:hidden;touch-action:none;-webkit-user-select:none;user-select:none;border:1px solid var(--line);border-radius:16px;background:var(--cv)}
.fdots{position:absolute;left:0;top:0;width:calc(100% + 80px);height:calc(100% + 80px);pointer-events:none;will-change:transform;transition:opacity .3s ease}
.fdots circle{fill:var(--dot)}
.pre .fdots{opacity:0}
.fst{position:absolute;inset:0;width:100%;height:100%}
/* the stage is one compositor layer: a pan or zoom moves it without painting the cards again */
.fst :deep(.vue-flow__transformationpane){will-change:transform}
.fst :deep(.vue-flow__transformationpane){width:0;height:0} /* the camera moves this box: with a size it overflows the viewport */
.fst :deep(.vue-flow__node){cursor:default}
.fm[data-drag],.fm[data-drag] :deep(*){cursor:grabbing!important}
.fm.wiring,.fm.wiring :deep(*){cursor:crosshair!important}
.fm.wiring :deep(.dock){opacity:1}
.fst :deep(.vue-flow__node[data-drop] :is(.fcard,.frg-h)){outline:2px solid var(--sel);outline-offset:3px}
/* pulling a dock: the cards that can take it light their far dock, the others dim; the dock the line snaps to grows */
.fst :deep(.vue-flow__node){transition:opacity .15s ease}
.fm[data-wire] .fst :deep(.vue-flow__node[data-no]){opacity:.4}
.fm[data-wire="out"] .fst :deep(.vue-flow__node[data-ok] .dock.in),.fm[data-wire="in"] .fst :deep(.vue-flow__node[data-ok] .dock.out){opacity:1}
.fm[data-wire="out"] .fst :deep(.vue-flow__node[data-drop] .dock.in::after),.fm[data-wire="in"] .fst :deep(.vue-flow__node[data-drop] .dock.out::after){transform:scale(1.8)}
@media (prefers-reduced-motion:reduce){.fst :deep(.vue-flow__node){transition:none}.ffl{transition:none}}
.fwire{position:absolute;inset:0;z-index:6;width:100%;height:100%;pointer-events:none}
.fwire path{fill:none;stroke:var(--sel);stroke-width:2;stroke-dasharray:6 4}
.fwire circle{fill:var(--sel)}
.fshield{position:absolute;inset:0;z-index:2;display:none;cursor:grabbing}
.fm[data-shield] .fshield{display:block}
/* Vue Flow sets pointer-events:none inline on a node that is neither selectable nor draggable and has no node listeners; the
   cards carry their own hover and click, so they take the pointer back (a drag on a card still pans: the pane hears it). */
.fst :deep(.vue-flow__node){pointer-events:all!important}
.fst :deep(.vue-flow__node.fm-gone){pointer-events:none!important}
/* a node that is mounted to be measured: unseen until its draw starts */
.fst :deep(.vue-flow__node.fm-new>*){opacity:0}
/* a leaving card waits for its line to go, then fades and shrinks a little */
.fst :deep(.vue-flow__node.fm-gone>*){animation:fm-out .2s cubic-bezier(.22,1,.36,1) .18s forwards}
@keyframes fm-out{to{opacity:0;transform:scale(.96)}}
.pre .fst{opacity:0}
.fst :deep(.fcard){width:var(--cw)}
.fpop{position:absolute;z-index:5;width:360px;box-sizing:border-box;padding:12px 14px;border-radius:16px;background:var(--cd);box-shadow:0 0 0 .75px var(--cdl),0 12px 32px -8px rgba(0,0,0,.35);font-size:12.5px;opacity:0;transform:translateY(4px) scale(.98);transform-origin:var(--ox,left) top;transition:opacity var(--hv-d) var(--hv-e),transform var(--hv-d) var(--hv-e);pointer-events:none}
.fpop.on{opacity:1;transform:none;pointer-events:auto}
.fm[data-moving] .fpop{opacity:0;pointer-events:none;transition:none}
.fpop dl{display:grid;grid-template-columns:auto 1fr;gap:5px 12px;margin:10px 0 0;padding-top:10px;border-top:1px solid var(--line)}
.fpop dt{color:var(--muted)}.fpop dd{margin:0;overflow-wrap:anywhere}
.g{width:7px;height:7px;border-radius:2px;flex:none}
.fit{position:absolute;right:calc(12px + var(--cover,0px));top:12px;z-index:6;height:32px;padding:0 14px;border:0;border-radius:999px;background:var(--cd);box-shadow:0 0 0 .75px var(--cdl),var(--nd);color:var(--ink);font:600 12px/1 var(--body);cursor:pointer;transition:box-shadow var(--hv-d) var(--hv-e)}
.ffail{position:absolute;right:calc(12px + var(--cover,0px));bottom:12px;z-index:6;height:32px;min-width:44px;padding:0 10px;border:0;border-radius:16px;background:var(--cd);box-shadow:0 0 0 .75px var(--cdl),var(--nd);cursor:pointer}
.ffail:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.ffl{position:absolute;right:calc(12px + var(--cover,0px));bottom:52px;z-index:7;width:420px;max-width:calc(100% - 24px);max-height:50%;overflow:auto;padding:4px;border-radius:12px;background:var(--cd);box-shadow:0 0 0 .75px var(--cdl),var(--nd);opacity:0;transform:translateY(4px);pointer-events:none;transition:opacity .16s ease,transform .16s ease}
.ffl.on{opacity:1;transform:none;pointer-events:auto}
.ffr{display:flex;align-items:center;gap:10px;min-height:44px;padding:0 6px 0 10px;border-radius:8px;font:500 12px/1.3 var(--body);color:var(--ink)}
.ffn{flex:none;max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.ffw{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
.ffx{flex:none;height:32px;padding:0 12px;border:0;border-radius:8px;background:color-mix(in srgb,var(--ink) 10%,transparent);color:var(--ink);font:600 12px/1 var(--body);cursor:pointer}
.ffx:disabled{opacity:.5}
.fit:hover{box-shadow:0 0 0 .75px var(--muted),var(--nd)}
.fit:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
@media (prefers-reduced-motion:reduce){
  .fpop{transform:none}
  .fst :deep(.vue-flow__node.fm-gone>*){animation:fm-fade .2s ease forwards}
}
@keyframes fm-fade{to{opacity:0}}
</style>
<style>
/* Light steps for the 2D map; unscoped because a scoped rule cannot key off the root theme attribute. */
:root[data-theme="light"] .fm-fiber{--dot:color-mix(in srgb,var(--ink) 24%,var(--cv));--cv:#fafafa;--cd:#ffffff;--cdl:rgba(0,0,0,.08);--ts:70%;--tl:56%;--nd:0 1px 1px -1px rgba(0,0,0,.1),0 1px 3px rgba(0,0,0,.06);--fiber:color-mix(in srgb,var(--ink) 22%,var(--cv))}
.fm-fiber{--nd:0 1px 2px rgba(0,0,0,.35)}
:root[data-theme="light"] .fm-fiber .beam{--tip:color-mix(in srgb,var(--k) 80%,#000)}
</style>
