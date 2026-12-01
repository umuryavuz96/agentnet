<script setup lang="ts">
// The picked line's reading pane (LinesScreen.swift LineDetailView): facts, baseline chart, versions with the upgrade
// text in full, picks, and for root the proposals and the line's retire / fork / activate.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Reading from "./Reading.vue";
import Confirm from "./Confirm.vue";
import LineChart from "./LineChart.vue";
import Seg from "../ui/Seg.vue";
import Pill from "../ui/Pill.vue";
import Switch from "../ui/Switch.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import DetailRow from "../ui/DetailRow.vue";
import AnButton from "../ui/AnButton.vue";
import CapButton from "../ui/CapButton.vue";
import { api, toast } from "../../ui/api";
import { agoMs, checkText, kb, pickShare, PSTATUS, r1, SCOPE, STATUS, VSTATUS, type LineDetail, type Proposal } from "../../lines";
import { OPS, opsFor, statusTone, type LineOp } from "./lines";

const p = defineProps<{ name: string }>();
const emit = defineEmits<{ close: []; changed: [] }>();
const d = ref<LineDetail | null>(null), err = ref("");
async function load() {
  try { d.value = await api<LineDetail>(`v1/panel/lines/${encodeURIComponent(p.name)}`); err.value = ""; }
  catch (e) { err.value = (e as Error).message; }
}
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(load, 30_000); });
onBeforeUnmount(() => clearInterval(timer));
defineExpose({ reload: load });

const tab = ref<"versions" | "picks" | "proposals">("versions");
const versions = computed(() => [...(d.value?.versions ?? [])].sort((a, b) => b.version - a.version));
const pending = computed(() => (d.value?.proposals ?? []).filter((x) => x.status === "pending").length);
const share = computed(() => pickShare(d.value?.picks ?? [], p.name));
const tabs = computed(() => [["versions", `Versions  ${d.value?.versions.length ?? 0}`] as const, ["picks", `Picks  ${d.value?.picks.length ?? 0}`] as const, ...(d.value?.root ? [["proposals", `Proposals  ${pending.value}`] as const] : [])]);

// ---------- retire, fork, activate (root) ----------
const ask = ref<{ op: LineOp; anchor: HTMLElement } | null>(null), busy = ref(false);
async function run(op: LineOp) {
  ask.value = null; busy.value = true;
  try { await api(`v1/panel/lines/${encodeURIComponent(p.name)}/${op}`, { method: "POST", body: {} }); toast(OPS[op].done(p.name)); await load(); emit("changed"); }
  catch (e) { toast((e as Error).message); }
  busy.value = false;
}
// ---------- proposals (root) ----------
const into = ref<Record<string, "line" | "base">>({}), owner = ref<Record<string, boolean>>({}), rejecting = ref<string | null>(null), reason = ref(""), pErr = ref<Record<string, string>>({});
async function decide(x: Proposal, op: "approve" | "reject") {
  if (busy.value) return;
  const body = op === "reject" ? { reason: reason.value.trim() } : x.kind === "skill" ? { into: into.value[x.id] ?? "line" } : x.ownerOnly ? { owner: !!owner.value[x.id] } : {};
  busy.value = true; pErr.value = { ...pErr.value, [x.id]: "" };
  try {
    await api(`v1/panel/lines/proposals/${encodeURIComponent(x.id)}/${op}`, { body });
    toast(op === "approve" ? `Approved ${x.name ?? "the rule"}` : `Rejected ${x.name ?? "the rule"}`); rejecting.value = null; reason.value = ""; await load(); emit("changed");
  } catch (e) { pErr.value = { ...pErr.value, [x.id]: (e as Error).message }; }
  busy.value = false;
}
const tone = (s: string) => (s === "kept" || s === "approved" ? "ok" : s === "reverted" || s === "rejected" ? "bad" : "neutral");
</script>

