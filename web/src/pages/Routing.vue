<script setup lang="ts">
// Routing page (design file "Routing"). Picks: three tiles (mode, ceiling, last picks), the score-to-model steps, where the
// last picks ran and the pick list with a "why" pane. Rules: every tunable of var/config/model-routing.json as a form
// (the same file scripts/pick-model.sh reads). Save checks every value on the server, backs the file up and writes it
// atomically. Each usage window has its own stop line (reserve), 50-99%.
import { ref, computed, onMounted, onUnmounted } from "vue";
import { route, toHash } from "../router";
import { lists, takeLists } from "../lists";
import { api, ago, toast } from "../ui/api";
import Icon from "../ui/Icon.vue";
import Seg from "../next/ui/Seg.vue";
import Switch from "../next/ui/Switch.vue";
import { MODE_NOTE, askedText, bandList, bypassText, ceilingTile, cutText, dotChart, hText, modeRule, modeSteps, paceRows, modelRanges, pickCounts, pickKind, pickWord, picks as pickList, scoreRows, stepChart, windowName, type Decision, type Pick, type Routing as Res } from "../next/pagekit/routing";
import { vMore } from "../next/pagekit/more";

interface Field { path: string; group: string; label: string; hint?: string; type: "int" | "float" | "bool" | "enum" | "string[]" | "bands"; value: any; min?: number; max?: number; options?: string[]; locked?: string }
interface Band { max_score: number | null; model: string; effort: string }

const data = ref<Res | null>(null), draft = ref<Record<string, any>>({}), err = ref(""), saving = ref(false), opened = ref(new Set<string>());
const GORDER = ["Scoring", "Risk floors", "Expectation points", "Expectation words", "Roles", "Score bands", "Usage modes"];
const groups = computed(() => { const m = new Map<string, Field[]>(); for (const f of data.value?.fields ?? []) (m.get(f.group) ?? m.set(f.group, []).get(f.group)!).push(f); const o = (g: string) => (GORDER.indexOf(g) + 99) % 99; return [...m.entries()].sort((a, b) => o(a[0]) - o(b[0])); });
const cur = (f: Field) => (f.path in draft.value ? draft.value[f.path] : f.value);
const dirty = computed(() => Object.keys(draft.value).filter((p) => JSON.stringify(draft.value[p]) !== JSON.stringify(data.value?.fields.find((f) => f.path === p)?.value)));
function set(f: Field, v: any) { err.value = ""; draft.value = { ...draft.value, [f.path]: v }; }
function bump(f: Field, d: number) { const step = f.type === "float" ? 0.05 : 1; const v = Math.round((Number(cur(f)) + d * step) * 100) / 100; set(f, Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, v))); }
function typed(f: Field, e: Event) { const n = Number((e.target as HTMLInputElement).value); if (Number.isFinite(n)) set(f, f.type === "int" ? Math.round(n) : n); }
const toggle = (g: string) => { const s = new Set(opened.value); s.has(g) ? s.delete(g) : s.add(g); opened.value = s; };
/** Groups start closed; a group with unsaved changes stays open. */
const isShut = (g: string, l: Field[]) => !opened.value.has(g) && !changes(l);
const word = ref<Record<string, string>>({});
function addWord(f: Field) { const w = (word.value[f.path] ?? "").trim().toLowerCase(); if (!w) return; const l = cur(f) as string[]; if (!l.includes(w)) set(f, [...l, w]); word.value = { ...word.value, [f.path]: "" }; }
const bands = (f: Field) => cur(f) as Band[];
function setBand(f: Field, i: number, k: keyof Band, v: any) { const l = bands(f).map((b, j) => (j === i ? { ...b, [k]: v } : b)); set(f, l); }
function addBand(f: Field) { const l = [...bands(f)]; const last = l.pop()!; const prev = l.length ? (l[l.length - 1].max_score ?? 0) : 0; set(f, [...l, { max_score: prev + 2, model: last.model, effort: last.effort }, last]); }
function dropBand(f: Field, i: number) { const l = bands(f); if (l.length > 1 && i < l.length - 1) set(f, l.filter((_, j) => j !== i)); }

