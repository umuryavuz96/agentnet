<script setup lang="ts">
// The Home tree (owner: "a tree view like in orca", "our agents are an org chart ... like folder tree"): the director on
// top, its reports under it, a lead opens like a folder; or the same agents grouped by goal; Closed folds at the end
// (homeTree.ts). It regroups only when the grouping key changes, so a status patch moves no row. Rows fold and remember it.
// Motion: a fold, a regroup and the Compact/Detailed switch slide the rows from where they were (transform only), new
// rows fade in, and on the switch the row under the pointer stays where it is. Keys: a WAI-ARIA tree (arrows, Home, End, Enter).
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import Icon from "../ui/Icon.vue";
import HomeRow from "./HomeRow.vue";
import { net, pendingChecks, placing, type AgentRow } from "../net";
import { directorName } from "../director";
import { oldFailedStarts } from "../startFailed";
import { agentsUnder, buildHomeTree, DIRECTOR_KEY, flatten, groupingOf, needsOwner, treeKey, type FlatRow, type GroupNode, type HomeTree, type TreeNode } from "../homeTree";

const props = defineProps<{ detailed: boolean; grouping: string; selected: string | null; hadRoot: boolean; stopped: boolean; last: { dir: string | null; at: number } | null }>();
const emit = defineEmits<{ select: [id: string]; details: [id: string]; open: [name: string]; close: [name: string]; resume: []; fresh: [] }>();

// ---- the tree: rebuilt on a grouping change only ----
// a new agent waits while the team list loads (net.ts placing), so it lands in its place, not first at the top
const shown = () => Object.fromEntries(Object.entries(net.agents).filter(([, a]) => !placing.has(a.name)));
// AGENT-1273 r3: a failed start turns old with time (startFailed.ts): the ids of the old ones are in the key, so the tree regroups when one does
const key = computed(() => treeKey(net.agents) + "|" + [...placing].join(",") + "|" + props.grouping + "|" + oldFailedStarts(Object.values(net.agents), net.now).map((r) => r.id).sort().join(","));
const build = () => buildHomeTree(shown(), directorName(), groupingOf(props.grouping), net.now);
const tree = shallowRef<HomeTree>(build());
// ---- folds: the owner's own choices, per browser (storage can be blocked: then they last for the visit) ----
const FOLD = "anv-tree-fold";
const fold = ref<Record<string, boolean>>((() => { try { return JSON.parse(localStorage.getItem(FOLD) ?? "{}") as Record<string, boolean>; } catch { return {}; } })());
watch(fold, (f) => { try { localStorage.setItem(FOLD, JSON.stringify(f)); } catch { /* not remembered */ } }, { deep: true });
const rows = computed(() => flatten(tree.value, fold.value));
const byKey = computed(() => new Map(rows.value.map((r) => [r.key, r])));

const dirId = computed(() => (tree.value[0]?.kind === "dir" ? tree.value[0].id : null));
const dirRow = computed<AgentRow | null>(() => (dirId.value ? net.agents[dirId.value] ?? null : null));
const idOf = (r: FlatRow) => (r.node.kind === "agent" ? r.node.id : "");
const rowOf = (n: TreeNode | null): AgentRow | null => (n?.kind === "agent" ? net.agents[n.id] ?? null : null);
/** The goal of the group a row sits in (a lead's people sit in their lead's goal). */
function groupGoal(r: FlatRow): number | null {
  for (let p = r.parent ? byKey.value.get(r.parent) : undefined; p; p = p.parent ? byKey.value.get(p.parent) : undefined) if (p.node.kind === "group") return p.node.num ?? null;
  return null;
}
/** How many agents under a folded group need the owner: it shows on the group, so nothing that needs you hides. */
const needCount = (n: TreeNode) => agentsUnder(n).filter((id) => { const a = net.agents[id]; return !!a && needsOwner(a, pendingChecks.value); }).length;
const countOf = (n: TreeNode) => agentsUnder(n).length;
/** a folded row's people who need the owner, so a fold never hides a need */
const underNeed = (r: FlatRow) => (r.open || !r.hasKids ? 0 : r.node.kids.reduce((s, k) => s + needCount(k), 0));
const rowSel = (r: FlatRow) => (r.node.kind === "dir" ? props.selected === directorName() || (!!dirId.value && props.selected === dirId.value) : r.node.kind === "agent" && props.selected === r.node.id);
const ICON: Record<GroupNode["kind"], "target" | "circle-dot" | "circle-stop"> = // a group's own icon wins (Project: folder)
  { group: "target", rest: "circle-dot", closed: "circle-stop" };
