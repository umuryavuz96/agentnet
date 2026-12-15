<script setup lang="ts">
// The open review (design file ReviewCenter): who prepared it and how risky it is, What and Why, the findings on their diff
// lines with the agent's note one hover away, the verdict, what gets posted, and the action bar with one key for each action.
// Every change goes to the service at once (act). The verdict button holds, then the owning agent gets the final answer and posts
// it; this app puts nothing on GitHub (src/net/works/reviews.ts).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { renderCell } from "../md";
import { act } from "./store";
import { vRefer } from "../works/referMenu";
import type { RefMake } from "../../../src/net/works/api";
import { modelLabel, modelSlot, REASON_LABEL, RISK_LABEL, signedAdd, signedDel, splitMark, VERDICT_LABEL, VERDICT_ORDER, ageText, type ReviewCard, type ReviewDetail } from "./model";

// compact: the Sidekick's form (owner 11947): one column, keys only while focus is inside it, Undo in its own action bar.
// readOnly: the Sidekick's work is acting or ended: nothing can change. referOf: a finding as a chat reference (Sidekick only).
const props = defineProps<{ id: number; card: ReviewCard; detail: ReviewDetail; canSkip: boolean; now: number; holdAfter: number; compact?: boolean; readOnly?: boolean; referOf?: (f: Record<string, unknown>, quote: string | null) => RefMake }>();
const emit = defineEmits<{ done: [id: number]; help: [] }>();

const d = computed(() => props.detail), meta = computed(() => d.value.draft.meta), items = computed(() => d.value.draft.items as Record<string, unknown>[]);
const st = computed(() => d.value.state), plan = computed(() => d.value.preview);
const s = (v: unknown) => (typeof v === "string" ? v : "");
const posted = (f: Record<string, unknown>) => f.post === true; // approved: only these go to GitHub
const rejected = (f: Record<string, unknown>) => f.post === false;
const statusOf = (f: Record<string, unknown>) => (posted(f) ? "approved" : rejected(f) ? "rejected" : "undecided");
const KIND: Record<string, [string, string]> = { bug: ["bad", "Bug"], question: ["info", "Question"], nit: ["", "Nit"] };
const where = (f: Record<string, unknown>) => (f.file ? `${s(f.file)}${typeof f.line === "number" ? `:${f.line}` : ""}` : "");
const unsureN = computed(() => items.value.filter((f) => f.sure === false).length);
const posting = computed(() => !!st.value.hold);
const acting = computed(() => d.value.draft.status === "acting"), done = computed(() => st.value.decision === "posted");
const dry = computed(() => props.card.dryRun);
const waitLine = computed(() => `With ${props.card.agent} · waiting for its result`);
/** nothing can change: a send is held, the answer is with the agent or posted, or the Sidekick's work is ended */
const holding = computed(() => posting.value || acting.value || done.value || !!props.readOnly);
const md = (t: unknown) => renderCell(s(t));
const holdSecs = computed(() => (d.value.risk === "high" ? 15 : 8));

// ---- focus (J/K), edit, add, reject ----
const focus = ref<string | null>(null), mode = ref<"view" | "edit" | "add" | "reject" | "summary">("view");
const editText = ref(""), addForm = ref({ kind: "bug", file: "", line: "", text: "" }), otherText = ref(""), otherOpen = ref(false), summaryText = ref("");
const tip = ref<{ key: string; left: number; top: number } | null>(null), tipByKey = ref(false);
const listEl = ref<HTMLElement | null>(null), editEl = ref<HTMLTextAreaElement | null>(null), otherEl = ref<HTMLInputElement | null>(null), addEl = ref<HTMLTextAreaElement | null>(null);
watch(() => props.id, () => { focus.value = items.value[0]?.id as string ?? null; mode.value = "view"; tip.value = null; otherOpen.value = false; }, { immediate: true });
const focusItem = computed(() => items.value.find((f) => f.id === focus.value) ?? null);
const shown = computed(() => (focusItem.value ? [focusItem.value] : []));
watch(focus, () => { askText.value = ""; if (mode.value === "edit") mode.value = "view"; });
function move(by: number) {
  if (!items.value.length) return;
  const at = Math.max(0, items.value.findIndex((f) => f.id === focus.value)), n = Math.min(items.value.length - 1, Math.max(0, at + by));
  focus.value = items.value[n]!.id as string; tipByKey.value = true; tip.value = null;
  void nextTick(() => { const el = listEl.value?.querySelector<HTMLElement>(`[data-f="${focus.value}"]`); el?.scrollIntoView({ block: "nearest" }); showTipFor(focus.value!); });
}
function showTipFor(key: string) {
  const f = items.value.find((x) => x.id === key); if (!f?.note) { tip.value = null; return; }
  const card = listEl.value?.querySelector<HTMLElement>(`[data-f="${key}"]`), mk = card?.querySelector<HTMLElement>(".rv-hl");
  if (!card || !mk) { tip.value = null; return; }
  const c = card.getBoundingClientRect(), r = mk.getBoundingClientRect();
  tip.value = { key, left: Math.min(Math.max(0, r.left - c.left), Math.max(0, c.width - 356)), top: r.bottom - c.top + 6 };
}
const hoverIn = (key: string) => { tipByKey.value = false; showTipFor(key); };
const hoverOut = () => { if (!tipByKey.value) tip.value = null; };
const tipItem = computed(() => items.value.find((f) => f.id === tip.value?.key) ?? null);