<template>
  <Reading>
    <template #head>
      <h2 class="an-k-title an-k-grow name">{{ name }}</h2>
      <Pill v-if="d" :tone="statusTone(d.line.status)">{{ STATUS[d.line.status].label }}</Pill>
      <CapButton icon="x" label="Close details" @click="emit('close')" />
    </template>
    <Empty v-if="!d && err" icon="triangle-alert" title="Could not load this line" :hint="err"><AnButton small @click="load">Try Again</AnButton></Empty>
    <Loading v-else-if="!d" :rows="6" />
    <template v-else>
      <div>
        <DetailRow label="Role">{{ d.line.role }}</DetailRow>
        <DetailRow label="Version"><span class="an-num">v{{ d.line.current }}</span></DetailRow>
        <DetailRow label="Baseline"><span class="an-num">{{ r1(d.line.baseline) }}</span></DetailRow>
        <DetailRow v-if="d.line.parent" label="Forked from">{{ d.line.parent }}<template v-if="d.line.parentVersion"> v{{ d.line.parentVersion }}</template></DetailRow>
      </div>
      <LineChart v-if="d.baselineSeries.length" :series="d.baselineSeries" :label="`Baseline of ${name} over ${d.baselineSeries.length} jobs`" />
      <p v-else class="an-k-muted">No graded jobs yet: the chart starts after the first one.</p>
      <Seg v-model="tab" :items="tabs" fill label="Line detail" />

      <template v-if="tab === 'versions'">
        <p v-if="!versions.length" class="an-k-muted">No upgrades yet. Each generation proposes one.</p>
        <article v-for="v in versions" :key="v.gen" class="item">
          <div class="an-k-row"><b class="an-num">v{{ v.version }}</b><span class="an-k-dim an-k-grow">gen {{ v.gen }} · {{ SCOPE[v.scope] ?? v.scope }}</span><Pill :tone="tone(v.status)" :dot="false">{{ VSTATUS[v.status].label }}</Pill></div>
          <p class="an-k-body">{{ v.text }}</p>
          <p class="an-k-dim">Check: {{ checkText(v.check) }}</p>
          <p class="an-k-dim">Reward {{ r1(v.reward) }} · baseline then {{ r1(v.baseline) }}<template v-if="v.adherence != null"> · {{ v.adherence ? "followed" : "not followed" }}</template></p>
          <p v-if="v.lesson" class="an-k-dim">Lesson: {{ v.lesson }}</p>
        </article>
      </template>

      <template v-else-if="tab === 'picks'">
        <p v-if="!d.picks.length" class="an-k-muted">Not picked yet. Picks start once lines of this role have 5 graded jobs each.</p>
        <template v-else>
          <p class="an-k-muted">Chosen in {{ share.chosen }} of the last {{ share.total }} picks it was in<template v-if="share.fallback"> ({{ share.fallback }} fell back to the rubric)</template>.</p>
          <div>
            <DetailRow v-for="x in d.picks" :key="x.id" :label="agoMs(x.ts)">{{ x.fallback ? "Rubric fallback" : x.chosen === name ? "Chosen" : `${x.chosen} chosen` }} · <span class="an-num">{{ x.p == null ? "–" : Math.round(x.p * 100) + "%" }}</span></DetailRow>
          </div>
        </template>
      </template>

      <template v-else>
        <p v-if="!d.proposals?.length" class="an-k-muted">No proposals from this line.</p>
        <article v-for="x in d.proposals" :key="x.id" class="item">
          <div class="an-k-row"><b class="an-k-grow">{{ x.kind === "skill" ? x.name : x.target === "house" ? "House rule" : "Line rule" }}</b><Pill :tone="tone(x.status)" :dot="false">{{ PSTATUS[x.status].label }}</Pill></div>
          <p class="an-k-dim">{{ x.kind }} · gen {{ x.gen }} · {{ agoMs(x.created) }}</p>
          <p class="an-k-body">{{ x.kind === "skill" ? x.summary : x.text }}</p>
          <p v-for="f in x.files ?? []" :key="f.path" class="an-k-dim an-k-mono">{{ f.path }} · {{ kb(f.bytes) }}</p>
          <p v-if="x.ownerOnly" class="an-k-dim">Owner only: forward it to the owner and approve only on their word.</p>
          <p v-if="x.status === 'rejected' && x.reason" class="an-k-dim">Reason: {{ x.reason }}</p>
          <p v-if="x.status === 'approved' && x.applied" class="an-k-dim">Applied to {{ x.applied }}</p>
          <template v-if="x.status === 'pending'">
            <Seg v-if="x.kind === 'skill'" :model-value="into[x.id] ?? 'line'" :items="[['line', 'This line'], ['base', 'Every agent']]" label="Approve into" @update:model-value="into = { ...into, [x.id]: $event as 'line' | 'base' }" />
            <label v-if="x.ownerOnly" class="an-k-row an-k-dim"><Switch :model-value="!!owner[x.id]" label="The owner said yes" @update:model-value="owner = { ...owner, [x.id]: $event }" />The owner said yes</label>
            <form v-if="rejecting === x.id" class="an-k-row" @submit.prevent="decide(x, 'reject')">
              <input v-model="reason" class="an-k-field" maxlength="200" placeholder="Why reject it?" aria-label="Why reject it" /><AnButton type="submit" small kind="danger" :disabled="busy || !reason.trim()">Confirm reject</AnButton>
            </form>
            <div class="an-k-wrap"><AnButton small :disabled="busy" @click="rejecting = rejecting === x.id ? null : x.id; reason = ''">Reject</AnButton><AnButton small kind="primary" :disabled="busy || (x.ownerOnly && !owner[x.id])" @click="decide(x, 'approve')">Approve</AnButton></div>
          </template>
          <p v-if="pErr[x.id]" class="an-k-muted an-k-bad" role="alert">{{ pErr[x.id] }}</p>
        </article>
      </template>
    </template>
    <template v-if="d?.root" #foot>
      <div class="an-k-row">
        <AnButton v-for="op in opsFor(d.line.status)" :key="op" class="an-k-grow" :kind="op === 'retire' ? 'danger' : op === 'activate' ? 'primary' : 'plain'" :disabled="busy" @click="ask = { op, anchor: $event.currentTarget as HTMLElement }">{{ OPS[op].label }}</AnButton>
      </div>
      <Confirm :open="!!ask" :anchor="ask?.anchor" :title="ask ? OPS[ask.op].ask(name) : ''" :action="ask ? OPS[ask.op].label : ''" :danger="ask?.op === 'retire'" @close="ask = null" @yes="ask && run(ask.op)" />
    </template>
  </Reading>
</template>

<style scoped>
.name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-ink);font-family:var(--an-sans)}
.item{display:flex;flex-direction:column;gap:6px;padding-top:12px;border-top:1px solid var(--an-ink-8)}
.item p{margin:0}
</style>
