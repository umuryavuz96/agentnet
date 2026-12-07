<script setup lang="ts">
// Reviews (design file ReviewCenter, boards 1 to 3): the pull request reviews agents prepared, waiting for the owner. The queue is on
// the left, risk first then oldest; one review is always open on the right and the next opens by itself after each decision.
// The verdict button holds (8 s, 15 s for high risk) and can be undone; then the owning agent gets the final answer and posts it.
// A review with its agent stays listed until the agent's result (src/net/works/reviews.ts); this page reads and asks.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import { api, toast } from "../ui/api";
import "../reviews/reviews.css";
import DetailPane from "../reviews/DetailPane.vue";
import { act, loadDetail, loadQueue, reviews, startReviews } from "../reviews/store";
import { ageText, holdView, modelFamily, modelLabel, nextAfter, onTab, oldIsLate, paneId, RISK_LABEL, signedAdd, signedDel, TABS, tabCount, VERDICT_LABEL, visible, waitingOwner, withAgent, type ReviewCard, type Tab } from "../reviews/model";

const tab = ref<Tab>("all"), openId = ref<number | null>(null), help = ref(false), todayOpen = ref<boolean | null>(null);
const q = computed(() => reviews.queue), items = computed(() => visible(q.value));
const list = computed(() => items.value.filter((c) => onTab(c, tab.value)));
// openId stays null while only a review with its agent is shown, so the next review that can open still opens by itself
const shownId = computed(() => paneId(items.value, openId.value));
const card = computed(() => items.value.find((c) => c.id === shownId.value) ?? null);
const detail = computed(() => (shownId.value !== null ? reviews.details[shownId.value] ?? null : null));
const held = computed(() => (q.value?.items ?? []).filter((c) => c.hold).sort((a, b) => b.hold!.until - b.hold!.ms - (a.hold!.until - a.hold!.ms)));
const today = computed(() => q.value?.today ?? []);
// Decided today: until the owner clicks, the list is open only when no review waits
const todayShown = computed(() => todayOpen.value ?? !items.value.length);

let stop: (() => void) | null = null, undoneTimer: ReturnType<typeof setTimeout> | undefined;
onMounted(() => { stop = startReviews(); addEventListener("keydown", onKey); });
onBeforeUnmount(() => { stop?.(); removeEventListener("keydown", onKey); clearTimeout(undoneTimer); });

// One review is always open: the first that can open when none is, or when the open one left the queue.
watch([items, openId], () => {
  if (!items.value.length) { openId.value = null; return; }
  if (openId.value === null || !items.value.some((c) => c.id === openId.value)) openId.value = nextAfter(items.value, -1);
}, { immediate: true });
watch(shownId, (id) => { if (id !== null) void loadDetail(id); }, { immediate: true });
// the queue moved (a work event or the poll): the open review is read again so its findings stay current
watch(() => q.value, () => { if (shownId.value !== null) void loadDetail(shownId.value); });

const done = (id: number) => { openId.value = nextAfter(items.value, id); };
const canSkip = computed(() => openId.value !== null && nextAfter(items.value, openId.value) !== null);

// ---- header ----
const progress = computed(() => { const n = q.value; return n && n.total ? Math.round((n.reviewedToday / n.total) * 100) : 0; });
const oldestMs = computed(() => (q.value?.oldestAt ? reviews.now - q.value.oldestAt : null));
const pill = computed(() => {
  const h = held.value[0];
  if (h?.hold) { const v = holdView(h.hold, reviews.now); return { kind: "hold" as const, card: h, secs: v.secs, frac: v.frac }; }
  if (reviews.undone && reviews.now - reviews.undone.at < 6000) return { kind: "undone" as const, title: reviews.undone.title };
  const t = today.value[0];
  if (t) return { kind: t.decision === "posted" ? "posted" as const : "back" as const, t };
  return null;
});
const verdictOf = (event: string | null) => (event === "APPROVE" ? "Approve" : event === "REQUEST_CHANGES" ? "Request changes" : event === "COMMENT" ? "Comment" : "");
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
const evOf = (c: ReviewCard) => (reviews.details[c.id]?.state.hold?.event ? verdictOf(reviews.details[c.id]!.state.hold!.event) : "");