// Auto-compact window (config/spawn.json): one default plus per-role overrides. Own save, own endpoint; applies to new spawns only.
interface Compact { default: string; roles: Record<string, string>; min: string; max: string }
const cw = ref<Compact | null>(null), cwDef = ref(300), cwRoles = ref<{ role: string; k: number }[]>([]), cwErr = ref(""), cwSaving = ref(false), cwShut = ref(true);
const kOf = (v: string) => Number.parseInt(v, 10);
const cwMin = computed(() => kOf(cw.value?.min ?? "100k")), cwMax = computed(() => kOf(cw.value?.max ?? "1000k"));
const cwDirty = computed(() => !!cw.value && (cwDef.value !== kOf(cw.value.default) || JSON.stringify(cwRoles.value.filter((r) => r.role)) !== JSON.stringify(Object.entries(cw.value.roles).map(([role, v]) => ({ role, k: kOf(v) })))));
function cwFill(c: Compact) { cw.value = c; cwDef.value = kOf(c.default); cwRoles.value = Object.entries(c.roles).map(([role, v]) => ({ role, k: kOf(v) })); }
const clampK = (n: number) => Math.min(cwMax.value, Math.max(cwMin.value, Math.round(Number.isFinite(n) ? n : 300)));
async function loadCw() { try { cwFill(await api<Compact>("v1/panel/compact")); } catch (e) { cwErr.value = (e as Error).message; } }
async function saveCw() {
  if (cwSaving.value) return; cwSaving.value = true; cwErr.value = "";
  try { cwFill(await api<Compact>("v1/panel/compact", { method: "PUT", body: { default: cwDef.value + "k", roles: Object.fromEntries(cwRoles.value.filter((r) => r.role.trim()).map((r) => [r.role.trim().toLowerCase(), r.k + "k"])) } })); toast("Compact window saved"); }
  catch (e) { cwErr.value = (e as Error).message; } finally { cwSaving.value = false; }
}
async function load() { try { data.value = await api<Res>("v1/panel/routing"); takeLists(data.value); } catch (e) { err.value = (e as Error).message; } }
/** One bar saves both: the routing file, then (own endpoint) the compact window. */
async function save() {
  if ((!dirty.value.length && !cwDirty.value) || saving.value) return; saving.value = true; err.value = "";
  try {
    if (dirty.value.length) { data.value = await api<Res>("v1/panel/routing", { method: "PUT", body: { changes: Object.fromEntries(dirty.value.map((p) => [p, draft.value[p]])) } }); takeLists(data.value); draft.value = {}; }
    if (cwDirty.value) await saveCw();
    if (cwErr.value) err.value = cwErr.value; else toast("Routing saved");
  } catch (e) { err.value = (e as Error).message; } finally { saving.value = false; }
}
const discard = () => { draft.value = {}; err.value = ""; cwErr.value = ""; if (cw.value) cwFill(cw.value); };
let poll: ReturnType<typeof setInterval>; onMounted(() => { load(); loadCw(); poll = setInterval(load, 60_000); }); onUnmounted(() => clearInterval(poll));
/** Windows line under the tiles: every reported window, a muted note when fewer than two. */
const winLine = computed(() => { const w = data.value?.mode.windows ?? []; return w.map((x) => `${windowName(x.key)} ${Math.round(x.pct)}%${x.resetsAt ? ", resets " + resets(x.resetsAt) : ""}`).join(" · ") + (w.length < 2 ? (w.length ? " · one window reported" : "No fresh usage reading") : ""); });
const resets = (t: number | null) => (t ? ago(t > 1e12 ? t / 1000 : t) : "");
const isRoles = (g: string) => g === "Roles";
const fullW = (g: string) => g === "Roles" || g === "Score bands" || g === "Usage modes";
const PLAIN: Record<string, string> = {
  "points.scope_step": "Per scope step", "points.novelty_step": "Per novelty step", "points.risk_step": "Per risk level",
  "expect.low": "Quick or cheap ask", "expect.normal": "No signal", "expect.high": "Quality or important ask",
  "expect_keywords.high": "Words that mean high", "expect_keywords.low": "Words that mean low", bands: "Bands",
  "floors.risk_sonnet_high": "Sonnet/high from risk level", "floors.risk_opus": "Opus from risk level",
  "usage.window": "Window that drives the mode", "usage.stale_hours": "Ignore readings older than (hours)", 
  "usage.modes.careful.below_h": "Starts when H is under", "usage.modes.careful.effort_drop": "Effort levels dropped", "usage.modes.careful.opus_min_score": "Opus from score", "usage.modes.careful.allow_fable": "Allow Fable",
  "usage.modes.eco.below_h": "Starts when H is under", "usage.modes.eco.builder_max_model": "Max model for writers", "usage.modes.eco.light_model": "Model for light roles", "usage.modes.eco.max_effort": "Max effort", "usage.modes.eco.max_active_teams": "Max active teams", "usage.modes.eco.max_agents_per_team": "Max agents per team",
  "usage.modes.reserve.five_hour": "5-hour window stops at (%)",
  "usage.modes.reserve.seven_day": "Weekly window stops at (%)",
};
const lab = (f: Field) => PLAIN[f.path] ?? f.label;
/** Usage modes split into sub-headed sections; other groups are one section. */
const sections = (g: string, l: Field[]) => {
  if (g !== "Usage modes") return [{ h: "", cls: "", fields: l }];
  const pick = (re: RegExp) => l.filter((f) => re.test(f.path));
  return [
    { h: "Window and pace", cls: "gen", fields: l.filter((f) => !f.path.startsWith("usage.modes.")) },
    { h: "Careful", cls: "", fields: pick(/^usage\.modes\.careful\./) },
    { h: "Eco", cls: "", fields: pick(/^usage\.modes\.eco\./) },
    { h: "Reserve", cls: "", fields: pick(/^usage\.modes\.reserve\./) },
  ];
};
const val = (p: string) => { const f = data.value?.fields.find((x) => x.path === p); return f ? cur(f) : undefined; };
const summary = (g: string, l: Field[]) => {
  switch (g) {
    case "Scoring": return `Scope ${val("points.scope_step")} · Novelty ${val("points.novelty_step")} · Risk ${val("points.risk_step")}`;
    case "Expectation points": return `Low ${val("expect.low")} · Normal ${val("expect.normal")} · High ${val("expect.high")}`;
    case "Expectation words": return `${val("expect_keywords.high")?.length ?? 0} high · ${val("expect_keywords.low")?.length ?? 0} low words`;
    case "Risk floors": return `Sonnet/high from risk ${val("floors.risk_sonnet_high")} · Opus from ${val("floors.risk_opus")}`;
    case "Roles": { const r = roleRows(l); return `${r.length} roles · ${r.filter((x) => x.fields.some((f) => f.path.endsWith(".writes") && cur(f))).length} write code`; }
    case "Score bands": { const b = bands(l[0]); const t = b[b.length - 1]; return `${b.length} bands, top ${t?.model}/${t?.effort}`; }
    case "Usage modes": return `Window ${String(val("usage.window")).replace("_", " ")} · careful H under ${val("usage.modes.careful.below_h")} · eco H under ${val("usage.modes.eco.below_h")} · stop 5 h ${val("usage.modes.reserve.five_hour")}%, week ${val("usage.modes.reserve.seven_day")}%`;
    default: return "";
  }
};
/** Roles group: one row per role (path roles.<role>.<points|writes|light>), columns in fixed order. */
const roleRows = (l: Field[]) => {
  const m = new Map<string, Field[]>();
  for (const f of l) { const r = f.path.split(".")[1] ?? f.path; (m.get(r) ?? m.set(r, []).get(r)!).push(f); }
  const ord = (f: Field) => ["points", "writes", "light", "min_model"].findIndex((k) => f.path.endsWith(k));
  return [...m.entries()].map(([role, fields]) => ({ role, hint: fields.find((f) => f.hint)?.hint, fields: fields.sort((a, b) => ord(a) - ord(b)) }));
};
/** Six open groups in three columns (board 10, Rules at 1920). */
const COLS = [[["Scoring"], ["Expectation points", "Expectation words"], ["Risk floors"]], [["Usage modes"]], [["Roles"], ["Score bands"]]];
const cols = computed(() => { const m = new Map(groups.value); return COLS.map((c) => c.map((s) => s.filter((g) => m.has(g)).map((g) => [g, m.get(g)!] as [string, Field[]])).filter((s) => s.length)); });
const secTitle = (sec: [string, Field[]][]) => (sec[0][0] === "Scoring" ? "Score points per step" : sec[0][0] === "Expectation points" ? "Expectation" : sec[0][0] === "Risk floors" ? "Risk floors and compact window" : sec[0][0]);
const show = (v: unknown): string => (Array.isArray(v) ? (v.length && typeof v[0] === "object" ? `${v.length} bands` : `${v.length} words`) : typeof v === "boolean" ? (v ? "on" : "off") : String(v));
const nChg = computed(() => dirty.value.length + (cwDirty.value ? 1 : 0));
const dirtyText = computed(() => [...dirty.value.map((p) => { const f = data.value?.fields.find((x) => x.path === p); return f ? `${lab(f).toLowerCase()} ${show(f.value)} to ${show(draft.value[p])}` : p; }), ...(cwDirty.value ? [`compact window ${cw.value?.default ?? ""} to ${cwDef.value}k`] : [])].join(", "));
const wide = (l: Field[]) => l.some((f) => f.type === "bands" || f.type === "string[]");
const changes = (l: Field[]) => l.filter((f) => dirty.value.includes(f.path)).length;
const when = (ts: string) => ago(Date.parse(ts) / 1000);

