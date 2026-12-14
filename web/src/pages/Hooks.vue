<script setup lang="ts">
// Hooks page (design file "Hooks"): one row per hook, not per settings entry (a hook set on 10 events is one row). Three
// tiles on top (what a prompt waits for, failing, switched on), then the hooks by the moment they run at, in the shared
// 960 px column (.sx-page, AGENT-1187). The picked hook opens in a window (Sheet, as an agent does on the Agents page), its
// address is #/hooks?hook=<id of its first entry>. Switching backs up settings.json on the server; Undo switches the same entries back for 10 s.
import { ref, computed, nextTick, onMounted, watch } from "vue";
import { route, toHash } from "../router";
import { takeLists } from "../lists";
import { api, ago, toast } from "../ui/api";
import Icon from "../ui/Icon.vue";
import type { IconName } from "../ui/icons";
import Switch from "../next/ui/Switch.vue";
import Sheet from "../next/pagekit/Sheet.vue";
import "../next/agentsetup/setup.css";
import { failingList, failingText, groupHooks, hookSections, msText as ms, promptWait, tilde, timeText, type HookGroup, type HooksData as Res, type HookInfo, type MomentId } from "../next/pagekit/hooks";
import HookAddSheet from "./HookAddSheet.vue";
import { vMore } from "../next/pagekit/more";

const hooks = ref<HookInfo[]>([]), backups = ref<string[]>([]), err = ref(""), loaded = ref(false), busy = ref<string | null>(null);
const groups = computed(() => groupHooks(hooks.value));
const sections = computed(() => hookSections(groups.value));
const LOOK: Record<MomentId, { icon: IconName; hue: number }> = { prompt: { icon: "message", hue: 212 }, every: { icon: "asterisk", hue: 262 }, tool: { icon: "terminal", hue: 150 }, session: { icon: "play", hue: 307 }, other: { icon: "webhook", hue: 28 } };
const failing = computed(() => failingList(groups.value));
const failingCount = computed(() => groups.value.filter((g) => g.failures > 0).length);
const loggedCount = computed(() => groups.value.filter((g) => g.logged).length);
const offCount = computed(() => groups.value.filter((g) => !g.enabled).length);
const eventCount = computed(() => new Set(hooks.value.map((h) => h.event)).size);
/** Prompt hooks run side by side, so a prompt waits for the slowest p95 among them. */
const wait = computed(() => promptWait(groups.value));
const waitBars = computed(() => groups.value.filter((g) => g.events.includes("UserPromptSubmit") && g.p95Ms != null).sort((a, b) => b.p95Ms! - a.p95Ms!).slice(0, 3));
const waitText = computed(() => {
  const w = wait.value, g = w.slow;
  return g ? `The ${w.count} prompt hooks run side by side, so a prompt waits for the slowest: ${g.name}, ${ms(g.p95Ms)} at p95${g.avgMs != null ? ` (${ms(g.avgMs)} on average)` : ""}. ${w.logged} of the ${w.count} have a log.` : "";
});
const setText = computed(() => `${hooks.value.length} entries across agentnet settings, your settings and plugins${hooks.value.length > groups.value.length ? ": a hook set on several events is one hook" : ""}. ${loggedCount.value} of ${groups.value.length} write a log this page can read.`);
/** The picked hook lives in the address (?hook=<id of an entry>), so a link, a reload and Back all open or close the same window. */
const openId = computed(() => (route.value.page === "hooks" ? route.value.query.hook ?? "" : ""));
const picked = computed(() => (openId.value ? groups.value.find((g) => g.entries.some((h) => h.id === openId.value)) ?? null : null));
const open = computed(() => picked.value?.key ?? null);
let pushed = false;
function setHook(id: string | null, push: boolean) {
  const { hook: _h, ...rest } = route.value.query;
  const to = { page: "hooks" as const, query: id ? { ...rest, hook: id } : rest };
  if (push) { pushed = true; location.hash = toHash(to); } else { route.value = to; history.replaceState(null, "", toHash(to)); }
}
/** Close the window: Back when this page pushed it (so the history stays as it was), else replace the address. Focus goes back to the row. */
function closeHook() {
  const key = open.value; if (!key) return;
  if (pushed) { pushed = false; history.back(); } else setHook(null, false);
  void nextTick(() => document.getElementById("hk-" + key.replace(/\W/g, "_"))?.querySelector<HTMLElement>(".hk-pick")?.focus());
}
const take = (r: Res) => { takeLists(r); hooks.value = r.hooks; backups.value = r.backups; err.value = r.error ?? ""; loaded.value = true; };
async function load() { try { take(await api<Res>("v1/panel/hooks")); } catch (e) { err.value = (e as Error).message; loaded.value = true; } }