const isGroup = (n: TreeNode): n is GroupNode => n.kind !== "agent" && n.kind !== "dir";
/** Compact shortens a row's goal and step to one line: the row names the whole text (HomeRow's hidden copy) as its description */
const descOf = (r: FlatRow) => (props.detailed || isGroup(r.node) ? undefined : "hd-" + r.key.replace(/[^\w-]/g, "_"));

// ---- motion: rows slide from where they were ----
const scroller = ref<HTMLElement | null>(null);
/** The box that scrolls: the base page's .sx-fill around the tree. */
const pane = () => scroller.value?.closest<HTMLElement>(".sx-fill") ?? scroller.value;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let pointer: { x: number; y: number } | null = null;
const rowEl = (k: string) => scroller.value?.querySelector<HTMLElement>(`[data-key="${CSS.escape(k)}"]`) ?? null;
function measure(): Map<string, number> {
  const m = new Map<string, number>();
  scroller.value?.querySelectorAll<HTMLElement>("[data-key]").forEach((el) => m.set(el.dataset.key!, el.getBoundingClientRect().top));
  return m;
}
/** The row to hold still: the one under the pointer, else the focused one, else the selected one, else the first in view. */
function anchorKey(): string | null {
  const sc = scroller.value; if (!sc) return null;
  const under = pointer && (document.elementFromPoint(pointer.x, pointer.y) as HTMLElement | null)?.closest<HTMLElement>("[data-key]");
  if (under && sc.contains(under)) return under.dataset.key!;
  const f = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-key]");
  if (f && sc.contains(f)) return f.dataset.key!;
  const s = sc.querySelector<HTMLElement>("[data-key][aria-selected='true']");
  if (s) return s.dataset.key!;
  const top = (pane() ?? sc).getBoundingClientRect().top;
  return [...sc.querySelectorAll<HTMLElement>("[data-key]")].find((el) => el.getBoundingClientRect().bottom > top)?.dataset.key ?? null;
}
/** Call before a change reaches the screen: after the render the rows move from their old place to the new one. */
async function slide(hold: boolean) {
  const sc = scroller.value; if (!sc) return;
  const before = measure(), ak = hold ? anchorKey() : null, akTop = ak != null ? before.get(ak) : undefined;
  await nextTick();
  if (ak && akTop != null) { const el = rowEl(ak), box = pane(); if (el && box) box.scrollTop += el.getBoundingClientRect().top - akTop; }
  if (reduced.matches) return;
  const view = (pane() ?? sc).getBoundingClientRect();
  sc.querySelectorAll<HTMLElement>("[data-key]").forEach((el) => {
    const r = el.getBoundingClientRect(), t0 = before.get(el.dataset.key!);
    if (r.bottom < view.top - 400 || r.top > view.bottom + 400) return; // far out of view: nothing to see
    if (t0 == null) { el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" }); return; }
    const d = t0 - r.top;
    if (Math.abs(d) >= 0.5) el.animate([{ transform: `translateY(${d}px)` }, { transform: "translateY(0)" }], { duration: 180, easing: "cubic-bezier(.2,.8,.2,1)" });
  });
}
watch(key, () => { void slide(false); tree.value = build(); });
watch(() => props.detailed, () => void slide(true), { flush: "pre" });

function toggle(k: string) {
  const r = byKey.value.get(k); if (!r?.hasKids) return;
  void slide(false);
  fold.value = { ...fold.value, [k]: !r.open };
}

// ---- keys: one row holds the tab stop; arrows move it, Right and Left open and fold, Enter opens the chat ----
const focusKey = ref<string>(DIRECTOR_KEY);
// a row that left (folded away, closed) hands the tab stop to the first row
watch(rows, (rs) => { if (!rs.some((r) => r.key === focusKey.value)) focusKey.value = rs[0]?.key ?? DIRECTOR_KEY; });
function focusRow(k: string) { focusKey.value = k; void nextTick(() => rowEl(k)?.focus({ preventScroll: false })); }
function activate(r: FlatRow) {
  if (r.node.kind === "dir") return emit("select", directorName());
  if (r.node.kind === "agent") return emit("select", r.node.id);
  toggle(r.key);
}
function onKey(e: KeyboardEvent, r: FlatRow) {
  if (e.target !== e.currentTarget) return; // a button inside the row keeps its own keys
  const rs = rows.value, i = rs.findIndex((x) => x.key === r.key);
  const go = (j: number) => { const t = rs[Math.max(0, Math.min(rs.length - 1, j))]; if (t) focusRow(t.key); };
  switch (e.key) {
    case "ArrowDown": go(i + 1); break;
    case "ArrowUp": go(i - 1); break;
    case "Home": go(0); break;
    case "End": go(rs.length - 1); break;
    case "ArrowRight": if (r.hasKids && !r.open) toggle(r.key); else if (r.hasKids) go(i + 1); else return; break;
    case "ArrowLeft": if (r.hasKids && r.open) toggle(r.key); else if (r.parent) focusRow(r.parent); else return; break;
    case "Enter": case " ": activate(r); break;
    default: return;
  }
  e.preventDefault();
}
const onMove = (e: PointerEvent) => { pointer = { x: e.clientX, y: e.clientY }; };
</script>

<template>
  <div ref="scroller" class="ht" role="tree" aria-label="Agents" :aria-multiselectable="false" @pointermove="onMove" @pointerleave="pointer = null">
    <div v-for="r in rows" :key="r.key" :data-key="r.key" :class="['ti', 'k-' + r.node.kind, { sel: rowSel(r), det: detailed }]" :style="{ '--d': r.depth }"
      role="treeitem" :aria-level="r.depth + 1" :aria-setsize="r.size" :aria-posinset="r.pos" :aria-expanded="r.hasKids ? r.open : undefined" :aria-selected="rowSel(r)" :aria-describedby="descOf(r)"
      :tabindex="r.key === focusKey ? 0 : -1" @click="focusKey = r.key; activate(r)" @keydown="onKey($event, r)" @focus="focusKey = r.key">
      <span class="tg" aria-hidden="true" />
      <span class="tc">
        <button v-if="r.hasKids && !isGroup(r.node)" type="button" tabindex="-1" class="tv" :aria-label="r.open ? 'Fold its people' : 'Show its people'" @click.stop="toggle(r.key)"><Icon name="chevron-right" :size="13" :class="['tvi', { open: r.open }]" /></button>
        <Icon v-else-if="r.hasKids" name="chevron-right" :size="13" :class="['tvi', { open: r.open }]" aria-hidden="true" />
      </span>
      <HomeRow v-if="r.node.kind === 'dir'" class="tb" :row="dirRow" :name="directorName()" dir :detailed="detailed" :desc-id="descOf(r)" :sel="rowSel(r)" :had-root="hadRoot" :stopped="stopped" :last="last" :under="underNeed(r)"
        @details="emit('details', directorName())" @open="emit('open', directorName())" @close="emit('close', directorName())" @resume="emit('resume')" @fresh="emit('fresh')" />
      <HomeRow v-else-if="r.node.kind === 'agent' && rowOf(r.node)" class="tb" :row="rowOf(r.node)" :name="rowOf(r.node)!.name" :detailed="detailed" :desc-id="descOf(r)" :sel="rowSel(r)" :lead="r.hasKids" :group-goal="groupGoal(r)" :under="underNeed(r)"
        @details="emit('details', idOf(r))" @open="emit('open', rowOf(r.node)!.name)" @close="emit('close', rowOf(r.node)!.name)" />
      <span v-else-if="isGroup(r.node)" class="tb gh" :title="r.node.num != null ? `G${r.node.num} ${r.node.title}` : r.node.title">
        <Icon :name="r.node.icon ?? ICON[r.node.kind]" :size="14" class="gi" />
        <span v-if="r.node.num != null" class="gn num">G{{ r.node.num }}</span>
        <b class="gt">{{ r.node.title }}</b>
        <span class="gc num">{{ countOf(r.node) }}</span>
        <span v-if="!r.open && needCount(r.node)" class="gw">{{ needCount(r.node) }} need{{ needCount(r.node) === 1 ? "s" : "" }} you</span>
      </span>
    </div>
    <slot />
  </div>
</template>

<style scoped>
/* the base page's .sx-fill scrolls the tree; scroll anchoring is ours (the row under the pointer stays put) */
.ht{min-width:0;padding:2px 2px 16px;outline:none}
:global(.sx-fill:has(> .sx-page > .ht)){overflow-anchor:none}
.ti{--step:20px;position:relative;display:flex;align-items:flex-start;min-width:0;border-radius:8px;cursor:pointer;outline:none;transition:background-color .15s var(--ease)}
.ti:hover{background:color-mix(in srgb,var(--ink) 4%,transparent)}
.ti:focus-visible{box-shadow:inset 0 0 0 2px var(--sel)}
/* the chosen row sits on one soft card (Orca): the panel colour and a hairline, no glow */
.ti.sel{background:var(--panel);box-shadow:inset 0 0 0 1px var(--line)}
.ti.sel:focus-visible{box-shadow:inset 0 0 0 2px var(--sel)}
/* indent guides: one hairline per level, drawn in the row, so they join from row to row */
.tg{flex:none;align-self:stretch;width:calc(var(--d) * var(--step));background:repeating-linear-gradient(to right,transparent 0 9px,color-mix(in srgb,var(--ink) 12%,transparent) 9px 10px,transparent 10px var(--step))}
.tc{flex:none;display:grid;place-items:center;width:18px;height:34px;margin-right:2px;color:var(--muted)}
.k-group .tc,.k-rest .tc,.k-closed .tc{height:32px}
.tv{display:grid;place-items:center;width:18px;height:22px;padding:0;border:0;border-radius:4px;background:transparent;color:inherit;cursor:pointer}
.tv:hover{background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink)}
.tvi{transition:transform .18s var(--ease)}
.tvi.open{transform:rotate(90deg)}
.tb{flex:1;min-width:0;padding-right:6px}
/* a group row: 32 px, quieter than an agent */
.gh{display:flex;align-items:center;gap:8px;height:32px;color:var(--muted);font-size:12.5px}
.gi{flex:none}
.gn{flex:none;font-size:11.5px}
.gt{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink);font-weight:600}
.k-rest .gt,.k-closed .gt{font-weight:550;color:color-mix(in srgb,var(--ink) 85%,var(--muted))}
.gc{flex:none;font-size:11.5px}
.gw{flex:none;display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:5px;background:var(--warn-bg);color:var(--warn);font-weight:600;font-size:11px}
/* a top group starts a little apart from the rows above it */
.ti[aria-level="1"]:is(.k-group,.k-rest,.k-closed){margin-top:6px}
:deep(.hr-more){animation:ht-in .16s ease-out}
@keyframes ht-in{from{opacity:0}}
@media (prefers-reduced-motion:reduce){.tvi,.ti{transition:none}:deep(.hr-more){animation:none}}
</style>