/** Picks (default) and Rules are two views of one page: #/routing and #/routing?view=rules. */
const view = computed(() => (route.value.query.view === "rules" ? "rules" : "picks"));
function setView(v: "picks" | "rules") { route.value = { page: "routing", query: v === "rules" ? { view: "rules" } : {} }; history.replaceState(null, "", toHash(route.value)); }
const upper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const picks = computed(() => (data.value ? pickList(data.value) : []));
const cnt = computed(() => pickCounts(picks.value));
const openPick = ref<string | null>(null);
const pickedPick = computed(() => picks.value.find((p) => p.id === openPick.value) ?? null);
const why = (p: Pick) => { openPick.value = openPick.value === p.id ? null : p.id; };
const sum = computed(() => (data.value && pickedPick.value ? scoreRows(data.value, pickedPick.value.d) : []));
const asked = computed(() => askedText(picks.value));
const bypass = computed(() => bypassText(picks.value));
/** The mode tile: the window that set the usage figure, and the track's four steps. */
const steps = computed(() => (data.value ? modeSteps(data.value.mode) : []));
const trackText = computed(() => steps.value.map((s) => `${s.k} ${Math.round(s.from)}%`).join(", "));
/** The window with the lowest H sets the mode: say its H and how much of it is used. */
const driving = computed(() => { const m = data.value?.mode, p = m?.paces.filter((x) => x.h != null).sort((a, b) => a.h! - b.h!)[0]; return m ? (p ? `${windowName(p.key).toLowerCase()} H ${hText(p.h)}, ${Math.round(p.pct)}% used` : m.paces.length ? "no reset time, no pace" : "No fresh usage reading") : ""; });
/** The track is the week: its own used %. */
const weekPct = computed(() => data.value?.mode.paces.find((p) => p.key === "seven_day")?.pct ?? data.value?.mode.usagePct ?? 0);
const paceLine = computed(() => (data.value ? paceRows(data.value.mode) : []));
const top = computed(() => (data.value ? ceilingTile(data.value) : null));
const lowered = computed(() => { const by = picks.value.filter((p) => !p.owner && p.changed); return `${cnt.value.mode} ${by.every((p) => p.d.mode === "eco") && by.length ? "lowered by eco" : "changed by the mode"}`; });
// ---- charts ----
const chart = computed(() => (data.value ? stepChart(data.value, picks.value.slice(0, 20)) : null));
const dots = computed(() => dotChart(picks.value));
const ranges = computed(() => (data.value ? modelRanges(bandList(data.value)) : {}));
const capModel = computed(() => (data.value?.mode.mode === "eco" ? top.value?.n ?? null : null));
const stepsAlt = computed(() => (chart.value ? `Score to model. ${chart.value.rows.slice().reverse().map((r) => `${r.range} ${r.model} ${r.effort}, ${r.n ? r.n + " of the last " + picks.value.length : "none lately"}${r.struck ? ", above the ceiling" : ""}`).join(". ")}.` : ""));
const kindName = (p: Pick) => (p.owner ? "You named it" : p.changed ? `${upper(p.d.mode)} lowered it` : "Kept its band");
const legend = computed(() => { const m = new Map<string, string>(); for (const d of dots.value.dots) { const k = pickKind(d.p), was = m.get(k), now = kindName(d.p); m.set(k, was && was !== now ? "The mode lowered it" : now); } return (["owner", "mode", "kept"] as const).filter((k) => m.has(k)).map((k) => ({ k, label: m.get(k)! })); });
const dotText = (p: Pick) => `${p.d.agent || "unknown"} · score ${p.d.score ?? "n/a"} · ${p.d.model} · ${p.d.effort} · ${pickWord(p)} · ${when(p.d.ts)}`;
const hover = ref<string | null>(null);
const tip = computed(() => { const d = dots.value.dots.find((x) => x.p.id === hover.value); if (!d) return null; const text = dotText(d.p), w = Math.min(621, text.length * 6 + 24); return { text, w, x: Math.min(621 - w, Math.max(0, d.x - w / 2)), y: d.y < 80 ? d.y + 14 : d.y - 38 }; });
const diamond = (x: number, y: number) => `${x},${y - 7} ${x + 7},${y} ${x},${y + 7} ${x - 7},${y}`;
</script>

