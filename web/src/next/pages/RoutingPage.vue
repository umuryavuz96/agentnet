<script setup lang="ts">
// Routing (agentnet-mac Sources/Screens/Admin/RoutingScreen.swift): Picks shows the mode, the score ladder and the last
// picks; Rules is the form of the routing file plus the compact window. ⌘S saves both (the server keeps a backup).
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import ModeTrack from "../pagekit/ModeTrack.vue";
import RuleField from "../pagekit/RuleField.vue";
import Sheet from "../pagekit/Sheet.vue";
import Card from "../ui/Card.vue";
import Table from "../ui/Table.vue";
import Seg from "../ui/Seg.vue";
import Pill from "../ui/Pill.vue";
import Switch from "../ui/Switch.vue";
import AnButton from "../ui/AnButton.vue";
import DetailRow from "../ui/DetailRow.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import Icon from "../../ui/Icon.vue";
import type { Column } from "../ui/table";
import type { MenuItem } from "../ui/menu";
import { api, toast } from "../../ui/api";
import { copy } from "../../ui/copy";
import { net, usage, useUsage } from "../../net";
import { nextRoute } from "../router";
import { openAgent } from "../pagekit/open";
import { agoText } from "../pagekit/format";
import { resetText } from "../pagekit/usage";
import { bandIndex, bandList, ceiling, changes, clampK, compactBody, compactDirty, compactDraft, dirty, groups, ladder, MODE_NOTE, modeRule, pickCounts, picks, roleRows, scoreRows, windowName, type Compact, type CompactDraft, type Draft, type Field, type Pick, type Routing } from "../pagekit/routing";

onBeforeUnmount(useUsage());
const VIEWS = [["picks", "Picks"], ["rules", "Rules"]] as const;
const view = ref<"picks" | "rules">(nextRoute.value.query.view === "rules" ? "rules" : "picks");
const data = ref<Routing | null>(null), draft = ref<Draft>({}), err = ref(""), busy = ref(false);
const compact = ref<Compact | null>(null), cw = ref<CompactDraft | null>(null);
async function load() { try { data.value = await api<Routing>("v1/panel/routing"); } catch (e) { err.value = (e as Error).message; } }
function fillCompact(c: Compact) { compact.value = c; cw.value = compactDraft(c); }
let timer: ReturnType<typeof setInterval> | undefined;

const changed = computed(() => (data.value ? dirty(data.value, draft.value) : []));
const cwChanged = computed(() => compactDirty(compact.value, cw.value));
const count = computed(() => changed.value.length + (cwChanged.value ? 1 : 0));
async function save() {
  if (!data.value || !count.value || busy.value) return;
  busy.value = true; err.value = "";
  const n = count.value;
  try {
    if (changed.value.length) { data.value = await api<Routing>("v1/panel/routing", { method: "PUT", body: { changes: changes(data.value, draft.value) } }); draft.value = {}; }
    if (cwChanged.value) fillCompact(await api<Compact>("v1/panel/compact", { method: "PUT", body: compactBody(cw.value!) }));
    toast(`Saved ${n} change${n === 1 ? "" : "s"}`);
  } catch (e) { err.value = (e as Error).message; }
  finally { busy.value = false; }
}
function revert() { draft.value = {}; err.value = ""; if (compact.value) fillCompact(compact.value); }
function key(e: KeyboardEvent) { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); void save(); } }
onMounted(() => {
  void load(); api<Compact>("v1/panel/compact").then(fillCompact, (e) => { err.value = (e as Error).message; });
  timer = setInterval(() => { if (!document.hidden) void load(); }, 30_000);
  addEventListener("keydown", key);
});
onBeforeUnmount(() => { clearInterval(timer); removeEventListener("keydown", key); });