/** Switch every entry of a hook one after the other (the server backs settings up each time), then offer Undo for 10 s. */
const sw = ref<{ name: string; ids: string[]; to: boolean } | null>(null);
let swTimer = 0;
async function setGroup(ids: string[], to: boolean) { for (const id of ids) take(await api<Res>(`v1/panel/hooks/${id}/enabled`, { body: { enabled: to } })); }
async function toggle(g: HookGroup) {
  if (busy.value) return; busy.value = g.key;
  const to = !g.enabled, ids = g.entries.map((h) => h.id);
  try { await setGroup(ids, to); sw.value = { name: g.name, ids, to }; clearTimeout(swTimer); swTimer = window.setTimeout(() => { sw.value = null; }, 10_000); }
  catch (e) { toast((e as Error).message); await load(); } finally { busy.value = null; }
}
async function undoSwitch() {
  const s = sw.value; if (!s || busy.value) return; sw.value = null; busy.value = "undo";
  try { await setGroup(s.ids, !s.to); } catch (e) { toast((e as Error).message); await load(); } finally { busy.value = null; }
}
const menu = ref(false);
async function rollback() {
  if (busy.value) return; busy.value = "rollback"; menu.value = false; sw.value = null;
  try { const r = await api<Res & { restored: string }>("v1/panel/hooks/rollback", { body: {} }); take(r); toast(`Restored ${r.restored}`); }
  catch (e) { toast((e as Error).message); } finally { busy.value = null; }
}

/** Bar fill and the avg mark as a share of the hook's own limit; amber past 60%. */
const lim = (g: HookGroup) => (g.timeout ? g.timeout * 1000 : null);
const frac = (v: number | null, g: HookGroup) => (v == null ? 0 : Math.min(1, v / (lim(g) ?? Math.max(v, 1))));
const hot = (g: HookGroup) => !!lim(g) && (g.p95Ms ?? 0) / lim(g)! > 0.6;
/** Where a hook is set: agentnet's own settings, the owner's Claude Code settings, or an enabled plugin. */
const srcChip = (g: HookGroup) => (g.source === "plugin" ? `${g.plugin} plugin` : g.source === "user" ? "Yours" : "agentnet");
const lastRun = (g: HookGroup) => (g.lastAt ? ago(g.lastAt / 1000) : "never seen");
/** The row's own word: failed runs first, else the average time, else the clean count. */
const word = (g: HookGroup) => (!g.logged ? "No log yet" : g.avgMs != null ? `avg ${ms(g.avgMs)}` : g.runs ? `0 of ${g.runs} failed` : "none logged");
const meta = (g: HookGroup) => [g.p95Ms != null ? `p95 ${timeText(g)}` : timeText(g), ...(!g.failures && g.avgMs != null ? [`0 of ${g.runs} failed`] : []), g.lastAt ? `last run ${lastRun(g)}` : "last run never seen"].join(" · ");
const recent = (g: HookGroup) => g.entries.flatMap((h) => h.recent).sort((a, b) => b.at - a.at).slice(0, 5);
const runs = computed(() => (picked.value ? recent(picked.value) : []));
const lastFail = computed(() => runs.value.find((r) => !r.ok) ?? null);
const showRuns = ref(false);
const pick = (g: HookGroup) => { showRuns.value = false; setHook(g.entries[0]!.id, true); };