async function toggle(f: Record<string, unknown>) { if (!holding.value) await act(props.id, `/finding/${f.id}`, { post: !posted(f) }, "PATCH"); }
// editEl sits inside v-for: a string ref there becomes an array, so the textarea is set by a function ref
function setEditEl(el: unknown) { editEl.value = el as HTMLTextAreaElement | null; }
function startEdit() { const f = focusItem.value; if (!f || holding.value) return; mode.value = "edit"; editText.value = s(f.text); tip.value = null; void nextTick(() => editEl.value?.focus()); }
async function saveEdit() { const f = focusItem.value; if (!f || mode.value !== "edit") return; const t = editText.value.trim(); if (t && t !== s(f.text)) await act(props.id, `/finding/${f.id}`, { text: t }, "PATCH"); mode.value = "view"; }
function startAdd() { if (holding.value) return; mode.value = "add"; addForm.value = { kind: "bug", file: "", line: "", text: "" }; void nextTick(() => addEl.value?.focus()); }
async function saveAdd() {
  const a = addForm.value; if (!a.text.trim()) return;
  const r = await act(props.id, "/finding", { kind: a.kind, text: a.text, ...(a.file.trim() ? { file: a.file.trim() } : {}), ...(Number(a.line) > 0 ? { line: Number(a.line) } : {}) });
  if (r) { mode.value = "view"; focus.value = (r.draft.items.at(-1)?.id as string) ?? focus.value; }
}
async function dropFocus() { const f = focusItem.value; if (f && !rejected(f) && !holding.value) await act(props.id, `/finding/${f.id}`, { post: false }, "PATCH"); }
async function decide(f: Record<string, unknown>, ok: boolean) { if (!holding.value) await act(props.id, `/finding/${f.id}`, { post: ok }, "PATCH"); }
const askText = ref("");
async function sendAsk() { const f = focusItem.value; if (!f || !askText.value.trim() || holding.value) return; if (await act(props.id, `/finding/${f.id}/comment`, { text: askText.value })) askText.value = ""; }
const counts = computed(() => ({ ok: items.value.filter(posted).length, no: items.value.filter(rejected).length, open: items.value.filter((f) => !posted(f) && !rejected(f)).length }));
async function setVerdict(v: string) { if (!holding.value) await act(props.id, "/verdict", { verdict: v }); }
async function post() { if (holding.value || dry.value || props.card.preparing) return; if (await act(props.id, "/post")) emit("done", props.id); }
function startReject() { if (holding.value) return; mode.value = "reject"; otherOpen.value = false; tip.value = null; }
async function reject(k: number) {
  if (k === 5 && !otherOpen.value) { otherOpen.value = true; void nextTick(() => otherEl.value?.focus()); return; }
  if (k === 5 && !otherText.value.trim()) return;
  const r = await act(props.id, "/reject", { reason: k, ...(k === 5 ? { text: otherText.value } : {}) });
  if (r) { otherText.value = ""; otherOpen.value = false; mode.value = "view"; emit("done", props.id); }
}
async function skip() { if (!props.canSkip || holding.value) return; if (await act(props.id, "/skip", { skipped: true })) emit("done", props.id); }
function startSummary() { if (holding.value) return; mode.value = "summary"; summaryText.value = st.value.summary; void nextTick(() => listEl.value?.querySelector<HTMLTextAreaElement>(".rv-sumedit")?.focus()); }
async function saveSummary() { if (mode.value !== "summary") return; if (summaryText.value !== st.value.summary) await act(props.id, "/summary", { summary: summaryText.value }); mode.value = "view"; }
const cancel = () => { if (mode.value === "reject" && otherOpen.value) { otherOpen.value = false; return; } mode.value = "view"; };

function onKey(e: KeyboardEvent) {
  // the page's pane does not act on keys pressed inside the Sidekick's pane, which has its own listener
  if (!props.compact && (e.target as HTMLElement | null)?.closest?.(".rv-dp.compact")) return;
  const inField = (e.target as HTMLElement | null)?.closest("input,textarea,select");
  if (e.key === "Escape") { cancel(); return; }
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (mode.value === "edit") void saveEdit(); else if (mode.value === "add") void saveAdd(); else if (mode.value === "summary") void saveSummary(); return; }
  if (inField || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const k = e.key.toLowerCase();
  if (mode.value === "reject") { if (/^[1-5]$/.test(k)) { e.preventDefault(); void reject(Number(k)); } return; }
  if (mode.value !== "view") return;
  const run: Record<string, () => void> = { p: () => void post(), e: startEdit, d: () => void dropFocus(), n: startAdd, r: startReject, s: () => void skip(), j: () => move(1), k: () => move(-1), "?": () => emit("help") };
  if (run[k]) { e.preventDefault(); run[k]!(); return; }
  const v = VERDICT_ORDER[Number(k) - 1];
  if (v) { e.preventDefault(); void setVerdict(v); }
}
const root = ref<HTMLElement | null>(null);
onMounted(() => (props.compact ? root.value?.addEventListener("keydown", onKey) : addEventListener("keydown", onKey)));
onBeforeUnmount(() => (props.compact ? root.value?.removeEventListener("keydown", onKey) : removeEventListener("keydown", onKey)));
async function undo() { if (posting.value) await act(props.id, "/undo"); }
const referMark = (f: Record<string, unknown>) => (q: string | null) => props.referOf?.(f, q) ?? null;

const sources = computed(() => (Array.isArray(meta.value.sources) ? (meta.value.sources as Record<string, unknown>[]).map((x) => ({ label: s(x.label), kind: s(x.kind) })).filter((x) => x.label) : []));
const risky = computed(() => d.value.risk !== "low" && Array.isArray(meta.value.riskWhy) && (meta.value.riskWhy as unknown[]).length > 0);
const age = computed(() => ageText(props.now - props.card.createdAt));
type DL = { k: string; n?: number; t: string };
const diffOf = (f: Record<string, unknown>) => (Array.isArray(f.diff) ? (f.diff as DL[]) : []);
const riskWhy = computed(() => (Array.isArray(meta.value.riskWhy) ? (meta.value.riskWhy as string[]) : []));
const evidence = (f: Record<string, unknown>) => (f.evidence && typeof f.evidence === "object" ? f.evidence as { label: string; detail?: string } : null);
const planLine = computed(() => `${plan.value.counts.posted} ${plan.value.counts.posted === 1 ? "comment" : "comments"}`);
const prLabel = computed(() => (props.card.repo ? `${props.card.repo}` : s(meta.value.pr)));
</script>