// ---------- picks ----------
const list = computed(() => (data.value ? picks(data.value) : []));
const counts = computed(() => pickCounts(list.value));
const steps = computed(() => (data.value ? ladder(data.value, list.value) : []));
const cap = computed(() => (data.value ? ceiling(data.value) : null));
// the same week figure as the Usage page; the mode's own figure only until that arrives
const week = computed(() => usage.data?.windows.weekly.accountPct ?? data.value?.mode.usagePct ?? null);
const windows = computed(() => (data.value?.mode.windows ?? []).map((w) => `${windowName(w.key)} ${Math.round(w.pct)}%${w.resetsAt ? ", " + resetText(w.resetsAt > 1e12 ? w.resetsAt / 1000 : w.resetsAt) : ""}`).join(" · "));
const modes = computed(() => new Set(list.value.map((p) => p.d.mode)));
const selected = ref<string | null>(null), open = ref<string | null>(null);
const picked = computed(() => list.value.find((p) => p.id === open.value) ?? null);
const COLS: Column<Pick>[] = [
  { key: "role", title: "Role", min: 80, sort: (p) => p.d.agent },
  { key: "score", title: "Score", width: 44, min: 40, align: "right", sort: (p) => p.d.score },
  { key: "week", title: "Week", width: 44, min: 40, align: "right", sort: (p) => p.d.usage, droppable: true },
  { key: "band", title: "Band", width: 128, min: 90, sort: (p) => (p.changed && p.band ? `${p.band.model} ${p.band.effort}` : ""), droppable: true },
  { key: "ran", title: "Ran on", width: 108, min: 90, sort: (p) => `${p.d.model} ${p.d.effort}` },
  { key: "why", title: "Why", width: 158, min: 96, sort: (p) => p.tag },
  { key: "when", title: "When", width: 72, min: 60, align: "right", sort: (p) => Date.parse(p.d.ts), droppable: true },
];
const put = (s: string) => void copy(s).then((ok) => toast(ok ? "Copied" : "Could not copy"));
const menu = (p: Pick): MenuItem[] => [
  { label: "Why This Pick", icon: "info", run: () => { open.value = p.id; } },
  { label: "Copy Reason", icon: "copy", disabled: !p.d.reason, run: () => put(p.d.reason) },
  { label: `Show ${p.d.agent}`, icon: "panel-right", disabled: !p.d.agent, run: () => openAgent(p.d.agent) },
];
const bandOf = (p: Pick) => (data.value ? bandList(data.value)[bandIndex(bandList(data.value), p.d.score)] : null);

// ---------- rules ----------
const form = computed(() => (data.value ? groups(data.value.fields) : []));
const cur = (f: Field) => (f.path in draft.value ? draft.value[f.path] : f.value);
const set = (f: Field, v: unknown) => { err.value = ""; draft.value = { ...draft.value, [f.path]: v }; };
const stepCw = (v: string) => clampK(compact.value!, Number(v));
</script>