/** Add flow: the sheet reports a new hook; scroll its row in with a short highlight, offer Undo while its backup is still the newest. */
const adding = ref(false), starter = ref(false), hl = ref<string | null>(null), undo = ref<{ name: string; backup: string } | null>(null), confirmRm = ref<string | null>(null);
let undoTimer = 0, hlTimer = 0;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
async function reveal(id: string) {
  const g = groups.value.find((x) => x.entries.some((h) => h.id === id)); if (!g) return;
  await nextTick();
  document.getElementById("hk-" + g.key.replace(/\W/g, "_"))?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "center" });
  if (!reduced()) { hl.value = g.key; clearTimeout(hlTimer); hlTimer = window.setTimeout(() => { hl.value = null; }, 1500); }
}
async function added(r: Res & { installed: string; backup: string | null }, name: string) {
  take(r); toast(`${name} added`);
  if (r.backup) { undo.value = { name, backup: r.backup }; clearTimeout(undoTimer); undoTimer = window.setTimeout(() => { undo.value = null; }, 10_000); }
  await reveal(r.installed);
}
const canUndo = computed(() => !!undo.value && backups.value[backups.value.length - 1] === undo.value.backup);
async function undoAdd() { undo.value = null; await rollback(); }
async function switchOn(id: string) { const g = groups.value.find((x) => x.entries.some((h) => h.id === id)); if (g) { await toggle(g); await reveal(id); } }
async function remove(g: HookGroup) {
  if (busy.value) return;
  if (confirmRm.value !== g.key) { confirmRm.value = g.key; return; }
  busy.value = g.key; confirmRm.value = null;
  try { for (const h of g.entries) take(await api<Res>(`v1/panel/hooks/${h.id}`, { method: "DELETE" })); pushed = false; setHook(null, false); toast(`${g.name} removed`); }
  catch (e) { toast((e as Error).message); await load(); } finally { busy.value = null; }
}
onMounted(load);
// Deep link #/hooks?starter=1 (director onboarding): open the sheet on the Starter set review.
watch(() => route.value.page === "hooks" && route.value.query.starter === "1", (on) => { if (on) { starter.value = true; adding.value = true; } }, { immediate: true });
function closeSheet() {
  adding.value = false; starter.value = false;
  if (route.value.query.starter) { const { starter: _s, ...query } = route.value.query; route.value = { page: "hooks", query }; history.replaceState(null, "", toHash(route.value)); }
}
const rid = (g: HookGroup) => "hk-" + g.key.replace(/\W/g, "_");
</script>

