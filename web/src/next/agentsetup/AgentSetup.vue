<script setup lang="ts">
// The setup modal of one level: a standing agent, an identity (counts for all its agents) or the base (every agent). One fixed-size sheet: the tabs switch the body only, so nothing moves.
// Changes stay in a draft until Save; one Save sends what changed. Closing with changes asks first. A refused change
// shows the server's reason at its field; a file changed meanwhile (409) asks to read it again.
import "./setup.css";
import { computed, reactive, ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import Confirm from "../pagekit/Confirm.vue";
import AnButton from "../ui/AnButton.vue";
import Seg from "../ui/Seg.vue";
import Icon from "../../ui/Icon.vue";
import { api } from "../../ui/api";
import { lists, takeLists } from "../../lists";
import OverviewTab from "./OverviewTab.vue";
import InstructionsTab from "./InstructionsTab.vue";
import SkillsTab from "./SkillsTab.vue";
import ConnectionsTab from "./ConnectionsTab.vue";
import PermissionsTab from "./PermissionsTab.vue";
import RunTab from "./RunTab.vue";
import EventsTab from "./EventsTab.vue";
import ProofTab from "./ProofTab.vue";
import { putProof, readProof, type Proof, type ProofFrom } from "../pagekit/proof";
import { agentOfWord, changeCount, changes, countsFor, draftOf, tabOfField, tabsOf, type Draft, type Level, type SetupView, type Tab } from "../pagekit/standing";
import { act, library, loadLibrary, loadStanding, readSetup, refusalOf, saveSetup, standing, type Act, type Refusal } from "../pagekit/standingStore";

const p = defineProps<{
  open: boolean; level: Level;
  /** the agent's name or the identity's id ("base" for the base) */ id: string;
  /** set when this identity has no setup of its own here (an identity of one location): the reason, and only Overview shows */
  noSetup?: string;
}>();
const emit = defineEmits<{ close: []; go: [level: Level, id: string]; newFrom: [identity: string] }>();

const view = ref<SetupView | null>(null), draft = reactive<Draft>({ own: {}, text: { identity: "", own: null, rules: "" } });
const loadErr = ref(""), saving = ref(false), refusal = ref<Refusal | null>(null), saved = ref(false), busy = ref<"" | Act>(""), actErr = ref("");
const first = (): Tab => (p.level === "base" ? "skills" : "overview");
const tab = ref<Tab>(first());
const tabs = computed(() => (p.noSetup ? tabsOf(p.level).filter(([t]) => t === "overview") : tabsOf(p.level)));
const row = computed(() => (p.level === "agent" ? standing.rows.find((r) => r.name === p.id) ?? null : null));
const count = computed(() => (view.value ? changeCount(view.value, draft) + (pfChanged.value ? 1 : 0) : 0));
const errs = computed<Record<string, string>>(() => (refusal.value?.field && !refusal.value.stale ? { [refusal.value.field]: refusal.value.reason } : {}));
// An agent's own proof goes by PUT v1/panel/agents/{name}/proof (it comes from the agent row, not its file); an identity's and the base's go in the draft.
const pf = reactive<{ saved: Proof | null; now: Proof | null; from: ProofFrom | null }>({ saved: null, now: null, from: null });
const pfChanged = computed(() => p.level === "agent" && JSON.stringify(pf.now) !== JSON.stringify(pf.saved));
const proofNow = computed<Proof | null>(() => (p.level === "agent" ? pf.now : draft.own.proof ?? null));
function setProof(v: Proof | null) { if (p.level === "agent") pf.now = v; else if (v) draft.own.proof = v; else delete draft.own.proof; }
async function loadProof() {
  pf.from = null;
  if (p.level !== "agent") return;
  try { const r = await readProof(p.id); pf.saved = r.proof; pf.now = r.proof ? JSON.parse(JSON.stringify(r.proof)) : null; pf.from = r.from; } catch { /* the tab shows no source */ }
}
async function resetProof() {
  busy.value = "" ; actErr.value = "";
  try { await putProof(p.id, null); await loadProof(); } catch (e) { actErr.value = (e as Error).message; }
}
const lib = computed(() => library.data ?? { skills: [], servers: [], connections: [], browser: [], permissions: [] });

function take(v: SetupView) {
  view.value = v;
  const d = draftOf(v);
  draft.own = d.own; draft.text = d.text;
}
async function load() {
  loadErr.value = ""; refusal.value = null; saved.value = false; actErr.value = ""; view.value = null;
  try { take(await readSetup(p.level, p.id)); } catch (e) { loadErr.value = (e as Error).message; }
  void loadProof();
}
watch(() => [p.open, p.level, p.id, p.noSetup] as const, ([o]) => {
  if (!o) return;
  tab.value = first();
  if (p.noSetup) { view.value = null; loadErr.value = ""; return; }
  void load(); void loadLibrary(true); // a service connected on the Connections page meanwhile is in the Add list
  if (p.level === "agent" && !standing.loaded) void loadStanding();
  if (!lists.models.length) void api("v1/panel/routing").then((r) => takeLists(r as Parameters<typeof takeLists>[0])).catch(() => {});
}, { immediate: true });

async function save() {
  const v = view.value, c = v && changes(v, draft);
  if (!v || (!c && !pfChanged.value) || saving.value) return;
  saving.value = true; refusal.value = null; saved.value = false;
  try {
    if (pfChanged.value) { await putProof(p.id, pf.now); await loadProof(); }
    if (c) take(await saveSetup(p.level, p.id, v.version, c));
    saved.value = true;
    if (p.level === "agent") void loadStanding();
  } catch (e) {
    refusal.value = refusalOf(e);
    const t = tabOfField(refusal.value.field);
    if (t && tabs.value.some(([x]) => x === t)) tab.value = t;
  } finally { saving.value = false; }
}
async function readAgain() { await load(); }
async function run(what: Act) {
  busy.value = what; actErr.value = "";
  try { await act(p.id, what); if (what !== "stop") saved.value = false; } catch (e) { actErr.value = (e as Error).message; } finally { busy.value = ""; }
}

const asking = ref(false), closeBtn = ref<HTMLElement | null>(null);
function requestClose() { if (count.value && !saving.value) asking.value = true; else emit("close"); }
function discard() { asking.value = false; emit("close"); }
/** Leave for another level (an identity link, one of its agents): asks first when the draft has changes. */
const leaveTo = ref<null | (() => void)>(null);
function go(fn: () => void) { if (count.value) { leaveTo.value = fn; asking.value = true; } else fn(); }
function yes() { const f = leaveTo.value; leaveTo.value = null; asking.value = false; if (f) f(); else emit("close"); }
watch(asking, (a) => { if (!a) leaveTo.value = null; });

const TITLE: Record<Level, string> = { base: "The base", identity: "Identity", agent: "Agent" };
const title = computed(() => (p.level === "base" ? "The base" : p.id));
const icon = computed(() => (p.level === "base" ? "layers" : p.level === "identity" ? "brain" : "bot") as "layers" | "brain" | "bot");
</script>

<template>
  <Sheet :open="open" :width="960" :height="760" :label="`${TITLE[level]} ${title}: setup`" @close="requestClose">
    <header class="hd">
      <span class="ic"><Icon :name="icon" :size="18" /></span>
      <div class="tt">
        <h2>{{ title }} <span class="lv">{{ level === "agent" ? agentOfWord(id, draft.own.identity) : level === "identity" ? "identity" : "for every agent" }}</span></h2>
        <p class="who" :class="{ all: level !== 'agent' }">{{ countsFor(level, view?.agents ?? []) }}</p>
      </div>
      <button ref="closeBtn" type="button" class="as-x cl" aria-label="Close" @click="requestClose"><Icon name="x" :size="16" /></button>
    </header>
    <Seg v-model="tab" class="tabs" :items="tabs" label="Setup parts" />
    <div class="bd">
      <div v-if="noSetup" class="ns"><p class="as-sub">{{ noSetup }}</p><slot name="about" /></div>
      <p v-else-if="loadErr" class="as-bad" role="alert">{{ loadErr }}</p>
      <p v-else-if="!view" class="as-none">Reading the setup…</p>
      <template v-else>
        <OverviewTab v-if="tab === 'overview'" :level="level" :id="id" :view="view" :draft="draft" :errs="errs" :row="row" :busy="busy"
          @identity="(i) => go(() => emit('go', 'identity', i))" @agent="(a) => go(() => emit('go', 'agent', a))" @new-from="(i) => go(() => emit('newFrom', i))" @act="run"><template #about><slot name="about" /></template></OverviewTab>
        <InstructionsTab v-else-if="tab === 'instructions'" :level="level" :view="view" :draft="draft" :errs="errs" :identity="level === 'agent' ? draft.own.identity ?? '' : id"
          @open="(l, i) => go(() => emit('go', l, i))" />
        <SkillsTab v-else-if="tab === 'skills'" :level="level" :view="view" :draft="draft" :lib="lib.skills" :err="errs.skills" />
        <ConnectionsTab v-else-if="tab === 'connections'" :level="level" :view="view" :draft="draft" :lib="lib" :errs="errs" :readonly="level === 'base'" />
        <PermissionsTab v-else-if="tab === 'permissions'" :level="level" :view="view" :draft="draft" :errs="errs" />
        <EventsTab v-else-if="tab === 'events'" :level="level" :id="id" :draft="draft" :errs="errs" :file-error="view.error" :dirty="count > 0" />
        <ProofTab v-else-if="tab === 'proof'" :level="level" :proof="proofNow" :from="level === 'agent' ? pf.from : null" :err="errs.proof" :busy="saving" @update:proof="setProof" @reset="resetProof" />
        <RunTab v-else-if="tab === 'run'" :level="level" :draft="draft" :errs="errs" :memory="view.has.memory" />
      </template>
    </div>
    <Confirm :open="asking" :anchor="closeBtn" :title="`Discard ${count} ${count === 1 ? 'change' : 'changes'}?`" :note="count === 1 ? 'It is not saved.' : 'They are not saved.'" action="Discard" danger @yes="yes" @close="asking = false" />
    <footer class="ft">
      <p class="st" role="status">
        <template v-if="refusal?.stale"><Icon name="circle-alert" :size="14" class="bad" /><span class="bad">The files changed after you opened them. Read them again; your changes here go.</span></template>
        <template v-else-if="refusal && !refusal.field"><Icon name="circle-alert" :size="14" class="bad" /><span class="bad">{{ refusal.reason }}</span></template>
        <template v-else-if="refusal"><Icon name="circle-alert" :size="14" class="bad" /><span class="bad">Not saved: see the reason at the field.</span></template>
        <template v-else-if="actErr"><Icon name="circle-alert" :size="14" class="bad" /><span class="bad">{{ actErr }}</span></template>
        <template v-else-if="count">{{ count }} {{ count === 1 ? "change" : "changes" }} not saved</template>
        <template v-else-if="saved"><Icon name="circle-check" :size="14" class="ok" /><span>Saved. It counts at the next start.</span></template>
      </p>
      <AnButton v-if="refusal?.stale" small @click="readAgain">Read again</AnButton>
      <AnButton v-if="saved && !count && row?.live" small icon="refresh-cw" :disabled="!!busy" @click="run('restart')">{{ busy === "restart" ? "Restarting…" : "Restart now" }}</AnButton>
      <AnButton @click="requestClose">{{ count ? "Cancel" : "Close" }}</AnButton>
      <AnButton v-if="!noSetup" kind="primary" :disabled="!count || saving || !!refusal?.stale" @click="save">{{ saving ? "Saving…" : "Save" }}</AnButton>
    </footer>
  </Sheet>
</template>

<style scoped>
.hd{display:flex;align-items:flex-start;gap:12px;min-width:0;flex:none}
.ic{flex:none;display:grid;place-items:center;width:36px;height:36px;border-radius:var(--an-r-in);background:var(--an-sx-fill);color:var(--an-ink)}
.tt{flex:1;min-width:0}
.tt h2{margin:0;font:var(--an-font-card-title-lg);color:var(--an-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lv{margin-left:6px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.who{margin:2px 0 0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.who.all{color:var(--an-ink)}
.cl{width:36px;height:36px}
.tabs{align-self:flex-start;flex:none}
.bd{flex:1 1 0;min-height:0;overflow:auto;overscroll-behavior:contain;margin:0 -20px;padding:2px 20px 8px}
.ns{display:flex;flex-direction:column;gap:12px}
.ft{display:flex;align-items:center;gap:8px;flex:none;min-height:36px}
.st{flex:1;min-width:0;display:flex;align-items:center;gap:6px;margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.st span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.st .bad{color:var(--an-bad);flex:none}
.st span.bad{flex:1;white-space:normal}
.st .ok{color:var(--an-on)}
</style>