async function undo() {
  const h = held.value[0]; if (!h) return;
  if (await act(h.id, "/undo")) { reviews.undone = { title: h.title, at: Date.now() }; await loadQueue(); openId.value = h.id; clearTimeout(undoneTimer); undoneTimer = setTimeout(() => { reviews.now = Date.now(); }, 6100); }
}
function onKey(e: KeyboardEvent) {
  if ((e.target as HTMLElement | null)?.closest("input,textarea,select") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key.toLowerCase() === "z" && held.value.length) { e.preventDefault(); void undo(); }
  else if (e.key === "Escape") help.value = false;
}
const posting = (id: number) => items.value.find((c) => c.id === id);
void api; void toast; void loadQueue; void posting;
</script>

<template>
  <div class="sx fp rv" :aria-label="`Reviews, ${waitingOwner(q).length} waiting`">
    <div class="rv-top">
      <h1>Reviews</h1>
      <div v-if="q" class="rv-prog"><span class="bar"><b :style="{ width: progress + '%' }" /></span><span><strong>{{ q.reviewedToday }}</strong> of {{ q.total }} reviewed today</span><template v-if="oldestMs !== null"><i class="sep" /><span>oldest <span :class="{ old: oldIsLate(oldestMs) }">{{ ageText(oldestMs) }}</span></span></template></div>
      <span class="grow" />
      <div v-if="pill" class="rv-hold" :class="{ done: pill.kind === 'posted', rej: pill.kind === 'back' }" role="status" aria-live="polite">
        <template v-if="pill.kind === 'hold'">
          <svg class="ring" viewBox="0 0 20 20" aria-hidden="true"><circle class="t" cx="10" cy="10" r="7.5" /><circle class="v" cx="10" cy="10" r="7.5" stroke-dasharray="47.1" :stroke-dashoffset="47.1 * (1 - pill.frac)" /></svg>
          <span>Sending <span class="rv-grf"><Icon name="git-pull-request" :size="12" />{{ pill.card.repo }}<i>#{{ pill.card.number }}</i></span> <span class="m">· {{ evOf(pill.card) }}{{ evOf(pill.card) ? " · " : "" }}in {{ pill.secs }} s</span></span>
          <button type="button" class="rv-btn" @click="undo"><Icon name="rotate-ccw" :size="13" />Undo<span class="rv-kc">Z</span></button>
        </template>
        <template v-else-if="pill.kind === 'undone'"><Icon name="rotate-ccw" :size="14" /><span>Undone <span class="m">· nothing sent · back in the queue</span></span></template>
        <template v-else-if="pill.kind === 'posted'"><Icon name="circle-check" :size="14" /><span>Posted <span class="rv-grf"><Icon name="git-pull-request" :size="12" />{{ pill.t.repo }}<i>#{{ pill.t.number }}</i></span> <span class="m">· {{ verdictOf(pill.t.event) }} · {{ clock(pill.t.at) }}</span></span><a v-if="pill.t.url" class="rv-btn nk" :href="pill.t.url" target="_blank" rel="noopener noreferrer"><Icon name="arrow-up-right" :size="13" />View</a></template>
        <template v-else-if="pill.kind === 'back'"><Icon name="x" :size="14" /><span>Sent back <span class="m">· {{ pill.t.reason }}</span></span></template>
      </div>
    </div>

    <p v-if="!q && !reviews.error" class="rv-load">Loading reviews…</p>
    <div v-else-if="!q" class="rv-err" role="alert"><Icon name="triangle-alert" :size="15" /><span>Could not load the reviews: {{ reviews.error }}</span><button type="button" class="rv-btn nk" @click="loadQueue()">Retry</button></div>
    <div v-else class="rv-body">
      <section class="rv-pane" aria-label="Review queue">
        <div class="rv-qh">
          <div class="rv-tabs" role="tablist" aria-label="Filter">
            <button v-for="t in TABS" :key="t.id" type="button" role="tab" :aria-selected="tab === t.id" :class="{ cur: tab === t.id }" @click="tab = t.id">{{ t.label }}<i :class="{ b: t.id === 'high' && tabCount(q, t.id) > 0, p: t.id === 'unsure' && tabCount(q, t.id) > 0 }">{{ tabCount(q, t.id) }}</i></button>
          </div>
          <div class="rv-sort"><Icon name="sliders" :size="13" /><span>Risk first, then oldest</span><span class="grow" /><span>Next opens by itself</span></div>
        </div>
        <ul class="rv-list" aria-label="Reviews waiting">
          <li v-for="c in list" :key="c.id">
            <button type="button" class="rv-row" :class="{ cur: c.id === shownId, dim: c.skipped, prep: !!c.preparing }" :aria-current="c.id === shownId ? 'true' : undefined" :disabled="!!c.preparing" @click="openId = c.id">
              <span class="l1"><span class="rp"><Icon name="git-pull-request" :size="12" /><b>{{ c.repo ?? "pull request" }}</b>{{ c.number ? " #" + c.number : "" }}</span><span v-if="c.skipped">· skipped</span><span class="age" :class="{ o: oldIsLate(reviews.now - c.createdAt) }">{{ ageText(reviews.now - c.createdAt) }}</span></span>
              <span class="ttl">{{ c.title }}</span>
              <span v-if="c.preparing" class="l3"><Icon name="loader" :size="13" class="spin" /><span class="agentn">{{ c.agent }}</span><span>{{ c.preparing }}</span></span>
              <span v-else-if="withAgent(c)" class="l3"><Icon name="clock" :size="13" />With {{ c.agent }} · waiting for its result</span>
              <span v-else class="l3">
                <span v-if="c.dryRun" class="rv-chip warn">Dry run</span>
                <span class="rv-chip" :class="c.risk === 'high' ? 'bad' : c.risk === 'medium' ? 'warn' : ''">{{ RISK_LABEL[c.risk] }}</span>
                <span v-if="c.unsure" class="rv-sure u"><Icon name="circle-question" :size="13" />Unsure</span>
                <span v-if="c.author" class="au">{{ c.author }}</span>
                <span v-if="c.add !== null" class="rv-sz"><span class="a">{{ signedAdd(c.add) }}</span><span class="d">{{ signedDel(c.del) }}</span></span>
                <span class="grow" /><span class="mdl"><span class="fam" :data-fam="modelFamily(c.model)" />{{ modelLabel(c.model) }}</span>
              </span>
            </button>
          </li>
          <li v-if="!list.length && items.length" class="rv-empty">Nothing on this tab.</li>
          <li v-if="!items.length" class="rv-caught">
            <span class="ic"><Icon name="check" :size="22" /></span><b>All caught up</b>
            <span class="m">{{ q.reviewedToday }} of {{ q.total }} reviewed today. New reviews from your agents show up here.</span>
          </li>
        </ul>
        <div v-if="today.length" class="rv-today">
          <button type="button" class="hd" :aria-expanded="todayShown" @click="todayOpen = !todayShown"><Icon :name="todayShown ? 'chevron-down' : 'chevron-right'" :size="13" />Decided today<i>{{ today.length }}</i></button>
          <ul v-if="todayShown">
            <li v-for="t in today" :key="t.id"><Icon :name="t.decision === 'posted' ? 'check' : 'rotate-ccw'" :size="13" /><span class="c2"><span class="rv-grf" :title="`${t.repo} #${t.number}`"><Icon name="git-pull-request" :size="12" /><span class="rn">{{ t.repo }}</span><i>#{{ t.number }}</i></span><span class="w">{{ t.decision === "posted" ? verdictOf(t.event) : `Sent back · ${t.reason}` }}</span></span><a v-if="t.url" :href="t.url" target="_blank" rel="noopener noreferrer" class="lk">View</a><span class="tm">{{ clock(t.at) }}</span></li>
          </ul>
        </div>
        <div class="rv-qf"><span class="dot">●</span>Live: agents add reviews as they finish</div>
      </section>

      <DetailPane v-if="card && detail" :id="card.id" :key="card.id" :card="card" :detail="detail" :can-skip="canSkip" :now="reviews.now" :hold-after="0" @done="done" @help="help = true" />
      <section v-else class="rv-pane rv-blank" aria-label="No review open">
        <template v-if="!items.length"><span class="ic"><Icon name="check" :size="26" /></span><b>All caught up</b><span class="m">{{ q.reviewedToday }} of {{ q.total }} reviewed today{{ q.reviewedToday ? ": " + today.filter((t) => t.decision === "posted").length + " posted, " + today.filter((t) => t.decision !== "posted").length + " sent back" : "" }}. New reviews come here.</span></template>
        <template v-else><span class="m">{{ items.every((c) => c.preparing) ? "Your agents still prepare these reviews." : "Opening the first review…" }}</span></template>
      </section>
    </div>

    <div v-if="help" class="rv-help" role="dialog" aria-label="Keys" @click.self="help = false">
      <div class="box">
        <h3>Keys</h3>
        <dl>
          <template v-for="[k, w] in [['P', 'Send your verdict (held, then Undo with Z)'], ['Z', 'Undo, inside the hold'], ['E', 'Edit the focused finding'], ['D', 'Drop the focused finding'], ['N', 'Add a finding'], ['R', 'Reject, then 1 to 5 for the reason'], ['S', 'Skip'], ['J / K', 'Next / previous finding'], ['1 2 3', VERDICT_LABEL.comment + ' / ' + VERDICT_LABEL.changes + ' / ' + VERDICT_LABEL.approve], ['⌘↵', 'Save an edit'], ['Esc', 'Cancel']]" :key="k"><dt class="rv-kc">{{ k }}</dt><dd>{{ w }}</dd></template>
        </dl>
        <button type="button" class="rv-btn nk" @click="help = false">Close<span class="rv-kc">Esc</span></button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rv{gap:12px}