<template>
  <div class="sx rp" :class="{ pk: !!pickedPick && view === 'picks' }">
    <div class="sx-top">
      <h1>Routing</h1>
      <div class="acts"><Seg :items="[['picks', 'Picks'], ['rules', dirty.length ? 'Rules •' : 'Rules']]" :model-value="view" label="View" @update:model-value="setView" /></div>
    </div>
    <p v-if="data?.error" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" />{{ data.error }}</p>
    <p v-if="!data && err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" />{{ err }}</p>
    <template v-if="view === 'picks'">
      <div class="sx-hero">
        <section class="sx-tile" style="--th:40" aria-label="Mode now">
          <span class="t"><Icon name="sliders" :size="14" />Mode now</span>
          <span class="n">{{ data ? upper(data.mode.mode) : "–" }}<small>{{ data ? driving : "Loading." }}</small></span>
          <div class="f">
            <div v-if="data" class="rt-mode" role="meter" aria-label="Usage and routing mode" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(weekPct)" :aria-valuetext="`${Math.round(weekPct)} percent used, mode ${data.mode.mode}; ${trackText}`" :style="{ gridTemplateColumns: steps.map((s) => s.w + 'fr').join(' ') }">
              <span v-for="s in steps" :key="s.k" :class="{ cur: s.k === data.mode.mode }" :title="`${upper(s.k)} from ${s.from}%`" />
              <b :style="{ left: Math.min(100, weekPct) + '%' }" />
            </div>
          </div>
        </section>
        <section class="sx-tile" style="--th:28" aria-label="Ceiling">
          <span class="t"><Icon name="arrow-up" :size="14" />Ceiling</span>
          <span class="n">{{ top?.n ?? "–" }}<small>{{ top?.small }}</small></span>
          <div class="f rp-wrap">{{ top?.foot }}</div>
        </section>
        <section class="sx-tile" style="--th:212" aria-label="Last picks">
          <span class="t"><Icon name="refresh-cw" :size="14" />Last {{ picks.length }} picks</span>
          <span class="n">{{ data ? cnt.owner : "–" }}<small>named by you</small></span>
          <div class="f rp-wrap"><span class="sx-st" :class="cnt.mode ? 'warn' : 'off'">{{ lowered }}</span><span>{{ cnt.kept }} kept their own band</span></div>
        </section>
      </div>
      <p v-if="data" class="sx-foot">
        <span>{{ winLine }}</span>
        <span class="rt-pace">Pace H<template v-if="!paceLine.length"> needs a usage reading</template><template v-for="r in paceLine" :key="r.key"> · <span class="mono" :title="`${r.name}: ${r.used}, ${r.left}`">{{ r.name }} {{ r.h }}</span> <span class="stc" :class="r.mode === 'normal' ? 'off' : 'warn'">{{ r.mode }}</span></template><template v-if="paceLine.length"> ({{ cutText(data.mode) }})</template></span>
        <span>{{ MODE_NOTE[data.mode.mode] }}</span>
        <span>Heavy work stops at <span class="mono">{{ data.mode.stop ? `${data.mode.stop.five_hour}% of 5 h, ${data.mode.stop.seven_day}% of the week` : data.mode.thresholds.reserve + "%" }}</span><template v-if="data.mode.stop?.source === 'override'"> (temporary line)</template>; set it on <a href="#/usage">Usage</a>. Source {{ data.mode.source }}.</span>
        <span>The week turns: {{ trackText }}</span>
        <span v-if="data.mode.override" class="stc warn">reserve override on</span>
      </p>
      <div class="sx-split rp-body">
        <div class="rp-main">
          <div v-if="chart" class="rp-charts">
            <section class="sx-sec" aria-label="How a score picks a model">
              <h2 class="sx-h" style="--th:150"><Icon name="chart-line" :size="14" />How a score picks a model<template v-if="chart.capped"><i class="grow" /><span class="rp-hint">Struck steps run lower in {{ data!.mode.mode }}, unless you name a model</span></template></h2>
              <div class="sx-card rt-ch">
                <svg viewBox="0 0 403 250" role="img" :aria-label="stepsAlt">
                  <template v-if="chart.shade"><rect class="shade" :x="chart.shade.x" y="16" :width="chart.shade.w" height="200" rx="6" /><text class="ax" :x="chart.shade.x + chart.shade.w / 2" y="28" text-anchor="middle">recent picks</text></template>
                  <g v-for="(r, i) in chart.rows" :key="i">
                    <title>{{ r.range }}: {{ r.model }} {{ r.effort }}, {{ r.n ? r.n + " of the last " + picks.length : "none lately" }}</title>
                    <line class="gl" x1="164" x2="389" :y1="r.y" :y2="r.y" />
                    <text class="axm" :class="{ off: r.struck }" x="0" :y="r.y + 4">{{ r.model }}</text>
                    <text class="ax" :class="{ struck: r.struck }" x="52" :y="r.y + 4">{{ r.effort }}</text>
                    <text class="ax dim" x="148" :y="r.y + 4" text-anchor="end">{{ r.n ? `${r.n} of ${picks.length}` : "none" }}</text>
                  </g>
                  <path class="ln" :d="chart.normal" />
                  <path v-if="chart.capped" class="ln cap" :d="chart.capped" />
                  <text v-if="chart.capped" class="ax strong" x="346" :y="chart.rows[chart.rows.length - 1]!.y + 4" text-anchor="end">Normal</text>
                  <text v-if="chart.capped && chart.cappedY != null" class="clt" x="389" :y="chart.cappedY + 20" text-anchor="end">In {{ data!.mode.mode }}: capped here</text>
                  <text v-for="(k, i) in chart.ticks" :key="'t' + i" class="ax" :x="i ? k.x : k.x + 10" y="242" :text-anchor="i ? 'middle' : 'end'">{{ k.label }}</text>
                </svg>
              </div>
            </section>
            <section class="sx-sec" aria-label="Where the last picks ran">
              <h2 class="sx-h" style="--th:212"><Icon name="activity" :size="14" />Where the last {{ dots.dots.length }} picks ran<i class="grow" /><span class="rt-lg"><span v-for="l in legend" :key="l.k"><i :class="l.k" />{{ l.label }}</span></span></h2>
              <div class="sx-card rt-ch">
                <svg viewBox="0 0 621 250" role="group" :aria-label="`The last ${dots.dots.length} picks, oldest to newest, by the model each ran on.${capModel ? ' The ceiling sits at ' + capModel + '.' : ''}`">
                  <g v-for="m in ['fable', 'opus', 'sonnet', 'haiku']" :key="m">
                    <line class="gl" x1="124" x2="605" :y1="dots.rowY(m)" :y2="dots.rowY(m)" />
                    <text class="axm" x="0" :y="dots.rowY(m) + 4">{{ m }}</text>
                    <text class="ax" x="54" :y="dots.rowY(m) + 4">{{ ranges[m] }}</text>
                  </g>
                  <template v-if="capModel && capModel !== 'fable'"><line class="cl" x1="124" x2="605" :y1="dots.rowY(capModel) - 25" :y2="dots.rowY(capModel) - 25" /><text class="clt" x="605" :y="dots.rowY(capModel) - 31" text-anchor="end">{{ upper(data!.mode.mode) }} ceiling</text></template>
                  <path class="ln" :d="dots.line" />
                  <text v-for="m in dots.marks" :key="m.p.id" class="ax" :x="m.x" y="242" :text-anchor="m.anchor">{{ when(m.p.d.ts) }}</text>
                  <g v-for="d in dots.dots" :key="d.p.id" class="dot" :class="[pickKind(d.p), { cur: openPick === d.p.id }]" tabindex="0" role="button" :aria-label="dotText(d.p)" @click="why(d.p)" @keydown.enter.prevent="why(d.p)" @keydown.space.prevent="why(d.p)" @pointerenter="hover = d.p.id" @pointerleave="hover = null" @focus="hover = d.p.id" @blur="hover = null">
                    <rect class="hit" :x="d.x - 12" :y="d.y - 16" width="24" height="32" />
                    <polygon v-if="pickKind(d.p) === 'mode'" class="m" :points="diamond(d.x, d.y)" />
                    <circle v-else class="m" :cx="d.x" :cy="d.y" r="5.5" />
                  </g>
                  <g v-if="tip" class="tip" aria-hidden="true"><rect :x="tip.x" :y="tip.y" :width="tip.w" height="24" rx="12" /><text :x="tip.x + tip.w / 2" :y="tip.y + 16" text-anchor="middle">{{ tip.text }}</text></g>
                </svg>
              </div>
            </section>
          </div>
          <section class="sx-sec rp-latest" aria-label="Latest picks">
            <h2 class="sx-h" style="--th:262"><Icon name="menu" :size="14" />Latest picks<b class="cnt2">{{ picks.length }}</b><i class="grow" /><span v-if="bypass" class="stc warn">{{ bypass }}</span><span v-if="asked" class="rp-hint">{{ asked }}</span></h2>
            <p v-if="data && !picks.length" class="sx-foot">Nothing logged yet.</p>
            <p v-else-if="!data" class="sx-foot">Loading.</p>
            <ul v-else v-more class="sx-card sx-fill">
              <li v-for="p in picks" :key="p.id">
                <button type="button" class="sx-r tab rt-r" :class="{ cur: openPick === p.id }" :aria-expanded="openPick === p.id" :aria-label="`${p.d.agent}: why it got ${p.d.model} ${p.d.effort}`" @click="why(p)">
                  <span class="rp-line">
                    <span class="k rt-who">{{ p.d.agent || "unknown" }}</span>
                    <span class="vch">score {{ p.d.score ?? "n/a" }}</span>
                    <template v-if="p.changed && p.band"><s class="rt-was">{{ p.band.model }} {{ p.band.effort }}</s><Icon name="arrow-right" :size="13" /></template>
                    <span class="k">{{ p.d.model }}</span><span class="rt-eff">{{ p.d.effort }}</span>
                  </span>
                  <span class="sx-v"><span v-if="p.d.override" class="stc warn" :title="`explicit model overrode routing: ${p.d.override}`">overrode {{ p.d.override.replace(" -> ", " → ") }}</span><span class="stc" :class="{ info: p.owner, warn: !p.owner && p.changed }">{{ pickWord(p) }}</span><span class="mono rt-mo">{{ p.d.mode }}<template v-if="p.d.usage != null"> · {{ Math.round(p.d.usage) }}%</template></span><span class="rt-ago">{{ when(p.d.ts) }}</span></span>
                </button>
              </li>
            </ul>
          </section>
        </div>
        <aside v-if="pickedPick" class="sx-det rp-pane" aria-label="Why this pick">
          <header><span class="lbl"><Icon name="sliders" :size="14" />Pick · {{ when(pickedPick.d.ts) }}</span><button type="button" class="sx-b ico" aria-label="Close" @click="openPick = null"><Icon name="x" :size="14" /></button></header>
          <h3>Why {{ pickedPick.d.agent }} got {{ pickedPick.d.model }} · {{ pickedPick.d.effort }}</h3>
          <ul v-if="sum.length" class="rp-sum">
            <li v-for="r in sum" :key="r.label"><span>{{ r.label }}</span><b class="mono">{{ r.value }}</b></li>
            <li class="tot"><span>Score</span><b class="mono">{{ pickedPick.d.score ?? "n/a" }}</b></li>
          </ul>
          <p v-else class="rp-ft">This pick has no score breakdown in its log line.</p>
          <ol class="rp-steps">
            <li><i>1</i><span>Score {{ pickedPick.d.score ?? "n/a" }} falls in the band for <code>{{ pickedPick.band ? pickedPick.band.model + " · " + pickedPick.band.effort : "unknown" }}</code>.</span></li>
            <li><i>2</i><span>{{ modeRule(pickedPick.d) }}</span></li>
            <li class="last"><i>3</i><span>Ran as <code>{{ pickedPick.d.model }} · {{ pickedPick.d.effort }}</code>.<template v-if="pickedPick.d.override"> Explicit model overrode routing: <code>{{ pickedPick.d.override }}</code>.</template></span></li>
          </ol>
          <div class="rp-acts"><a class="sx-b" :href="'#/agents?agent=' + encodeURIComponent(pickedPick.d.agent)"><Icon name="arrow-right" :size="13" />Open {{ pickedPick.d.agent }}</a><button type="button" class="sx-b" @click="setView('rules')"><Icon name="sliders" :size="13" />See the rules</button></div>
        </aside>
      </div>
    </template>
    <section v-else class="ar rp-rules" :class="{ bar: nChg || err }" aria-label="Model routing rules">
      <div class="rr">
        <div v-for="(col, ci) in cols" :key="ci" class="rr-col">
          <section v-for="sec in col" :key="sec[0][0]" class="rr-g" :aria-label="secTitle(sec)">
            <h2>{{ secTitle(sec) }}<span v-if="sec.some(([, l]) => changes(l))" class="ar-cc num"><i class="ar-dot" />{{ sec.reduce((n, [, l]) => n + changes(l), 0) }} changed</span></h2>
            <div v-for="[g, list] in sec" :key="g" class="rr-s">
              <h3 v-if="sec.length > 1">{{ g.replace("Expectation ", "") }}</h3>
              <div class="ar-gi">
            <table v-if="isRoles(g)" class="ar-rt"><thead><tr><th>Role</th><th>Points</th><th>Writes code</th><th>Light role</th><th>At least model</th></tr></thead>
              <tbody><tr v-for="r in roleRows(list)" :key="r.role" :class="{ changed: r.fields.some((f) => dirty.includes(f.path)) }">
                <th scope="row" :title="r.hint">{{ r.role }}</th>
                <td v-for="f in r.fields" :key="f.path">
                  <div v-if="f.type === 'int' || f.type === 'float'" class="ar-step">
                    <button type="button" :aria-label="`${r.role} points less`" :disabled="f.min !== undefined && cur(f) <= f.min" @click="bump(f, -1)">−</button>
                    <input :key="cur(f)" class="roll" type="number" inputmode="decimal" :aria-label="`${r.role} points`" :min="f.min" :max="f.max" :value="cur(f)" @change="typed(f, $event)" />
                    <button type="button" :aria-label="`${r.role} points more`" :disabled="f.max !== undefined && cur(f) >= f.max" @click="bump(f, 1)">+</button>
                  </div>
                  <select v-else-if="f.type === 'enum'" class="ar-sel" :aria-label="`${r.role}: at least model`" :value="cur(f)" @change="set(f, ($event.target as HTMLSelectElement).value)"><option v-for="o in f.options" :key="o" :value="o">{{ o || "by score" }}</option></select>
                  <Switch v-else :model-value="!!cur(f)" :label="`${r.role}: ${f.label.split(':').pop()?.trim()}`" @update:model-value="set(f, $event)" />
                </td>
              </tr></tbody></table>
            <div v-for="sec in (isRoles(g) ? [] : sections(g, list))" :key="sec.h" class="ar-sec" :class="sec.cls"><h3 v-if="sec.h">{{ sec.h }}</h3>
            <div v-for="f in sec.fields" :key="f.path" class="ar-row" :class="{ changed: dirty.includes(f.path), wide: f.type === 'bands' || f.type === 'string[]' }">
              <div class="ar-l"><label :for="'f-' + f.path" class="ar-lt">{{ lab(f) }}</label><p v-if="f.hint" class="ar-h">{{ f.hint }}</p><p v-if="f.locked" class="ar-lock"><Icon name="lock" :size="11" /> {{ f.locked }}</p></div>
              <div class="ar-c">
                <div v-if="f.type === 'int' || f.type === 'float'" class="ar-step">
                  <button type="button" aria-label="Less" :disabled="f.min !== undefined && cur(f) <= f.min" @click="bump(f, -1)">−</button>
                  <input :key="cur(f)" class="roll" :id="'f-' + f.path" type="number" inputmode="decimal" :min="f.min" :max="f.max" :step="f.type === 'float' ? 0.05 : 1" :value="cur(f)" @change="typed(f, $event)" />
                  <button type="button" aria-label="More" :disabled="f.max !== undefined && cur(f) >= f.max" @click="bump(f, 1)">+</button>
                </div>
                <Switch v-else-if="f.type === 'bool'" :id="'f-' + f.path" :model-value="!!cur(f)" :label="lab(f)" @update:model-value="set(f, $event)" />
                <div v-else-if="f.type === 'enum'" class="ar-seg" role="radiogroup" :aria-label="lab(f)"><button v-for="o in f.options" :key="o" type="button" role="radio" :aria-checked="cur(f) === o" @click="set(f, o)">{{ o.replace("_", " ") }}</button></div>
                <div v-else-if="f.type === 'string[]'" class="ar-chips">
                  <span v-for="w in cur(f)" :key="w" class="ar-chip">{{ w }}<button type="button" :aria-label="`Remove ${w}`" @click="set(f, cur(f).filter((x: string) => x !== w))">×</button></span>
                  <input :id="'f-' + f.path" v-model="word[f.path]" placeholder="add a word" maxlength="40" @keydown.enter.prevent="addWord(f)" @blur="addWord(f)" />
                </div>
                <div v-else-if="f.type === 'bands'" class="ar-bands">
                  <div v-for="(b, i) in bands(f)" :key="i" class="ar-band">
                    <span class="ar-bl">{{ b.max_score === null ? "above" : "score ≤" }}</span>
                    <input v-if="b.max_score !== null" type="number" :aria-label="`Band ${i + 1} score limit`" :value="b.max_score" @change="setBand(f, i, 'max_score', Number(($event.target as HTMLInputElement).value))" />
                    <span v-else class="ar-inf num">{{ bands(f)[i - 1]?.max_score ?? 0 }}</span>
                    <div class="ar-seg sm" role="radiogroup" :aria-label="`Band ${i + 1} model`"><button v-for="m in lists.models" :key="m" type="button" role="radio" :aria-checked="b.model === m" @click="setBand(f, i, 'model', m)">{{ m }}</button></div>
                    <div class="ar-seg sm" role="radiogroup" :aria-label="`Band ${i + 1} effort`"><button v-for="e in lists.efforts" :key="e" type="button" role="radio" :aria-checked="b.effort === e" @click="setBand(f, i, 'effort', e)">{{ e }}</button></div>
                    <button type="button" class="ar-x" :disabled="i === bands(f).length - 1 || bands(f).length < 2" :aria-label="`Remove band ${i + 1}`" @click="dropBand(f, i)">×</button>
                  </div>
                  <button type="button" class="ar-add" :disabled="bands(f).length >= 8" @click="addBand(f)">+ Add band</button>
                </div>
              </div>
            </div>
            </div>
          </div>
            </div>
            <div v-if="ci === 0 && sec[0][0] === 'Risk floors' && cw" class="rr-s">
              <h3>Auto-compact window</h3>
              <div class="ar-gi">
            <p class="ar-h cw-note">Each new agent compacts its context at this size, so the context card divides by it. Changes apply to new spawns only; agents already running keep the window they started with. <span class="num">{{ cw.min }} to {{ cw.max }}</span>.</p>
            <div class="ar-row">
              <div class="ar-l"><label for="cw-def" class="ar-lt">Default window</label><p class="ar-h">Used by every role without an override. The AGENT_COMPACT_WINDOW variable still wins at spawn.</p></div>
              <div class="ar-c"><div class="ar-step">
                <button type="button" aria-label="Less" :disabled="cwDef <= cwMin" @click="cwDef = clampK(cwDef - 50)">−</button>
                <input id="cw-def" type="number" inputmode="numeric" :min="cwMin" :max="cwMax" step="50" :value="cwDef" @change="cwDef = clampK(Number(($event.target as HTMLInputElement).value))" />
                <button type="button" aria-label="More" :disabled="cwDef >= cwMax" @click="cwDef = clampK(cwDef + 50)">+</button>
              </div><span class="cw-u">k tokens</span></div>
            </div>
            <div class="ar-row wide">
              <div class="ar-l"><span class="ar-lt">Per-role overrides</span><p class="ar-h">Role is the agent name without its number: backend-1 is backend.</p></div>
              <div class="ar-c ar-bands">
                <div v-for="(r, i) in cwRoles" :key="i" class="ar-band">
                  <input class="cw-role" v-model="r.role" :aria-label="`Override ${i + 1} role`" placeholder="role" maxlength="31" />
                  <div class="ar-step">
                    <button type="button" aria-label="Less" :disabled="r.k <= cwMin" @click="r.k = clampK(r.k - 50)">−</button>
                    <input type="number" inputmode="numeric" :min="cwMin" :max="cwMax" step="50" :aria-label="`Override ${i + 1} window`" :value="r.k" @change="r.k = clampK(Number(($event.target as HTMLInputElement).value))" />
                    <button type="button" aria-label="More" :disabled="r.k >= cwMax" @click="r.k = clampK(r.k + 50)">+</button>
                  </div><span class="cw-u">k</span>
                  <button type="button" class="ar-x" :aria-label="`Remove override ${i + 1}`" @click="cwRoles = cwRoles.filter((_, j) => j !== i)">×</button>
                </div>
                <button type="button" class="ar-add" :disabled="cwRoles.length >= 20" @click="cwRoles = [...cwRoles, { role: '', k: cwDef }]">+ Add override</button>
              </div>
            </div>
            <p v-if="cwErr" class="ar-sm bad" role="alert">{{ cwErr }}</p>
          </div>
            </div>
          </section>
        </div>
      </div>

      <Transition name="ar-bar">
        <div v-if="nChg || err" class="ar-save" role="region" aria-label="Unsaved changes">
          <span class="ar-sm" :class="{ bad: err }">{{ err || `${nChg} change${nChg > 1 ? "s" : ""}: ${dirtyText}` }}</span>
          <button type="button" class="sx-b" :disabled="saving" @click="discard">Discard</button>
          <button type="button" class="sx-b pri" :disabled="saving || !nChg" @click="save">{{ saving ? "Saving…" : "Save" }}</button>
        </div>
      </Transition>
    </section>
  </div>