<template>
  <section ref="root" class="rv-pane rv-dp" :class="{ compact }" :tabindex="compact ? -1 : undefined" :aria-label="`Review: ${card.title}`" :aria-describedby="compact && !canSkip ? `rv-noskip-${id}` : undefined">
    <header class="rv-rh">
      <div class="l1">
        <a v-if="card.pr" class="rv-grf" :href="card.pr" target="_blank" rel="noopener noreferrer" :aria-label="`Open pull request ${prLabel}${card.number ? ' #' + card.number : ''}`"><Icon name="git-pull-request" :size="13" />{{ prLabel }}<i v-if="card.number">#{{ card.number }}</i></a>
        <template v-if="card.author"><span>by {{ card.author }}</span></template>
        <span v-if="card.add !== null || card.del !== null" class="rv-sz"><span class="a">{{ signedAdd(card.add) }}</span><span class="d">{{ signedDel(card.del) }}</span></span>
        <template v-if="card.files !== null"><i class="sep" /><span>{{ card.files }} {{ card.files === 1 ? "file" : "files" }}</span></template>
        <span v-if="card.ci" class="rv-chip" :class="card.ci === 'passed' ? 'ok' : card.ci === 'failed' ? 'bad' : 'info'">CI {{ card.ci }}</span>
        <span class="grow" />
        <span v-if="dry" class="rv-chip warn">Dry run</span>
        <span class="rv-lock" :class="{ ok: done, hold: posting || acting }"><Icon :name="done ? 'circle-check' : acting ? 'clock' : 'lock'" :size="13" class="i" />{{ done ? "Posted" : posting ? "Sending" : acting ? "With the agent" : "Draft · not on GitHub" }}</span>
        <a v-if="card.pr" class="rv-btn ghost nk" :href="card.pr" target="_blank" rel="noopener noreferrer"><Icon name="arrow-up-right" :size="13" />Open on GitHub</a>
      </div>
      <h2>{{ card.title }}</h2>
      <div class="l1">
        <span>Prepared by</span><AgentRef :name="card.agent" />
        <i class="sep" /><span class="mdl"><span class="fam" :data-slot="modelSlot(card.model)" />{{ modelLabel(card.model) || "model unknown" }}</span>
        <i class="sep" /><span>{{ age }} ago</span>
        <span class="rv-chip" :class="d.risk === 'high' ? 'bad' : d.risk === 'medium' ? 'warn' : ''">{{ RISK_LABEL[d.risk] }}</span>
        <span v-if="unsureN" class="rv-sure u"><Icon name="circle-question" :size="13" />Unsure on {{ unsureN }} of {{ items.length }} {{ items.length === 1 ? "finding" : "findings" }}</span>
        <span v-else-if="items.length" class="rv-sure"><Icon name="check" :size="13" />Sure on all {{ items.length }}</span>
      </div>
    </header>

    <div class="rv-cols">
      <div ref="listEl" class="rv-fl">
        <div v-if="mode === 'reject'" class="rv-ban"><Icon name="rotate-ccw" :size="14" /><span><b>Reject sends the review back.</b> The agent redoes it with your reason. Nothing is posted.</span></div>
        <dl v-if="meta.what || meta.why" class="rv-ww">
          <!-- eslint-disable vue/no-v-html -- sanitized in md.ts -->
          <template v-if="meta.what"><dt>What</dt><dd v-html="md(meta.what)" /></template>
          <template v-if="meta.why"><dt>Why</dt><dd v-html="md(meta.why)" /></template>
          <!-- eslint-enable vue/no-v-html -->
        </dl>
        <div v-if="risky" class="rv-why" role="note"><Icon name="triangle-alert" :size="15" /><div><b>{{ RISK_LABEL[d.risk] }}: why the agent says so</b><ul><li v-for="(w, i) in riskWhy" :key="i">{{ w }}</li></ul></div></div>
        <div class="rv-sec"><span class="rv-l">Finding</span><span class="n">{{ items.length ? `${focusItem ? items.indexOf(focusItem) + 1 : 0} of ${items.length} · pick one in the list on the right` : "" }}</span></div>

        <div v-if="mode === 'add'" class="rv-f added" data-f="new">
          <div class="fh"><span class="rv-chip" :class="KIND[addForm.kind]?.[0]">{{ KIND[addForm.kind]?.[1] }}</span>
            <select v-model="addForm.kind" aria-label="Kind"><option value="bug">Bug</option><option value="question">Question</option><option value="nit">Nit</option></select>
            <input v-model="addForm.file" class="rv-in mono" placeholder="path/to/file.ts" aria-label="File" /><input v-model="addForm.line" class="rv-in mono ln" placeholder="line" inputmode="numeric" aria-label="Line" />
            <span class="grow" /><span class="rv-sub">New finding · yours</span></div>
          <textarea ref="addEl" v-model="addForm.text" class="rv-ta" rows="3" placeholder="What should the author look at?" aria-label="Finding text" />
          <div class="rv-fa"><button type="button" class="rv-btn pri nk" :disabled="!addForm.text.trim()" @click="saveAdd"><Icon name="check" :size="13" />Add finding<span class="rv-kc">⌘↵</span></button><button type="button" class="rv-btn" @click="mode = 'view'">Cancel<span class="rv-kc">Esc</span></button></div>
        </div>

        <p v-if="!items.length && mode !== 'add'" class="rv-none">No findings. Your answer is the verdict{{ st.summary ? " and the summary" : "" }} only.</p>
        <article v-for="f in shown" :key="f.id as string" :data-f="f.id" class="rv-f foc" :class="{ drop: rejected(f), added: f.by === 'owner' }">
          <div class="fh">
            <button type="button" class="rv-ck" :class="{ off: !posted(f) }" role="checkbox" :aria-checked="posted(f)" :aria-label="`${posted(f) ? 'Reject' : 'Approve'} finding: ${s(f.text).slice(0, 40)}`" :disabled="holding" @click.stop="toggle(f)"><Icon v-if="posted(f)" name="check" :size="11" /></button>
            <span class="rv-chip" :class="KIND[s(f.kind)]?.[0]">{{ KIND[s(f.kind)]?.[1] ?? s(f.kind) }}</span>
            <span v-if="where(f)" class="rv-grf"><Icon name="file-code" :size="12" />{{ s(f.file) }}<i v-if="typeof f.line === 'number'">:{{ f.line }}</i></span>
            <span v-if="f.sure === false" class="rv-sure u"><Icon name="circle-question" :size="13" />Unsure</span><span v-else class="rv-sure"><Icon name="check" :size="13" />Sure</span>
            <span class="grow" />
            <span v-if="rejected(f)" class="rv-sub">Rejected · not posted</span>
            <span v-else-if="mode === 'edit' && focus === f.id" class="rv-sub ed"><Icon name="pen-line" :size="13" />Editing</span>
            <template v-else-if="focus === f.id && !holding"><span class="rv-khint"><button type="button" class="rv-kc" aria-label="Edit finding" @click.stop="startEdit">E</button>edit</span><span class="rv-khint"><button type="button" class="rv-kc" aria-label="Reject finding" @click.stop="dropFocus">D</button>drop</span></template>
          </div>
          <template v-if="mode === 'edit' && focus === f.id">
            <textarea :ref="setEditEl" v-model="editText" class="rv-ta" rows="3" aria-label="Finding text" />
            <div class="rv-sub row"><span>The agent's text stays in the history.</span><span class="grow" /><button type="button" class="rv-khint btn" @click="dropFocus(); mode = 'view'"><span class="rv-kc">D</span>drop instead</button></div>
            <div class="rv-fa"><button type="button" class="rv-btn pri nk" @click="saveEdit"><Icon name="check" :size="13" />Save finding<span class="rv-kc">⌘↵</span></button><button type="button" class="rv-btn" @click="mode = 'view'">Cancel<span class="rv-kc">Esc</span></button><span class="rv-sub">Edits stay in the draft; nothing is posted.</span></div>
          </template>
          <template v-else>
            <!-- eslint-disable-next-line vue/no-v-html -- sanitized in md.ts -->
            <p class="rv-t" v-html="md(f.text)" />
            <div v-if="diffOf(f).length" class="rv-diff" role="group" aria-label="Changed lines">
              <div v-for="(l, i) in diffOf(f)" :key="i" class="dl" :class="l.k === 'add' ? 'a' : l.k === 'del' ? 'd' : ''">
                <span class="s">{{ l.k === "add" ? "+" : l.k === "del" ? "−" : "" }}</span><span class="n">{{ l.n ?? "" }}</span>
                <span class="c"><template v-if="splitMark(l.t, s(f.mark))">{{ splitMark(l.t, s(f.mark))![0] }}<mark class="rv-hl" tabindex="0" :class="{ hov: tip?.key === f.id }" :aria-label="`Marked code. The agent's note: ${s(f.note)}`" @mouseenter="hoverIn(f.id as string)" @mouseleave="hoverOut" @focus="hoverIn(f.id as string)" @blur="hoverOut">{{ splitMark(l.t, s(f.mark))![1] }}</mark>{{ splitMark(l.t, s(f.mark))![2] }}</template><template v-else>{{ l.t }}</template></span>
              </div>
            </div>
            <div v-if="f.note" class="rv-ev"><span class="nl"><Icon name="triangle-alert" :size="12" />Agent's note</span><span v-if="evidence(f)" class="rv-grf"><Icon name="file-code" :size="12" />{{ evidence(f)!.label }}<i v-if="evidence(f)!.detail">· {{ evidence(f)!.detail }}</i></span><span class="rv-sub">{{ f.mark ? "hover the marked code to read it" : "" }}</span></div>
            <div class="rv-fx">
              <div class="row">
                <button type="button" class="rv-btn nk" :class="{ pri: posted(f) }" :disabled="holding" :aria-pressed="posted(f)" @click="decide(f, true)"><Icon name="check" :size="13" />{{ posted(f) ? "Approved" : "Approve finding" }}</button>
                <button type="button" class="rv-btn nk dng" :class="{ ghost: rejected(f) }" :disabled="holding" :aria-pressed="rejected(f)" @click="decide(f, false)"><Icon name="x" :size="13" />{{ rejected(f) ? "Rejected" : "Reject finding" }}</button>
                <span class="rv-sub">Only approved findings are posted, each as an inline comment.</span>
              </div>
              <p v-if="f.asked" class="rv-asked"><b>You asked the agent:</b> {{ s(f.asked) }}</p>
              <div class="row cm"><textarea v-model="askText" class="rv-ta slim" rows="1" placeholder="Write to the agent about this finding" aria-label="Message to the agent about this finding" :disabled="holding" @keydown.enter.exact.stop.prevent="sendAsk" /><button type="button" class="rv-btn nk" :disabled="holding || !askText.trim()" @click="sendAsk"><Icon name="send" :size="13" />Send to agent</button></div>
            </div>
          </template>
          <div v-if="tip && tip.key === f.id && tipItem" class="rv-tip" role="tooltip" :style="{ left: tip.left + 'px', top: tip.top + 'px' }">
            <span class="th"><Icon name="triangle-alert" :size="13" />Agent's note</span>
            <span>{{ s(tipItem.note) }}</span>
            <span v-if="evidence(tipItem)" class="tf"><span class="rv-grf"><Icon name="file-code" :size="12" />{{ evidence(tipItem)!.label }}</span><span v-if="evidence(tipItem)!.detail" class="m">{{ evidence(tipItem)!.detail }}</span></span>
          </div>
        </article>
      </div>

      <aside class="rv-rail" aria-label="Findings, verdict and what gets posted">
        <div class="rv-blk">
          <div class="hd"><span class="rv-l">Findings</span><span class="m">{{ counts.ok }} approved · {{ counts.open }} undecided<template v-if="counts.no"> · {{ counts.no }} rejected</template></span></div>
          <ul class="rv-fli" aria-label="Findings">
            <li v-for="f in items" :key="f.id as string" v-refer="referMark(f)" data-row><button type="button" class="rv-fr" :class="{ cur: focus === f.id }" :aria-current="focus === f.id ? 'true' : undefined" @click="focus = f.id as string; mode = 'view'">
              <span class="st" :data-s="statusOf(f)" :title="statusOf(f)"><Icon v-if="posted(f)" name="check" :size="11" /><Icon v-else-if="rejected(f)" name="x" :size="11" /></span>
              <span class="rv-chip nodot" :class="KIND[s(f.kind)]?.[0]">{{ KIND[s(f.kind)]?.[1] ?? s(f.kind) }}</span>
              <span class="tx">{{ s(f.text) }}</span>
              <span v-if="f.sure === false" class="un" title="The agent is unsure"><Icon name="circle-question" :size="13" /></span>
            </button></li>
            <li v-if="!items.length" class="rv-sub">No findings.</li>
          </ul>
        </div>
        <div class="rv-blk">
          <div class="hd"><span class="rv-l">Verdict on GitHub</span><span class="m">change with 1 2 3</span></div>
          <div class="rv-vd" role="radiogroup" aria-label="Verdict">
            <button v-for="(v, i) in VERDICT_ORDER" :key="v" type="button" class="rv-vo" :class="{ cur: st.verdict === v }" role="radio" :aria-checked="st.verdict === v" :disabled="holding" @click="setVerdict(v)">
              <span class="rd" />{{ VERDICT_LABEL[v] }}<span v-if="meta.suggested === v" class="sg">agent's pick</span><span class="rv-kc">{{ i + 1 }}</span>
            </button>
          </div>
        </div>
        <div class="rv-blk">
          <div class="hd"><span class="rv-l">What gets posted</span></div>
          <div class="rv-post">
            <div class="who"><Icon name="git-pull-request" :size="13" />as you, on {{ prLabel }}{{ card.number ? "#" + card.number : "" }}</div>
            <template v-if="mode === 'summary'"><textarea v-model="summaryText" class="rv-ta rv-sumedit" rows="5" aria-label="Summary comment" /><div class="rv-fa"><button type="button" class="rv-btn pri nk" @click="saveSummary"><Icon name="check" :size="13" />Save<span class="rv-kc">⌘↵</span></button><button type="button" class="rv-btn" @click="mode = 'view'">Cancel<span class="rv-kc">Esc</span></button></div></template>
            <button v-else type="button" class="sum" :disabled="holding" :aria-label="st.summary ? 'Edit the summary comment' : 'Write a summary comment'" @click="startSummary">{{ plan.body || "No summary comment. Click to write one." }}</button>
            <ul><li><Icon name="file-code" :size="13" class="i" />{{ plan.comments.length }} inline {{ plan.comments.length === 1 ? "comment" : "comments" }}</li><li v-if="plan.counts.left"><Icon name="minus" :size="13" class="i" />{{ plan.counts.left }} {{ plan.counts.left === 1 ? "finding" : "findings" }} not approved</li></ul>
          </div>
        </div>
        <div v-if="sources.length || card.files" class="rv-blk">
          <div class="hd"><span class="rv-l">Sources</span></div>
          <div class="rv-src"><span v-for="x in sources" :key="x.label" class="rv-grf"><Icon :name="x.kind === 'ci' ? 'circle-check' : x.kind === 'files' ? 'file-code' : 'hash'" :size="12" />{{ x.label }}</span><span v-if="card.files" class="rv-grf"><Icon name="file-code" :size="12" />{{ card.files }} files</span></div>
        </div>
        <div class="rv-gate" role="status"><Icon :name="done ? 'circle-check' : acting || posting ? 'clock' : 'lock'" :size="14" class="i" />
          <span v-if="done"><b>Posted.</b> <a v-if="st.url" :href="st.url" target="_blank" rel="noopener noreferrer">Open the review</a></span>
          <span v-else-if="acting"><b>{{ waitLine }}</b></span>
          <span v-else-if="posting"><b>Sending.</b> Undo works until the hold ends.</span>
          <span v-else-if="dry"><b>Dry run.</b> Nothing is posted. Reject sends it back to {{ card.agent }}.</span>
          <span v-else><b>Nothing is on GitHub yet.</b> {{ card.agent }} gets your final answer and posts it.<template v-if="st.postError"> <b class="err">The last post failed: {{ st.postError }}</b></template></span>
        </div>
        <div v-if="d.risk === 'high' && !dry && !done && !acting" class="rv-gate hold"><Icon name="clock" :size="14" class="i" /><span><b>Sending holds {{ holdSecs }} s, not 8,</b> for a high-risk review. The queue shows high risk first.</span></div>
      </aside>
    </div>

    <footer class="rv-ab">
      <template v-if="mode === 'reject'">
        <span class="why">Why send it back?</span>
        <div v-if="!otherOpen" class="rs"><button v-for="(r, i) in REASON_LABEL" :key="r" type="button" class="rv-btn nk ghost" @click="reject(i + 1)"><span class="rv-kc">{{ i + 1 }}</span>{{ r }}</button></div>
        <form v-else class="rs" @submit.prevent="reject(5)"><span class="why">5 · Other:</span><input ref="otherEl" v-model="otherText" maxlength="300" placeholder="One line for the agent" aria-label="Reason" /><button type="submit" class="rv-btn pri nk" :disabled="!otherText.trim()">Send back<span class="rv-kc">↵</span></button></form>
        <span class="grow" /><button type="button" class="rv-btn nk" @click="cancel"><span class="rv-kc">Esc</span>cancel</button>
      </template>
      <template v-else>
        <template v-if="done"><span class="rv-chip ok">Posted</span><a v-if="st.url" class="rv-btn nk" :href="st.url" target="_blank" rel="noopener noreferrer"><Icon name="arrow-up-right" :size="14" />Open the review</a></template>
        <span v-else-if="acting" class="rv-wait" role="status"><Icon name="clock" :size="14" />{{ waitLine }}</span>
        <button v-else-if="compact && posting" type="button" class="rv-btn pri" @click="undo"><Icon name="rotate-ccw" :size="14" />Undo</button>
        <span v-else-if="posting" class="rv-wait" role="status"><Icon name="send" :size="14" />Sending</span>
        <button v-else-if="!dry" type="button" class="rv-btn pri" :disabled="holding || !!card.preparing" @click="post"><Icon name="send" :size="14" />{{ VERDICT_LABEL[st.verdict] }}<span class="rv-kc">P</span></button>
        <span class="rv-sub">{{ planLine }}</span>
        <button type="button" class="rv-btn" :disabled="holding || !focusItem" @click="startEdit"><Icon name="pen-line" :size="14" />Edit<span class="rv-kc">E</span></button>
        <button type="button" class="rv-btn" :disabled="holding" @click="startAdd"><Icon name="plus" :size="14" />Add<span class="rv-kc">N</span></button>
        <button type="button" class="rv-btn dng" :disabled="holding" @click="startReject"><Icon name="x" :size="14" />Reject<span class="rv-kc">R</span></button>
        <button v-if="!compact" type="button" class="rv-btn" :disabled="holding || !canSkip" :aria-describedby="canSkip ? undefined : `rv-noskip-${id}`" @click="skip"><Icon name="chevron-right" :size="14" />Skip<span class="rv-kc">S</span></button>
        <span v-if="!compact" class="hint"><span class="rv-kc">J</span><span class="rv-kc">K</span>finding<button type="button" class="rv-kc" aria-label="All keys" @click="emit('help')">?</button>all keys</span>
      </template>
    </footer>
    <p v-if="!canSkip && mode !== 'reject'" :id="`rv-noskip-${id}`" hidden>Skip is off: nothing after this review.</p>
  </section>