.rv-top{display:flex;align-items:center;gap:16px;flex:none;min-width:0;height:40px;margin:0 0 -4px}
.rv-top h1{margin:0;font:700 26px/1.1 var(--body);letter-spacing:-.26px;white-space:nowrap}
.grow{flex:1;min-width:0}
.rv-prog{display:flex;align-items:center;gap:10px;font-size:14px;color:var(--muted);white-space:nowrap}
.rv-prog .bar{width:168px;height:6px;border-radius:999px;background:var(--track);overflow:hidden}
.rv-prog .bar b{display:block;height:100%;border-radius:999px;background:var(--sel);transition:width .3s var(--ease)}
.rv-prog strong{color:var(--ink);font:600 14px var(--mono)}.rv-prog .old{color:var(--pend)}
.rv-prog .sep{width:3px;height:3px;border-radius:50%;background:color-mix(in srgb,var(--ink) 30%,transparent)}
.rv-hold{display:flex;align-items:center;gap:10px;height:40px;padding:0 6px 0 14px;border-radius:999px;background:color-mix(in srgb,var(--sel) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--sel) 35%,transparent);font-size:13.5px;white-space:nowrap}
.rv-hold .ring{width:18px;height:18px;flex:none}.rv-hold .ring circle{fill:none;stroke-width:3}
.rv-hold .ring .t{stroke:color-mix(in srgb,var(--sel) 25%,transparent)}.rv-hold .ring .v{stroke:var(--sel);stroke-linecap:round;transform:rotate(-90deg);transform-origin:center;transition:stroke-dashoffset .25s linear}
.rv-hold .m{color:var(--muted)}
.rv-hold.done{background:color-mix(in srgb,var(--on) 10%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--on) 32%,transparent);padding-right:8px}.rv-hold.done>svg{color:var(--on)}
.rv-hold.rej{background:color-mix(in srgb,var(--bad) 10%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--bad) 30%,transparent);padding-right:14px}.rv-hold.rej>svg{color:var(--bad)}
/* a button at the right end: 4 px as above and below it (40 high holds 32), so the two pills share one corner centre */
.rv-hold:has(>.rv-btn:last-child){padding-right:4px}
.rv-load{margin:0;color:var(--muted)}
.rv-err{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:10px;background:var(--bad-bg);color:var(--bad);font-weight:600}
.rv-body{flex:1;min-height:0;display:grid;grid-template-columns:448px minmax(0,1fr);gap:16px}
.rv-pane{min-height:0;display:flex;flex-direction:column;background:var(--panel);border-radius:14px;box-shadow:inset 0 0 0 1px var(--line);overflow:hidden;position:relative}
.rv-qh{flex:none;display:flex;flex-direction:column;gap:10px;padding:14px 14px 10px}
.rv-tabs{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:2px;height:36px;padding:3px;border-radius:7px;background:var(--track)}
.rv-tabs button{border:0;background:none;border-radius:4px;display:flex;align-items:center;justify-content:center;gap:6px;font:600 13px var(--body);color:var(--muted);white-space:nowrap;cursor:pointer}
.rv-tabs button.cur{background:var(--panel);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.25)}
.rv-tabs button:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.rv-tabs i{font:600 11px/18px var(--mono);font-style:normal;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--ink) 9%,transparent)}
.rv-tabs i.b{color:var(--bad);background:color-mix(in srgb,var(--bad) 15%,transparent)}.rv-tabs i.p{color:var(--pend);background:color-mix(in srgb,var(--pend) 15%,transparent)}
.rv-sort{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--muted);padding:0 4px;white-space:nowrap}
.rv-list{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;margin:0;padding:0 8px 8px;list-style:none;display:flex;flex-direction:column;gap:2px}
.rv-row{position:relative;width:100%;display:flex;flex-direction:column;gap:6px;padding:11px 12px 12px;border:0;border-radius:7px;background:none;color:var(--ink);text-align:left;font:inherit;cursor:pointer}
.rv-row:hover:not(.cur){background:color-mix(in srgb,var(--ink) 4%,transparent)}
.rv-row.cur{background:color-mix(in srgb,var(--ink) 8%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 12%,transparent)}
.rv-row.cur::before{content:"";position:absolute;left:-8px;top:12px;bottom:12px;width:3px;border-radius:0 3px 3px 0;background:var(--sel)}
.rv-row.dim{opacity:.62}.rv-row.prep{cursor:default;background:color-mix(in srgb,var(--sel) 9%,transparent)}
.l1{display:flex;align-items:center;gap:8px;font:500 12px var(--mono);color:var(--muted);white-space:nowrap}
.rp{display:inline-flex;align-items:center;gap:6px}.rp b{font-weight:600;color:var(--ink)}
.age{margin-left:auto}.age.o{color:var(--pend)}
.ttl{font-weight:600;font-size:14.5px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.l3{display:flex;align-items:center;gap:8px;font-size:12.5px;color:var(--muted);white-space:nowrap;min-width:0}
.l3 .au{overflow:hidden;text-overflow:ellipsis}
.rv-sure{display:inline-flex;align-items:center;gap:4px;font:600 12px var(--body);color:var(--muted)}.rv-sure.u{color:var(--pend)}
.mdl{display:inline-flex;align-items:center;gap:5px;font:500 12px var(--mono);color:var(--muted)}
.fam{width:9px;height:9px;border-radius:50%;background:var(--muted)}
.fam[data-fam=opus]{background:#5da0eb}.fam[data-fam=sonnet]{background:#ad8be7}.fam[data-fam=haiku]{background:#1fafa5}.fam[data-fam=fable]{background:#cd9117}
.spin{animation:rvspin 1s linear infinite}@keyframes rvspin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}.rv-prog .bar b,.rv-hold .ring .v{transition:none}}
.rv-empty{padding:18px 12px;color:var(--muted);font-size:13px}
.rv-caught,.rv-blank{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;color:var(--muted)}
.rv-caught{padding:40px 20px}.rv-blank{flex:1;justify-content:center}
.rv-caught .ic,.rv-blank .ic{display:grid;place-items:center;width:48px;height:48px;border-radius:12px;color:var(--on);background:color-mix(in srgb,var(--on) 12%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--on) 35%,transparent)}
.rv-caught b,.rv-blank b{color:var(--ink);font:600 17px var(--body)}
.rv-today{flex:none;border-top:1px solid var(--line);padding:6px 8px;max-height:40%;overflow:auto}
.rv-today .hd{display:flex;align-items:center;gap:6px;width:100%;height:30px;padding:0 8px;border:0;border-radius:6px;background:none;color:var(--muted);font:600 12.5px var(--body);cursor:pointer}
.rv-today .hd i{font:600 11px/18px var(--mono);font-style:normal;padding:0 6px;border-radius:999px;background:color-mix(in srgb,var(--ink) 9%,transparent)}
.rv-today ul{margin:0;padding:0;list-style:none}.rv-today li{display:grid;grid-template-columns:13px minmax(0,1fr) auto auto;align-items:center;column-gap:8px;min-height:32px;padding:4px 8px;font-size:12.5px;color:var(--muted)}
.rv-today .c2{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}.rv-today .rn{min-width:0;overflow:hidden;text-overflow:ellipsis;line-height:16px}.rv-today .rv-grf i{flex:none}
.rv-today .w{color:var(--ink);overflow-wrap:anywhere}.rv-today .lk{color:var(--sel);text-decoration:none;font-weight:600}.rv-today .tm{grid-column:4;font:12px var(--mono)}
.rv-qf{flex:none;display:flex;align-items:center;gap:8px;height:40px;padding:0 18px;border-top:1px solid var(--line);font-size:12.5px;color:var(--muted);white-space:nowrap}.rv-qf .dot{color:var(--on)}
.rv-help{position:fixed;inset:0;z-index:80;display:grid;place-items:center;background:rgba(0,0,0,.45)}
.rv-help .box{display:flex;flex-direction:column;gap:14px;width:420px;padding:20px 22px;border-radius:14px;background:var(--panel);box-shadow:0 0 0 1px var(--line),0 20px 50px rgba(0,0,0,.5)}
.rv-help h3{margin:0;font:650 17px var(--body)}.rv-help dl{margin:0;display:grid;grid-template-columns:64px 1fr;gap:8px 12px;align-items:center;font-size:13.5px}.rv-help dd{margin:0}
.rv-help .rv-kc{justify-self:start}
.rv-help .rv-btn{align-self:flex-end}
</style>