<template>
  <PageFrame title="Routing">
    <template #summary><template v-if="data"><b>{{ data.mode.mode }}</b><template v-if="week != null"> · <b class="an-num">{{ Math.round(week) }}%</b> used</template></template></template>
    <template #actions>
      <template v-if="view === 'rules' && count"><AnButton :disabled="busy" @click="revert">Revert</AnButton><AnButton kind="primary" :disabled="busy" aria-keyshortcuts="Meta+S" @click="save">Save {{ count }} Change{{ count === 1 ? "" : "s" }}</AnButton></template>
      <Seg v-model="view" :items="VIEWS" label="View" />
    </template>
    <Empty v-if="!data && err" icon="triangle-alert" title="Routing not available" :hint="err" />
    <Loading v-else-if="!data" :rows="8" />
    <template v-else>
      <p v-if="err || data.error" class="an-k-muted an-k-bad err" role="alert">{{ err || data.error }}</p>
      <div v-if="view === 'picks'" class="picks">
        <div class="left">
          <Card title="Mode now" icon="gauge">
            <template v-if="windows" #note>{{ windows }}</template>
            <ModeTrack :mode="week != null ? { ...data.mode, usagePct: week } : data.mode" />
            <p>{{ MODE_NOTE[data.mode.mode] }}<template v-if="data.mode.pace"> Raised one step because {{ data.mode.pace }}.</template></p>
            <p>Heavy work stops at {{ data.mode.stop ? `${data.mode.stop.five_hour}% of 5 h, ${data.mode.stop.seven_day}% of the week` : data.mode.thresholds.reserve + "%" }}{{ data.mode.stop?.source === "override" ? " (temporary line)" : "" }}; set the lines on <a href="#/next/usage">Usage</a>. Source {{ data.mode.source }}.<template v-if="data.mode.override"> The mode is set by hand.</template></p>
          </Card>
          <Card :title="`Score to model${cap ? ', and what eco allows' : ''}`" icon="sliders" class="ladder">
            <ul>
              <li v-for="s in steps" :key="s.range"><span class="an-k-mono">{{ s.range }}</span><b :class="{ struck: s.struck }">{{ s.model }} · {{ s.effort }}</b><small :class="{ none: !s.n }">{{ s.n ? `${s.n} of the last ${list.length}` : "none lately" }}</small></li>
            </ul>
            <template v-if="cap"><div><Pill tone="warn">{{ data.mode.mode }} ceiling: {{ cap.model }}, {{ cap.effort }}</Pill></div><p>Struck-through steps are above the ceiling, so they run lower unless the owner names a model.</p></template>
          </Card>
        </div>
        <div class="an-k-list an-glass">
          <header class="th"><b>Last {{ list.length }} picks{{ modes.size === 1 ? `, all in ${[...modes][0]}` : "" }}</b><span>{{ counts.mode }} changed by the mode, {{ counts.owner }} named by the owner, {{ counts.kept }} kept their band</span></header>
          <Table id="routing-picks" label="Last picks" :rows="list" :columns="COLS" :row-key="(p: Pick) => p.id" :selected="selected" :row-menu="menu" @update:selected="selected = $event" @open="(p: Pick) => (open = p.id)">
            <template #cell-role="{ row }"><b :title="row.d.reason">{{ row.d.agent || "unknown" }}</b></template>
            <template #cell-score="{ row }"><span class="an-num">{{ row.d.score ?? "–" }}</span></template>
            <template #cell-week="{ row }"><span class="an-k-muted an-num">{{ row.d.usage != null ? Math.round(row.d.usage) + "%" : "–" }}</span></template>
            <template #cell-band="{ row }"><span v-if="row.changed && row.band" class="band"><s>{{ row.band.model }} · {{ row.band.effort }}</s><Icon name="arrow-right" :size="11" /></span></template>
            <template #cell-ran="{ row }"><span class="ran">{{ row.d.model }} · {{ row.d.effort ?? "?" }}</span></template>
            <template #cell-why="{ row }"><Pill v-if="row.tag" :tone="row.owner ? 'info' : 'warn'">{{ row.tag }}</Pill><span v-else class="an-k-muted" :title="row.d.reason">kept its band</span></template>
            <template #cell-when="{ row }"><span class="an-k-muted">{{ agoText(Date.parse(row.d.ts), net.now) }}</span></template>
            <template #empty><Empty icon="sliders" title="Nothing logged yet" /></template>
          </Table>
        </div>
      </div>
      <div v-else class="rules">
        <div class="cols">
          <Card v-for="[g, fields] in form" :key="g" :title="g" class="group">
            <table v-if="g === 'Roles'" class="roles">
              <thead><tr><th>Role</th><th>Points</th><th>Writes code</th><th>Light role</th></tr></thead>
              <tbody>
                <tr v-for="r in roleRows(fields)" :key="r.role">
                  <th scope="row" :title="r.hint"><span :class="{ mark: r.fields.some((f) => changed.includes(f.path)) }">{{ r.role }}</span></th>
                  <td v-for="f in r.fields" :key="f.path">
                    <input v-if="f.type === 'int' || f.type === 'float'" class="an-k-field n an-num" type="number" :aria-label="`${r.role} points`" :min="f.min" :max="f.max" :value="cur(f)" @change="set(f, Number(($event.target as HTMLInputElement).value))" />
                    <Switch v-else :model-value="!!cur(f)" :label="`${r.role}: ${f.label}`" @update:model-value="set(f, $event)" />
                  </td>
                </tr>
              </tbody>
            </table>
            <div v-else class="fields"><RuleField v-for="f in fields" :key="f.path" :field="f" :value="cur(f)" :changed="changed.includes(f.path)" @set="set(f, $event)" /></div>
          </Card>
          <Card v-if="cw && compact" title="Auto-compact window" class="group">
            <p>Each new agent compacts its context at this size. Changes apply to new spawns only. {{ compact.min }} to {{ compact.max }}.</p>
            <label class="cw"><span>Default window</span><input class="an-k-field n an-num" type="number" step="50" :value="cw.def" @change="cw.def = stepCw(($event.target as HTMLInputElement).value)" /><small>k tokens</small></label>
            <p>Per-role overrides: the role is the agent name without its number (backend-1 is backend).</p>
            <div v-for="(r, i) in cw.roles" :key="i" class="cw">
              <input v-model="r.role" class="an-k-field" :aria-label="`Override ${i + 1} role`" placeholder="role" maxlength="31" />
              <input class="an-k-field n an-num" type="number" step="50" :aria-label="`Override ${i + 1} window`" :value="r.k" @change="r.k = stepCw(($event.target as HTMLInputElement).value)" /><small>k</small>
              <AnButton small icon="x" :aria-label="`Remove override ${i + 1}`" @click="cw.roles.splice(i, 1)" />
            </div>
            <div><AnButton small icon="plus" :disabled="cw.roles.length >= 20" @click="cw.roles.push({ role: '', k: cw.def })">Add Override</AnButton></div>
          </Card>
        </div>
      </div>
    </template>
    <Sheet :open="!!picked" :width="520" :height="520" label="Why this pick" @close="open = null">
      <template v-if="picked && data">
        <h2 class="an-k-title">Why {{ picked.d.agent }} got {{ picked.d.model }} · {{ picked.d.effort }}</h2>
        <div class="why">
          <template v-if="scoreRows(data, picked.d).length"><DetailRow v-for="r in scoreRows(data, picked.d)" :key="r.label" :label="r.label">{{ r.value }}</DetailRow><DetailRow label="Score">{{ picked.d.score ?? "n/a" }}</DetailRow></template>
          <p v-else class="an-k-muted">This pick has no score breakdown in its log line.</p>
          <ol>
            <li>Score {{ picked.d.score ?? "n/a" }} falls in the band for {{ bandOf(picked) ? `${bandOf(picked)!.model} · ${bandOf(picked)!.effort}` : "unknown" }}.</li>
            <li>{{ modeRule(picked.d) }}</li>
            <li>Ran as {{ picked.d.model }} · {{ picked.d.effort }}.</li>
          </ol>
          <p class="an-k-muted an-k-mono">{{ picked.d.reason }}</p>
        </div>
        <div class="foot"><AnButton icon="panel-right" @click="openAgent(picked.d.agent); open = null">Show {{ picked.d.agent }}</AnButton><AnButton @click="view = 'rules'; open = null">See the Rules</AnButton><span class="an-k-grow" /><AnButton kind="primary" @click="open = null">Done</AnButton></div>
      </template>
    </Sheet>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.err{flex:none}