</template>

<style scoped>
.rv-pane{min-height:0;display:flex;flex-direction:column;background:var(--panel);border-radius:14px;box-shadow:inset 0 0 0 1px var(--line);overflow:hidden;position:relative}
.rv-rh{flex:none;display:flex;flex-direction:column;gap:10px;padding:18px 24px 16px;border-bottom:1px solid var(--line)}
.l1{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--muted);white-space:nowrap;min-width:0}
.l1 .sep{width:3px;height:3px;border-radius:50%;background:color-mix(in srgb,var(--ink) 30%,transparent);flex:none}
.grow{flex:1;min-width:0}
h2{margin:0;font:650 22px/1.25 var(--body);letter-spacing:-.2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mdl{display:inline-flex;align-items:center;gap:6px;font:500 12px var(--mono)}
.fam{width:9px;height:9px;border-radius:50%;background:var(--muted)}
.fam[data-slot="0"]{background:#5da0eb}.fam[data-slot="1"]{background:#cd9117}.fam[data-slot="2"]{background:#ad8be7}.fam[data-slot="3"]{background:#1fafa5}
.rv-lock{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 11px 0 9px;border-radius:999px;font:600 12.5px var(--body);color:var(--ink);background:color-mix(in srgb,var(--ink) 7%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 16%,transparent);white-space:nowrap}
.rv-lock .i{color:var(--muted)}
.rv-lock.ok{color:var(--on);background:color-mix(in srgb,var(--on) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--on) 35%,transparent)}.rv-lock.ok .i{color:var(--on)}
.rv-lock.hold{color:var(--sel);background:color-mix(in srgb,var(--sel) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sel) 35%,transparent)}.rv-lock.hold .i{color:var(--sel)}
.rv-sure{display:inline-flex;align-items:center;gap:4px;font:600 12px var(--body);color:var(--muted);white-space:nowrap}.rv-sure.u{color:var(--pend)}
.rv-cols{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) 372px}
.rv-fl{min-height:0;overflow:auto;overscroll-behavior:contain;padding:16px 20px 20px 24px;display:flex;flex-direction:column;gap:12px}
.rv-ww{margin:0;display:grid;grid-template-columns:44px minmax(0,1fr);gap:6px 12px;font-size:14px;line-height:1.5}
.rv-ww dd{margin:0}.rv-ww :deep(p){margin:0}
.rv-l{font:600 11.5px var(--body);letter-spacing:.04em;text-transform:uppercase;color:var(--muted);padding-top:2px}
.rv-sec{display:flex;align-items:center;gap:10px;margin-top:4px;white-space:nowrap}.rv-sec .n{font-size:13px;color:var(--muted)}
.rv-ban{display:flex;align-items:center;gap:10px;padding:10px 14px;border-radius:999px;background:color-mix(in srgb,var(--ink) 6%,transparent);font-size:13px}
.rv-why{display:flex;gap:10px;padding:12px 14px;border-radius:7px;color:var(--bad);background:color-mix(in srgb,var(--bad) 8%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--bad) 40%,transparent);font-size:13.5px}
.rv-why b{color:var(--ink)}.rv-why ul{margin:6px 0 0;padding-left:18px;color:var(--muted)}
.rv-none{margin:0;color:var(--muted);font-size:13.5px}
.rv-f{position:relative;display:flex;flex-direction:column;gap:9px;padding:12px 14px 13px;border-radius:7px;background:var(--card);box-shadow:inset 0 0 0 1px var(--line);cursor:default}
.rv-f.foc{box-shadow:inset 0 0 0 1.5px var(--sel)}
.rv-f.drop{background:transparent;opacity:.6}
.rv-f.drop .rv-t{text-decoration:line-through;text-decoration-color:color-mix(in srgb,var(--ink) 40%,transparent)}
.rv-f.added{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--on) 45%,transparent)}
.fh{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;white-space:nowrap;min-width:0}
.rv-t{margin:0;font-size:14px;line-height:1.5;overflow-wrap:anywhere}.rv-t :deep(p){margin:0}.rv-t :deep(code){font:12.5px var(--mono);padding:1px 5px;border-radius:5px;background:color-mix(in srgb,var(--ink) 9%,transparent)}
.rv-ck{width:16px;height:16px;flex:none;padding:0;border:0;border-radius:4px;display:grid;place-items:center;background:var(--ink);color:var(--bg);cursor:pointer}
.rv-ck.off{background:transparent;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ink) 35%,transparent)}
.rv-ck:disabled{cursor:default}.rv-ck:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.rv-fx{display:flex;flex-direction:column;gap:10px;padding-top:10px;border-top:1px solid var(--line)}.rv-fx .row{display:flex;align-items:center;gap:8px}.rv-fx .cm{align-items:flex-end}
.rv-ta.slim{min-height:36px;resize:none;box-shadow:inset 0 0 0 1px var(--line);flex:1}.rv-ta.slim:focus{box-shadow:inset 0 0 0 1.5px var(--sel)}
.rv-asked{margin:0;font-size:13px;color:var(--muted)}.rv-asked b{color:var(--ink);font-weight:600}
.rv-fli{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:3px}
.rv-fr{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;padding:0 10px;border:0;border-radius:7px;background:none;color:var(--ink);font:13px var(--body);text-align:left;cursor:pointer;box-shadow:inset 0 0 0 1px var(--line)}
.rv-fr:hover:not(.cur){background:color-mix(in srgb,var(--ink) 5%,transparent)}.rv-fr.cur{box-shadow:inset 0 0 0 1.5px var(--sel);background:color-mix(in srgb,var(--sel) 8%,transparent)}
.rv-fr:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.rv-fr .tx{flex:1;min-width:0;padding:6px 0;white-space:normal;overflow-wrap:anywhere}.rv-fr .un{color:var(--pend);display:grid}
.rv-fr .st{flex:none;width:16px;height:16px;border-radius:50%;display:grid;place-items:center;color:var(--bg);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ink) 35%,transparent)}
.rv-fr .st[data-s=approved]{background:var(--on);box-shadow:none}.rv-fr .st[data-s=rejected]{background:var(--bad);box-shadow:none}
.rv-sub{font-size:12px;color:var(--muted)}.rv-sub.ed{display:inline-flex;align-items:center;gap:5px;color:var(--sel);font-weight:600}.rv-sub.row{display:flex;align-items:center;gap:8px}
.rv-khint{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);margin-left:6px}
.rv-khint.btn{border:0;background:none;cursor:pointer;font-family:inherit}
button.rv-kc{border:0;cursor:pointer;font-family:var(--mono)}
.rv-diff{border-radius:4px;overflow:hidden;font:12.5px/20px var(--mono);background:var(--panel-2);box-shadow:inset 0 0 0 1px var(--line)}
.dl{display:grid;grid-template-columns:18px 34px minmax(0,1fr);padding-right:10px}
.dl .s{text-align:center;color:var(--muted)}.dl .n{text-align:right;padding-right:10px;color:color-mix(in srgb,var(--muted) 70%,transparent)}
.dl .c{white-space:pre-wrap;overflow-wrap:anywhere}
.dl.a{background:color-mix(in srgb,var(--on) 11%,transparent)}.dl.a .s{color:var(--on)}
.dl.d{background:color-mix(in srgb,var(--bad) 11%,transparent)}.dl.d .s{color:var(--bad)}
.rv-hl{color:var(--pend);background:color-mix(in srgb,var(--pend) 16%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--pend) 45%,transparent);border-radius:3px;padding:0 2px;cursor:help}
.rv-hl.hov,.rv-hl:focus-visible{background:color-mix(in srgb,var(--pend) 28%,transparent);outline:none}
.rv-ev{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:12.5px;color:var(--muted);min-width:0}
/* path and evidence chips wrap inside the finding card (a long path never runs past it) */
.rv-f .rv-grf,.rv-ev .rv-grf{flex:0 1 auto;min-width:0;height:auto;min-height:23px;padding-top:4px;padding-bottom:4px;line-height:1.3;white-space:normal;overflow-wrap:anywhere}
.rv-f .fh .rv-grf i{flex:none;white-space:nowrap}
.rv-ev .nl{display:inline-flex;align-items:center;gap:5px;color:var(--pend);font:700 11.5px var(--body);letter-spacing:.04em;text-transform:uppercase}
.rv-tip{position:absolute;z-index:6;width:340px;box-sizing:border-box;padding:11px 14px 12px;border-radius:14px;display:flex;flex-direction:column;gap:6px;background:var(--card);box-shadow:0 0 0 1px color-mix(in srgb,var(--ink) 16%,transparent),0 14px 30px -10px rgba(0,0,0,.55);font-size:13.5px;line-height:1.45;pointer-events:none}
:root[data-theme="light"] .rv-tip{box-shadow:0 0 0 1px rgba(22,22,26,.14),0 14px 30px -12px rgba(22,22,26,.3)}
.rv-tip .th{display:flex;align-items:center;gap:6px;color:var(--pend);font:700 11.5px var(--body);letter-spacing:.05em;text-transform:uppercase}
.rv-tip .tf{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.rv-tip .m{font-size:12px;color:var(--muted)}
.rv-ta{width:100%;box-sizing:border-box;resize:vertical;min-height:64px;padding:10px 12px;border:0;border-radius:7px;font:14px/1.5 var(--body);color:var(--ink);background:var(--bg);box-shadow:inset 0 0 0 1.5px var(--sel);outline:0}
.rv-in{height:26px;padding:0 9px;border:0;border-radius:6px;color:var(--ink);background:color-mix(in srgb,var(--ink) 8%,transparent);font:12px var(--mono);min-width:0;width:220px}.rv-in.ln{width:64px}
.fh select{height:26px;border:0;border-radius:6px;color:var(--ink);background:color-mix(in srgb,var(--ink) 8%,transparent);font:600 12px var(--body)}
.rv-fa{display:flex;align-items:center;gap:8px}
.rv-rail{min-height:0;overflow:auto;overscroll-behavior:contain;border-left:1px solid var(--line);padding:16px 20px 20px;display:flex;flex-direction:column;gap:16px}
.rv-blk{display:flex;flex-direction:column;gap:8px}.rv-blk>.hd{display:flex;align-items:center;gap:8px;white-space:nowrap}.rv-blk>.hd .m{margin-left:auto;font-size:12px;color:var(--muted)}
.rv-vd{display:flex;flex-direction:column;gap:4px}
.rv-vo{display:flex;align-items:center;gap:10px;height:40px;padding:0 10px;border:0;border-radius:7px;font:600 14px var(--body);color:var(--ink);background:none;box-shadow:inset 0 0 0 1px var(--line);white-space:nowrap;cursor:pointer;text-align:left}
.rv-vo:disabled{cursor:default;opacity:.6}.rv-vo:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.rv-vo .rd{width:16px;height:16px;border-radius:50%;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--ink) 35%,transparent);flex:none}
.rv-vo.cur{box-shadow:inset 0 0 0 1.5px var(--ink)}.rv-vo.cur .rd{box-shadow:inset 0 0 0 5px var(--ink)}
.rv-vo .sg{font:500 12px var(--body);color:var(--muted)}.rv-vo .rv-kc{margin-left:auto}
.rv-post{display:flex;flex-direction:column;gap:8px;padding:12px 14px;border-radius:7px;background:var(--card);box-shadow:inset 0 0 0 1px var(--line);font-size:13.5px;line-height:1.5}
.rv-post .who{display:flex;align-items:center;gap:7px;font-size:12.5px;color:var(--muted);white-space:nowrap}
.rv-post .sum{all:unset;display:block;cursor:text;font-size:13.5px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;border-radius:5px}
.rv-post .sum:focus-visible{outline:2px solid var(--sel);outline-offset:2px}.rv-post .sum:disabled{cursor:default}
.rv-post ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:5px;font-size:12.5px;color:var(--muted)}.rv-post li{display:flex;align-items:center;gap:7px;white-space:nowrap}
.rv-src{display:flex;flex-wrap:wrap;gap:6px}
.rv-gate{display:flex;gap:10px;padding:11px 13px;border-radius:7px;background:color-mix(in srgb,var(--ink) 5%,transparent);font-size:12.5px;line-height:1.45;color:var(--muted)}
.rv-gate a{color:var(--sel);font-weight:600}.rv-wait{display:inline-flex;align-items:center;gap:7px;font:600 13px var(--body);color:var(--sel);min-width:0}
.rv-gate .i{color:var(--ink);margin-top:1px;flex:none}.rv-gate b{color:var(--ink);font-weight:600}.rv-gate .err{color:var(--bad)}
.rv-ab{flex:none;display:flex;align-items:center;gap:8px;height:64px;padding:0 16px 0 24px;border-top:1px solid var(--line);white-space:nowrap}
.rv-ab .hint{margin-left:auto;display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.rv-ab .why{font:600 13px var(--body);color:var(--muted);margin-right:4px}
.rv-ab .rs{display:flex;gap:6px;align-items:center}
.rv-ab input{height:32px;width:420px;border-radius:999px;border:0;padding:0 14px;font:14px var(--body);color:var(--ink);background:color-mix(in srgb,var(--ink) 6%,transparent);box-shadow:inset 0 0 0 1.5px var(--sel);outline:0}
.rv-ab .rv-sub{font-size:12.5px;margin-left:2px}
/* a pane under 860 px (the 960 column minus the queue) has no room for the findings and the 372 px rail side by side: it takes the compact form, one column that scrolls as a whole, and nothing in the head is cut */
.rv-dp{container-type:inline-size}
@container (max-width:860px){
  .rv-rh{padding:14px 16px 12px}
  .rv-rh .l1{flex-wrap:wrap;row-gap:6px;white-space:normal}
  .rv-rh h2{font-size:18px;white-space:normal;overflow-wrap:anywhere}
  .rv-cols{display:flex;flex-direction:column;overflow:auto;overscroll-behavior:contain}
  .rv-fl{flex:none;overflow:visible;padding:14px 16px}
  .rv-rail{flex:none;overflow:visible;border-left:0;border-top:1px solid var(--line);padding:14px 16px}
  .rv-ev{flex-wrap:wrap;row-gap:4px;white-space:normal}
  .rv-ab{flex-wrap:wrap;height:auto;min-height:56px;padding:10px 16px;row-gap:8px}
}
/* compact: the Sidekick's form (owner 11947). One column, the rail under the finding, natural height: the Sidekick body scrolls. */
.rv-dp.compact{overflow:visible;min-height:auto;outline:none}
.compact .rv-rh{padding:14px 16px 12px}
.compact .l1{flex-wrap:wrap;row-gap:6px;white-space:normal}
.compact h2{font-size:18px;white-space:normal}
.compact .rv-cols{display:flex;flex-direction:column}
.compact .rv-fl{overflow:visible;padding:14px 16px}
.compact .rv-rail{overflow:visible;border-left:0;border-top:1px solid var(--line);padding:14px 16px}
.compact .rv-fx .row{flex-wrap:wrap}
.compact .rv-ev{flex-wrap:wrap;row-gap:4px;white-space:normal}.compact .rv-ev .nl{flex:none}
.compact .rv-ab{flex-wrap:wrap;height:auto;min-height:56px;padding:10px 16px;row-gap:8px}
</style>