<template>
  <div class="sx hk">
    <div v-more class="sx-fill hk-fill">
    <div class="sx-page">
    <div class="sx-top">
      <h1>Hooks</h1>
      <div class="acts">
        <p v-if="canUndo" class="hk-undo" role="status">{{ undo?.name }} added. <button type="button" class="sx-b" @click="undoAdd">Undo</button></p>
        <p v-else-if="sw" class="hk-undo" role="status">{{ sw.name }} switched {{ sw.to ? "on" : "off" }}. A backup of settings was made. <button type="button" class="sx-b" @click="undoSwitch">Undo</button></p>
        <span class="hk-bk" @keydown.esc="menu = false">
          <button type="button" class="sx-b" :aria-expanded="menu" aria-haspopup="menu" :disabled="!!busy" @click="menu = !menu"><Icon name="rotate-ccw" :size="13" />Restore backup</button>
          <span v-if="menu" class="hk-menu" role="menu">
            <button type="button" role="menuitem" class="hk-mi" :disabled="!backups.length" @click="rollback"><b>Roll back settings</b><small>{{ backups.length ? `Put the newest of ${backups.length} backups of settings.json back` : "No backup yet" }}</small></button>
          </span>
        </span>
        <button type="button" class="sx-b pri" :disabled="!!busy" @click="adding = true"><Icon name="plus" :size="13" />Add hook</button>
      </div>
    </div>
    <HookAddSheet :open="adding" :starter="starter" @close="closeSheet" @added="added" @switch-on="switchOn" @show="reveal" />
    <p v-if="err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="15" />{{ err }}</p>

    <div class="sx-hero">
      <section class="sx-tile t1" style="--th:40" aria-label="What each prompt waits for" :title="waitText || undefined">
        <span class="t"><Icon name="clock" :size="14" />{{ wait.slow ? "Each prompt waits" : "Prompt wait" }}</span>
        <span class="n">{{ ms(wait.slow?.p95Ms ?? null) }}<small v-if="wait.slow">at worst<template v-if="wait.slow.avgMs != null">, {{ ms(wait.slow.avgMs) }} on average</template></small></span>
        <div v-if="waitBars.length" class="f hk-wait">
          <span v-for="g in waitBars" :key="g.key"><span class="hk-bar grow" role="img" :aria-label="`${g.name}: ${ms(g.p95Ms)}${g.timeout ? ` of ${g.timeout} seconds` : ''}`"><b :style="{ transform: `scaleX(${frac(g.p95Ms, g)})` }" /></span><span>{{ g.timeout ? `of ${g.timeout} s` : ms(g.p95Ms) }} · {{ g.name }}{{ g.enabled ? "" : ", off" }}</span></span>
        </div>
        <div v-else class="f hk-wrap">{{ loaded ? "No prompt hook has a log yet, so there is no wait figure." : "Loading." }}</div>
      </section>
      <section class="sx-tile t2" style="--th:0" aria-label="Failing">
        <span class="t"><Icon name="triangle-alert" :size="14" />Failing</span>
        <span class="n">{{ loaded ? failingCount : "–" }}<small>of {{ groups.length }} hooks</small></span>
        <div v-if="failing.length" class="f hk-fl"><span v-for="f in failing.slice(0, 3)" :key="f.key"><span class="sx-st bad">{{ f.name }}</span><span>{{ failingText(f) }}</span></span></div>
        <div v-else class="f hk-wrap">{{ loaded ? "No hook has a failed run in its log." : "Loading." }}</div>
      </section>
      <section class="sx-tile t3" style="--th:150" aria-label="Switched on" :title="setText">
        <span class="t"><Icon name="zap" :size="14" />Switched on</span>
        <span class="n">{{ loaded ? groups.length - offCount : "–" }}<small>of {{ groups.length }}</small></span>
        <div class="f hk-wrap"><span class="sx-st" :class="{ off: offCount }">{{ offCount ? `${offCount} switched off` : "All on" }}</span><span>{{ loggedCount }} keep a log · {{ hooks.length }} entries on {{ eventCount }} events</span></div>
      </section>
    </div>
    <p class="hk-ph">{{ failingCount ? failingCount + " failing" : "none failing" }} · {{ groups.length }} hooks · {{ hooks.length }} entries</p>

    <div class="hk-list">
        <div v-if="loaded && !hooks.length && !err" class="sx-card hk-empty">
          <p>No hooks yet. The starter set adds agentnet's recommended hooks in one step: safety blockers, prompt triage, usage guard, task-list reminder and context warning.</p>
          <button type="button" class="sx-b pri" @click="starter = true; adding = true"><Icon name="plus" :size="13" />Review the starter set</button>
        </div>
        <p v-else-if="!loaded" class="sx-foot">Loading.</p>
        <div v-else class="sx-col">
            <section v-for="s in sections" :key="s.id" class="sx-sec" :aria-label="s.title">
              <h2 class="sx-h" :style="{ '--th': LOOK[s.id].hue }"><Icon :name="LOOK[s.id].icon" :size="14" />{{ s.title }}<b class="cnt2">{{ s.rows.length }}</b><template v-if="s.id === 'prompt'"><i class="grow" /><span class="hk-hint">Run side by side: the slowest sets the wait · {{ wait.logged }} of all {{ wait.count }} prompt hooks keep a log</span></template></h2>
              <ul class="sx-card">
                <li v-for="{ g, name, tags } in s.rows" :id="rid(g)" :key="g.key" class="sx-r tab hk-r" :class="{ cur: open === g.key, off: !g.enabled, hl: hl === g.key }">
                  <button type="button" class="hk-pick" :aria-expanded="open === g.key" :aria-label="`${name}: details`" @click="pick(g)">
                    <span class="hk-tx">
                      <span class="k"><span class="hk-n">{{ name }}</span><span class="hk-src">{{ srcChip(g) }}</span><span v-for="t in tags" :key="t" class="tgc">{{ t }}</span></span>
                      <span class="s">{{ g.about || "No description yet" }}</span>
                      <span v-if="g.logged" class="hk-meta">
                        <span v-if="g.p95Ms != null" class="pg-mt" role="img" :aria-label="`Slowest 5 percent ${ms(g.p95Ms)}, average ${ms(g.avgMs)}${g.timeout ? ' of ' + g.timeout + ' s' : ''}`"><span class="pg-bar" :class="{ warn: hot(g) }"><b :style="{ transform: `scaleX(${frac(g.p95Ms, g)})` }" /></span><i v-if="g.avgMs != null" :style="{ left: frac(g.avgMs, g) * 100 + '%' }" /></span>
                        <span>{{ meta(g) }}</span>
                      </span>
                    </span>
                    <span v-if="g.failures" class="stc bad">{{ g.failures }} of {{ g.runs }} failed</span>
                    <span v-else class="hk-t" :class="{ no: !g.logged }">{{ word(g) }}</span>
                  </button>
                  <Switch :model-value="g.enabled" :label="`${name}: ${g.enabled ? 'on' : 'off'}`" :class="{ busy: busy === g.key }" :disabled="!!busy || g.readOnly" :title="g.readOnly ? 'Set by the ' + g.plugin + ' plugin. Switch the plugin off to stop it.' : undefined" @update:model-value="toggle(g)" />
                </li>
              </ul>
            </section>
        </div>
    </div>
    </div>
    </div>

    <Sheet :open="!!picked" fit :width="600" :height="760" :label="`Hook ${picked?.name ?? ''}`" @close="closeHook">
      <div v-if="picked" class="sx hk-win">
        <header class="hk-hd"><span class="lbl"><Icon name="webhook" :size="14" />Hook</span><button type="button" class="as-x" aria-label="Close" @click="closeHook"><Icon name="x" :size="16" /></button></header>
        <h2 class="hk-t2">{{ picked.name }}</h2>
        <p class="hk-pa">{{ picked.about || "No description yet" }}</p>
        <dl class="hk-dl">
          <dt>Runs on</dt><dd>{{ picked.events.join(", ") }}<template v-if="picked.entries[0].matcher"> · on {{ picked.entries[0].matcher }}</template></dd>
          <dt>Set in</dt><dd>{{ picked.readOnly ? `The ${picked.plugin} plugin (read only)` : picked.source === "user" ? "Your Claude Code settings" : "agentnet settings" }}</dd>
          <dt>Script</dt><dd class="mono">{{ picked.entries[0].script }}</dd>
          <dt>Time limit</dt><dd>{{ picked.timeout ? picked.timeout + " s" : "none set" }}</dd>
          <dt>Last run</dt><dd>{{ lastRun(picked) }}</dd>
        </dl>
        <template v-if="picked.logged">
          <span class="lbl">Last 5 runs</span>
          <p class="hk-pips"><span class="pg-pips"><i v-for="(r, i) in runs" :key="i" :class="r.ok ? 'y' : 'n'" role="img" :aria-label="r.ok ? 'run ok' : 'run failed'" /></span><small>{{ runs.filter((r) => !r.ok).length }} failed<template v-if="runs[0]">, newest {{ ago(runs[0].at / 1000) }}</template></small></p>
          <template v-if="picked.p95Ms != null">
            <span class="lbl">Time, last {{ picked.runs }} runs</span>
            <span class="pg-mt"><span class="pg-bar" :class="{ warn: hot(picked) }"><b :style="{ transform: `scaleX(${frac(picked.p95Ms, picked)})` }" /></span><i v-if="picked.avgMs != null" :style="{ left: frac(picked.avgMs, picked) * 100 + '%' }" /></span>
            <small class="mono hk-cap">p95 {{ ms(picked.p95Ms) }} · avg {{ ms(picked.avgMs) }}<template v-if="picked.timeout"> of {{ picked.timeout }} s</template></small>
          </template>
          <template v-if="lastFail"><span class="lbl">Last failure</span><p class="hk-box mono">{{ lastFail.text || "failed" }}</p></template>
          <ol v-if="showRuns" class="pg-log hk-runs"><li v-for="r in runs" :key="r.at" :class="{ bad: !r.ok }"><span>{{ ago(r.at / 1000) }}</span><span class="mono">{{ ms(r.ms) }}</span><span>{{ r.text || (r.ok ? "ok" : "failed") }}</span></li></ol>
        </template>
        <p v-else class="hk-sm">This hook keeps no log, so there are no run numbers.</p>
        <code class="hk-box mono">{{ tilde(picked.entries[0].command) }}</code>
        <div class="hk-acts">
          <button v-if="picked.logged" type="button" class="sx-b" :aria-pressed="showRuns" @click="showRuns = !showRuns"><Icon name="file-text" :size="13" />{{ showRuns ? "Hide log" : "Open log" }}</button>
          <button v-if="!picked.readOnly" type="button" class="sx-b" :disabled="!!busy" @click="toggle(picked)">{{ picked.enabled ? "Switch off" : "Switch on" }}</button>
          <button v-if="picked.source === 'agentnet'" type="button" class="sx-b dng" :disabled="!!busy" @click="remove(picked)"><Icon name="trash" :size="13" />{{ confirmRm === picked.key ? "Click again to remove for good" : "Remove" }}</button>
        </div>
        <p class="hk-sm">A change applies to new sessions. Settings are backed up first; Undo stays for 10 s.</p>
      </div>
    </Sheet>
  </div>