.picks{display:grid;grid-template-columns:minmax(340px,9fr) minmax(0,20fr);grid-template-rows:minmax(0,1fr);gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
/* a short window: the left column scrolls inside itself, so the page never grows past the window */
.left{display:flex;flex-direction:column;gap:var(--an-space-gap);min-height:0;overflow:auto;scrollbar-width:none}
.left>*{flex:none}
.left>.ladder{flex:1 0 auto}
p{margin:0;font:var(--an-font-note);color:var(--an-muted)}
a{color:var(--an-sel)}
.ladder ul{display:flex;flex-direction:column;flex:1;margin:0;padding:0;list-style:none}
.ladder li{display:flex;align-items:center;gap:10px;flex:1;min-height:34px;max-height:64px;border-top:1px solid var(--an-ink-8);font:var(--an-font-small)}
.ladder li>span{width:68px;white-space:nowrap}
.ladder li>b{flex:1;white-space:nowrap}
.ladder b.struck{color:var(--an-muted);text-decoration:line-through}
.ladder small{font:var(--an-font-meta);white-space:nowrap}
.ladder small.none{color:var(--an-muted)}
.th{display:flex;align-items:baseline;gap:10px;flex:none;min-width:0;padding:12px 16px 4px;font:var(--an-font-card-title);color:var(--an-muted);white-space:nowrap}
.th span{min-width:0;overflow:hidden;text-overflow:ellipsis;font:var(--an-font-note)}
.band{display:flex;align-items:center;gap:4px;font:var(--an-font-chip);color:var(--an-muted)}
.ran{font:var(--an-font-chip)}
.rules{flex:1;min-width:0;min-height:0;overflow:auto;overscroll-behavior:contain}
.cols{columns:400px;column-gap:var(--an-space-gap)}
.group{margin-bottom:var(--an-space-gap);break-inside:avoid}
.fields{display:flex;flex-direction:column;padding-left:10px;margin-left:-10px}
.n{width:84px;flex:none;text-align:right}
.roles{width:100%;border-collapse:collapse;font:var(--an-font-small)}
.roles th,.roles td{height:44px;padding:0 4px;border-top:1px solid var(--an-ink-8);text-align:left}
.roles thead th{height:30px;border:0;font:var(--an-font-meta);color:var(--an-muted)}
.mark::after{content:"";display:inline-block;width:5px;height:5px;margin-left:6px;border-radius:50%;background:var(--an-pend);vertical-align:middle}
.cw{display:flex;align-items:center;gap:8px;font:var(--an-font-small)}
.cw>span{flex:1}
.cw small{font:var(--an-font-meta);color:var(--an-muted)}
.why{display:flex;flex-direction:column;gap:10px;flex:1;min-height:0;overflow:auto}
.why ol{margin:0;padding-left:20px;font:var(--an-font-small);line-height:1.7}
.foot{display:flex;gap:8px}
</style>