</template>

<style scoped>
.ar{display:flex;flex-direction:column;gap:12px;padding-bottom:24px}
.bad{color:var(--an-pend)}
.ar-cc{color:var(--an-sx-soft);font:600 11.5px var(--an-mono)}
.ar-gi{overflow:hidden;min-height:0}
.ar-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 0;border-top:1px solid var(--an-sx-edge-2)}
.ar-gi > .ar-row:first-child{border-top:0}
.ar-row.wide{flex-direction:column;align-items:stretch;gap:8px}
.ar-row.changed .ar-lt::after{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--an-pend);margin-left:8px;vertical-align:middle}
.ar-l{min-width:0;flex:1}.ar-lt{font:500 13px var(--an-sans);text-transform:capitalize}
.ar-h{margin:2px 0 0;color:var(--an-sx-soft);font:400 12px/1.4 var(--an-sans)}
.ar-lock{margin:3px 0 0;color:var(--an-lock);font:400 11.5px var(--an-sans);display:flex;align-items:center;gap:5px}
.ar-c{flex:none;max-width:100%}.ar-row.wide .ar-c{flex:1}
.ar-step{display:inline-flex;align-items:center;border:1px solid var(--an-sx-edge-2);border-radius:10px;overflow:hidden}
.ar-step button{width:36px;height:36px;border:0;background:var(--an-sx-fill);color:var(--an-ink);font:600 16px var(--an-sans);cursor:pointer}
.ar-step button:disabled{opacity:.3;cursor:default}
.ar-step input,.ar-band input{width:58px;height:36px;border:0;background:none;color:var(--an-ink);text-align:center;font:600 14px var(--an-sans);-moz-appearance:textfield;appearance:textfield}
.ar-step input::-webkit-outer-spin-button,.ar-step input::-webkit-inner-spin-button,.ar-band input::-webkit-outer-spin-button,.ar-band input::-webkit-inner-spin-button{-webkit-appearance:none}
.rr-g :is(.ar-step,.ar-chip,.ar-add,.ar-seg){border-radius:var(--an-r-in)}
.ar-seg{--an-inset2:2px;display:inline-flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:10px;background:var(--an-sx-fill)}
.ar-seg button{min-height:32px;padding:0 11px;border:0;border-radius:var(--an-r-in2,8px);background:none;color:var(--an-sx-soft);font:600 12.5px var(--an-sans);cursor:pointer;transition:background .15s,color .15s}
.ar-seg button[aria-checked="true"]{background:color-mix(in srgb,var(--an-ink) 16%,transparent);color:var(--an-ink)}
.ar-seg.sm button{min-height:28px;padding:0 8px;font-size:11.5px}
.ar-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.ar-chip{display:inline-flex;align-items:center;gap:4px;padding:3px 4px 3px 10px;border-radius:999px;background:var(--an-sx-fill);font:500 12px var(--an-sans)}
.ar-chip button{width:20px;height:20px;border:0;border-radius:50%;background:none;color:var(--an-sx-soft);cursor:pointer;font-size:14px}
.ar-chips input{height:30px;min-width:110px;padding:0 10px;border-radius:999px;border:1px dashed var(--an-sx-edge-2);background:none;color:var(--an-ink);font:400 12px var(--an-sans)}
.ar-bands{display:flex;flex-direction:column;gap:8px}
.ar-band{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px;border-radius:10px;background:var(--an-sx-fill)}
.ar-bl{width:52px;color:var(--an-sx-soft);font:400 12px var(--an-sans)}.ar-band input{width:48px;border:1px solid var(--an-sx-edge-2);border-radius:8px;height:30px}.ar-inf{width:48px;text-align:center;color:var(--an-sx-soft)}
.ar-x,.ar-add{border:1px solid var(--an-sx-edge-2);background:none;color:var(--an-sx-soft);border-radius:8px;min-height:30px;padding:0 10px;cursor:pointer;font:500 12px var(--an-sans)}
.ar-x:disabled,.ar-add:disabled{opacity:.3;cursor:default}.ar-add{align-self:flex-start}
.cw-note{margin:0 0 6px}.cw-u{margin-left:8px;color:var(--an-sx-soft);font:500 12px var(--an-mono)}.cw-role{width:140px!important;text-align:left!important;border:1px solid var(--an-sx-edge-2);border-radius:8px;padding:0 8px}
.ar-rt{width:100%;border-collapse:collapse;font-size:13px}
.ar-rt th,.ar-rt td{padding:6px 8px;border-top:1px solid var(--an-sx-edge-2);text-align:center}
.ar-rt thead th{border-top:0;color:var(--an-sx-soft);font:600 11px var(--an-sans)}
.ar-rt tbody th{text-align:left;font:500 13px var(--an-sans);text-transform:capitalize;white-space:nowrap}
.ar-sel{font:500 12px var(--an-sans);padding:3px 6px;border-radius:6px;border:1px solid var(--an-sx-edge-2);background:transparent;color:inherit}
.ar-rt tr.changed th::after{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--an-pend);margin-left:8px;vertical-align:middle}
.ar-rt .ar-step{margin:0 auto}
.ar-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--an-pend);margin-right:6px}
.ar-sec h3{margin:12px 0 2px;color:var(--an-sx-soft);font:600 11.5px var(--an-sans);letter-spacing:.06em;text-transform:uppercase}
.ar-sec:first-child h3{margin-top:0}
@media(min-width:1280px){.ar-gi:has(.ar-sec ~ .ar-sec){display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 28px}.ar-sec.gen{grid-column:1/-1}}
@media(min-width:1280px){.ar-sec.gen{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 28px}.ar-sec.gen h3{grid-column:1/-1}}
.ar-save{position:sticky;bottom:12px;margin-top:auto;display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:12px;background:var(--an-sx-card);border:1px solid var(--an-ink);box-shadow:0 -10px 30px color-mix(in srgb,var(--an-shade) 25%,transparent);z-index:20}
.ar-sm{flex:1;font:500 13px var(--an-sans)}
.ar-bar-enter-active,.ar-bar-leave-active{transition:transform .2s cubic-bezier(.2,.8,.2,1),opacity .2s}
.ar-bar-enter-from,.ar-bar-leave-to{transform:translateY(16px);opacity:0}
@media (max-width:700px){.ar-row:not(.wide){flex-wrap:wrap}}
@media (max-width:420px){.ar-row:not(.wide){flex-direction:column;align-items:stretch;gap:8px}.ar-row:not(.wide) .ar-c{flex:none}}
@media (prefers-reduced-motion:reduce){.ar-bar-enter-active,.ar-bar-leave-active{transition:none;animation:none}}