</template>

<style scoped>
p,ul,ol,dl,dd{margin:0;padding:0}ul,ol{list-style:none}
button:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.sx-top .acts{flex-wrap:wrap;justify-content:flex-end}
.hk-undo{display:flex;align-items:center;gap:8px;font:var(--an-font-sx-v);color:var(--an-ink)}
.hk-bk{position:relative;display:flex}
.hk-menu{position:absolute;right:0;top:calc(100% + 6px);z-index:30;width:290px;padding:6px;border-radius:14px;background:var(--an-sx-pop);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2),0 12px 32px color-mix(in srgb,var(--an-shade) 35%,transparent)}
.hk-mi{display:flex;flex-direction:column;gap:3px;width:100%;padding:8px 10px;border:0;border-radius:9px;background:none;color:var(--an-ink);text-align:left;font:var(--an-font-sx-kb);cursor:pointer}
.hk-mi:hover:not(:disabled){background:var(--an-sx-fill)}.hk-mi:disabled{opacity:.5;cursor:default}
.hk-mi b{font:var(--an-font-sx-kb)}.hk-mi small{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.sx-tile{margin:0}
.sx-tile .f.hk-wait,.sx-tile .f.hk-fl{flex-direction:column;align-items:stretch;justify-content:center;gap:2px}
.hk-wait>span,.hk-fl>span{display:flex;align-items:center;gap:8px;min-width:0;min-height:24px}
.sx-tile .f.hk-fl{white-space:normal}
.hk-fl>span{flex-wrap:wrap;gap:0 8px}
.hk-fl>span>span:last-child{min-width:0;overflow-wrap:anywhere}
.hk-wait>span>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sx-tile .f.hk-wrap{flex-wrap:wrap;white-space:normal}
.hk-ph{display:none;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
/* the list scrolls inside the page: a gutter on both edges keeps the column centred as on Settings, whether or not a scrollbar shows */
.hk-fill{flex:1;scrollbar-gutter:stable both-edges}
.hk-list>.sx-foot{margin:0}
/* the sheet pads 20 on every side; a window taller than the sheet scrolls inside that padding, so the last line keeps its 20 px */
.hk-win{flex:none;gap:12px;min-height:0;max-height:calc(min(760px,100dvh - 32px) - 40px);overflow:auto;overscroll-behavior:contain}
.hk-hint{font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
.sx-h{flex-wrap:wrap}
.hk-r{min-height:52px;padding:0 12px 0 0;scroll-margin:60px;transition:background var(--an-dur-hover),box-shadow .4s}
.hk-r.hl{box-shadow:inset 0 0 0 2px var(--an-sel)}
.hk-r.off .hk-tx{opacity:.55}
.hk-pick{flex:1;align-self:stretch;display:flex;align-items:center;gap:12px;min-width:0;padding:8px 0 8px 16px;border:0;border-radius:inherit;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
.hk-tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.hk-r .k{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;font:var(--an-font-sx-kb);white-space:normal}
.hk-n{min-width:0;overflow-wrap:anywhere}
.hk-r .s{overflow-wrap:anywhere}
/* the source chip and the moment tag (Before, After…) are the same quiet tag as .as-tag: a fill, soft ink, a small corner; not a button */
.hk-src,.tgc{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;font:var(--an-font-chip);color:var(--an-sx-soft2);background:var(--an-sx-fill);white-space:nowrap}
.hk-t{flex:none;font:var(--an-font-sx-mono);color:var(--an-sx-soft2);white-space:nowrap}
.hk-t.no{font:var(--an-font-sx-v);color:var(--an-sx-dim)}
.hk-meta{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin-top:2px;font:var(--an-font-sx-tag);font-variant-numeric:tabular-nums;color:var(--an-sx-soft)}
.hk-meta .pg-mt{flex:0 0 110px}
.hk-empty{align-items:flex-start;gap:12px;padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.hk-empty p{max-width:60ch}
.hk-hd{display:flex;align-items:center;justify-content:space-between}
.hk-win .lbl{display:flex;align-items:center;gap:6px;font:var(--an-font-sx-lbl);color:var(--an-sx-soft)}
.hk-t2{margin:0;font:var(--an-font-sx-det);color:var(--an-ink);overflow-wrap:anywhere}
.hk-win .sx-b{border-radius:var(--an-r-in)}
.hk-pa{font:var(--an-font-sx-v)}
.hk-dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 18px;font:var(--an-font-sx-v)}
.hk-dl dt{color:var(--an-sx-soft)}.hk-dl dd{font-weight:600;overflow-wrap:anywhere}
.hk-dl dd.mono,.hk-box{font:var(--an-font-sx-mono)}
.hk-pips{display:flex;align-items:center;gap:10px}.hk-pips small,.hk-sm{font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.hk-win .pg-mt{flex:none}
.hk-cap{font:var(--an-font-sx-tag);color:var(--an-sx-soft)}
.hk-box{display:block;padding:10px 12px;border-radius:var(--an-r-in);background:var(--an-sx-fill);color:var(--an-sx-soft2);overflow-wrap:anywhere}
.hk-runs li{display:grid;grid-template-columns:84px 64px minmax(0,1fr);gap:10px;color:var(--an-sx-soft)}
.hk-runs li.bad{color:var(--an-bad)}.hk-runs li span:last-child{overflow-wrap:anywhere}
.hk-acts{display:flex;flex-wrap:wrap;gap:8px}
@media (max-width:760px){
  .sx-tile.t2,.sx-tile.t3,.hk-wait{display:none}
  .sx-tile .f.hk-wait{display:none}
  .hk-ph{display:block}
  .hk-meta .pg-mt,.hk-r .s{display:none}
}
@media (prefers-reduced-motion:reduce){.hk-r{transition:none}}
</style>