.rp{flex:1;min-height:0}
p,ul,ol{margin:0;padding:0}ul,ol{list-style:none}
button:focus-visible,a:focus-visible,.dot:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.sx-tile{margin:0}
.sx-tile .f.rp-wrap{flex-wrap:wrap;white-space:normal}
.sx-foot a{color:var(--an-ink)}
.rt-mode{position:relative;display:grid;flex:1;gap:3px}
.rt-mode span{height:6px;border-radius:999px;background:var(--an-sx-fill-hover)}
.rt-mode span.cur{background:var(--an-pend)}
.rt-mode b{position:absolute;top:-4px;width:2px;height:14px;margin-left:-1px;border-radius:2px;background:var(--an-ink)}
.rp-body{grid-template-columns:minmax(0,1fr);align-items:stretch}
.pk .rp-body{grid-template-columns:minmax(0,1fr) 420px}
.pk .rp-charts .rp-hint{display:none}
.rp-main{display:flex;flex-direction:column;gap:16px;min-width:0;min-height:0;overflow-y:auto}
.rp-charts{display:grid;grid-template-columns:minmax(0,403fr) minmax(0,621fr);gap:16px;flex:none}
.sx-h{flex-wrap:wrap}.rp-hint{font:var(--an-font-sx-tag)}
.rt-ch{padding:14px 16px 10px;justify-content:center}
.rt-ch svg{display:block;width:100%;height:auto;max-height:34vh;overflow:visible}
.rt-ch text{font:var(--an-font-sx-tag);fill:var(--an-sx-soft)}
.rt-ch text.axm{font:var(--an-font-sx-h);fill:var(--an-ink)}
.rt-ch text.axm.off{fill:var(--an-sx-dim);text-decoration:line-through}
.rt-ch text.struck{text-decoration:line-through;fill:var(--an-sx-dim)}
.rt-ch text.dim{fill:var(--an-sx-dim)}
.rt-ch text.strong{font-weight:600;fill:var(--an-ink)}
.rt-ch text.clt{font-weight:600;fill:var(--an-pend)}
.shade{fill:var(--an-sx-row-hover)}
.gl{stroke:var(--an-sx-rule);stroke-width:1}
.ln{fill:none;stroke:var(--an-ink-20);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.ln.cap{stroke:color-mix(in srgb,var(--an-pend) 70%,var(--an-bg));stroke-width:3}
.cl{stroke:var(--an-pend);stroke-width:1.5;stroke-dasharray:5 5}
.dot{cursor:pointer;outline-offset:0}
.hit{fill:transparent}
.dot .m{fill:var(--an-sx-dim);stroke:var(--an-sx-card);stroke-width:2;transform-box:fill-box;transform-origin:center;transition:transform var(--an-dur-hover)}
.dot.owner .m{fill:var(--an-sel)}.dot.mode .m{fill:color-mix(in srgb,var(--an-pend) 70%,var(--an-bg))}
.dot:hover .m,.dot:focus-visible .m,.dot.cur .m{transform:scale(1.5)}
.tip{pointer-events:none}.tip rect{fill:var(--an-sx-pop);stroke:var(--an-sx-edge-2)}.rt-ch .tip text{fill:var(--an-ink)}
.rt-lg{display:flex;flex-wrap:wrap;gap:16px;font:var(--an-font-sx-sub);color:var(--an-sx-soft2)}
.rt-lg i{display:inline-block;width:10px;height:10px;margin-right:6px;vertical-align:-1px;border-radius:50%;background:var(--an-sx-dim)}
.rt-lg i.owner{background:var(--an-sel)}.rt-lg i.mode{border-radius:0;transform:rotate(45deg) scale(.85);background:color-mix(in srgb,var(--an-pend) 70%,var(--an-bg))}
.rp-latest{flex:1;min-height:220px}
.rp-latest>.sx-card{flex:0 1 auto}
.rp-latest li+li{border-top:1px solid var(--an-sx-rule)}
.rt-r{width:100%;min-height:40px;border-radius:0;font:var(--an-font-sx-k)}
.rt-r.sx-r:only-child{border-radius:0}
.rp-line{flex:1;min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px}
.rt-who{width:150px;white-space:normal;overflow-wrap:anywhere}
.vch{display:inline-flex;align-items:center;height:21px;padding:0 7px;border-radius:6px;font:var(--an-font-chip);font-weight:650;color:var(--an-bg);background:color-mix(in srgb,var(--an-ink) 80%,var(--an-bg))}
.rt-was{font:var(--an-font-sx-v);color:var(--an-sx-dim)}
.rp-line>.icon{color:var(--an-sx-dim)}
.rt-eff{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.rt-r .sx-v{gap:14px}
.rt-mo{min-width:76px;text-align:right}.rt-ago{min-width:76px;text-align:right}
.rp-pane header{display:flex;align-items:center;justify-content:space-between}
.rp-pane .lbl{display:flex;align-items:center;gap:6px}
.rp-ft{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.rp-sum{overflow:hidden;border-radius:12px;background:var(--an-sx-fill)}
.rp-sum li{display:flex;justify-content:space-between;gap:10px;padding:9px 12px;border-top:1px solid var(--an-sx-rule);font:var(--an-font-sx-v);color:var(--an-sx-soft)}.rp-sum li:first-child{border-top:0}
.rp-sum li.tot{background:var(--an-sx-fill);color:var(--an-ink);font-weight:600}.rp-sum b{color:var(--an-ink)}
.rp-steps{display:grid;gap:10px}
.rp-steps li{display:flex;gap:10px;font:var(--an-font-sx-v)}
.rp-steps i{flex:none;display:grid;place-items:center;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1px var(--an-sx-dim);font:var(--an-font-sx-tag);font-style:normal}
.rp-steps li.last i{background:var(--an-ink);color:var(--an-bg);box-shadow:none}
.rp-steps code{padding:1px 6px;border-radius:5px;font:var(--an-font-sx-mono);background:var(--an-sx-fill)}
.rp-acts{display:flex;flex-wrap:wrap;gap:8px}
.ar.rp-rules{flex:1;min-height:0;overflow:hidden;padding-bottom:12px}
@media (max-width:1100px){.rp-charts{grid-template-columns:minmax(0,1fr)}.pk .rp-body{grid-template-columns:minmax(0,1fr) 360px}}
@media (max-width:760px){
  .rp-body,.pk .rp-body{grid-template-columns:minmax(0,1fr)}
  .rp-main{overflow:visible}.rp-charts{display:none}.rp-latest{flex:none}
  .rt-who{width:100%}.rt-r{flex-direction:column;align-items:stretch;gap:6px;padding:10px 12px}.rt-r .sx-v{justify-content:flex-start;margin:0;gap:10px}.rt-mo,.rt-ago{min-width:0}
  .rp-pane{position:fixed;left:8px;right:8px;bottom:calc(68px + env(safe-area-inset-bottom));max-height:58vh;z-index:25;box-shadow:0 -8px 28px color-mix(in srgb,var(--an-shade) 40%,transparent)}
  .sx .rp-pane .sx-b.ico{width:44px}
}
@media (prefers-reduced-motion:reduce){.dot .m{transition:none}}

.rr{flex:1;min-height:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.rr-col{min-height:0;overflow-y:auto;display:grid;gap:12px;align-content:start}
.rr-g{--an-r:16px;--an-inset:14px;padding:14px 16px;border-radius:var(--an-r);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge);min-width:0}
.rr-g h2{margin:0 0 6px;display:flex;align-items:center;justify-content:space-between;gap:8px;font:650 14px var(--an-sans)}
.rr-s h3{margin:10px 0 0;color:var(--an-sx-soft);font:600 11.5px var(--an-sans);text-transform:capitalize}
.rr .ar-gi{overflow:visible}
.rr .ar-row{padding:7px 0}
.rr .ar-h{display:none}
.rr .ar-row.wide .ar-h{display:block}
.ar-step input.roll{animation:rr-roll .2s cubic-bezier(.2,.8,.2,1)}
@keyframes rr-roll{from{transform:translateY(6px);opacity:0}to{transform:none;opacity:1}}
.ar-save .ar-sm{overflow-wrap:anywhere}
.rr .ar-chips,.rr .ar-row.wide .ar-c{min-width:0;max-width:100%}.rr .ar-chips input{min-width:0;width:110px;max-width:100%}.rr-g,.rr-s{min-width:0;overflow-x:clip}
.rr .ar-gi,.rr .ar-sec.gen{display:block}
.rr .ar-lt{text-transform:none}
.rr .ar-sec h3{text-transform:none;letter-spacing:0;margin:10px 0 0}
.rr .ar-row{padding:3px 0;gap:10px}.rr .ar-step button,.rr .ar-step input{height:30px}.rr-g{padding:12px 14px}.rr-col{gap:10px}
.rr .ar-step input{width:48px}.rr .ar-rt th,.rr .ar-rt td{padding:3px 6px}
.rr .ar-lock{display:none}
.rr .ar-rt .ar-step button,.rr .ar-rt .ar-step input{height:28px}.rr .ar-rt .ar-step button{width:28px}.rr .ar-rt .ar-step input{width:38px}
.rr .ar-rt .sw{transform:scale(.85)}.rr .ar-rt th,.rr .ar-rt td{padding:1px 6px}
.rr .ar-band{gap:6px;padding:6px}@media (min-width:1101px){.rr .ar-band{flex-wrap:nowrap}.rr .ar-seg.sm{flex-wrap:nowrap}}.rr .ar-bl{width:auto;font-size:11px}.rr .ar-band input{width:40px;height:28px}.rr .ar-inf{width:40px}
.rr .ar-seg.sm button{min-height:26px;padding:0 5px;font-size:11px}.rr .ar-bands .ar-x{padding:0 7px}
.rr .cw-note{display:none}.rr .ar-bands{gap:5px}
.rr .ar-h{display:none!important}
.rr .ar-gi:has(.ar-sec ~ .ar-sec) .ar-sec:not(.gen) .ar-row{flex-direction:column;align-items:flex-start;gap:4px;padding:5px 0}
.rr .ar-gi:has(.ar-sec ~ .ar-sec) .ar-sec:not(.gen) .ar-seg{flex-wrap:wrap}
.rr .ar-gi:has(.ar-sec ~ .ar-sec) .ar-sec:not(.gen) .ar-seg button{min-height:26px;padding:0 8px}
@media (min-width:1101px){.ar.rp-rules{position:relative;padding-bottom:0}.ar.rp-rules .ar-save{position:absolute;left:0;right:0;bottom:0;margin:0}.ar.rp-rules.bar .rr-col{padding-bottom:78px}}
@media (max-width:1100px){.rr{grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;overflow-y:auto}.rr-col{overflow:visible}}
@media (prefers-reduced-motion:reduce){.ar-step input.roll{animation:none}.ar-bar-enter-active,.ar-bar-leave-active{transition:opacity .2s}.ar-bar-enter-from,.ar-bar-leave-to{transform:none}}
.rr-g h2{font:var(--an-font-sx-h);color:var(--an-ink)}
.rr .ar-step,.rr .ar-seg{border:0;border-radius:var(--an-r-in,18px);background:var(--an-sx-fill-2)}
.rr .ar-seg button{border-radius:var(--an-r-in2,999px)}
.rr .ar-x,.rr .ar-add{border:0;border-radius:var(--an-r-in,999px);background:var(--an-sx-fill-2)}
.ar-save{border:0;border-radius:999px;background:var(--an-sx-pop);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),0 -10px 30px color-mix(in srgb,var(--an-shade) 25%,transparent)}
.ar-save .sx-b{height:32px}
@media (max-width:760px){.rr{flex:none;overflow:visible}.ar.rp-rules{overflow:visible;flex:none}.ar-save .sx-b{height:44px}.ar-save{border-radius:16px;flex-wrap:wrap;bottom:0}}
</style>
