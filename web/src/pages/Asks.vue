<script setup lang="ts">
/** Asks, in plain words. Three tiles are the tabs: what needs the owner's answer (questions agents asked, reports root has not
 *  answered, apps asking for access), what the owner asked that is still open, and what is done. List left, detail right (design
 *  file "Asks"). The detail says what every button does. Goals come from the asks ledger (SPEC-asks-ledger); questions and
 *  reports from the live stream. Row order and words: next/pagekit/asks.ts. */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import Skel from "../ui/Skel.vue";
import AgentRef from "../next/pagekit/AgentRef.vue";
import { api, toast } from "../ui/api";
import type { IconName } from "../ui/icons";
import { route } from "../router";
import { answerCheck, net, useAgentnet } from "../net";
import type { Check, Msg } from "../net";
import { markRead, waitingItems } from "../waiting";
import { decidePair, type PairReq } from "../pairs";
import { ASK_GROUPS, askRows, askText, counts, GOAL_LINE, rowSub, said, since, startGroup, stepsDone, tagTone, tileFoot, type AskGroup, type Goal, type GoalItem } from "../next/pagekit/asks";
import { listKeys } from "../next/pagekit/listKeys";
import { vMore } from "../next/pagekit/more";
import { openAgent, openChat } from "../next/pagekit/open";

const stop = useAgentnet(); onUnmounted(stop);
const goals = ref<Goal[] | null>(null), on = ref(true), err = ref(""), picked = ref(""), chosen = ref<AskGroup | null>(null);
const phoneDetail = ref(false), missing = ref(""), note = ref(""), now = ref(Date.now());
async function load() {
  try { const r = await api<{ on: boolean; goals: Goal[] }>("v1/panel/goals"); goals.value = r.goals; on.value = r.on; err.value = ""; }
  catch (e) { err.value = (e as Error).message; goals.value = goals.value ?? []; }
  now.value = Date.now();
}
const open = (key: string) => { picked.value = key; chosen.value = null; phoneDetail.value = true; };
let t: ReturnType<typeof setInterval> | undefined;
onMounted(() => { const q = Number(route.value.query.goal); if (q) open("g" + q); void load(); t = setInterval(load, 30_000); });
onUnmounted(() => clearInterval(t));
/** #/asks?check=<id> opens that question (the Mac app's notification click sets it, also while this page is open). */
watch(() => route.value.query.check, (c) => { const n = Number(c); if (n) open("c" + n); }, { immediate: true });
/** #/pair?code=<user code> (the app's "Approve on agentnet" link) opens that pairing request. */
watch(() => route.value.query.code, (c) => { if (c) open("p" + c.toUpperCase()); }, { immediate: true });

const clockNow = computed(() => Math.max(now.value, net.now));
const rows = computed(() => {
  const w = waitingItems.value;
  return askRows(w.flatMap((i) => i.check ?? []), w.flatMap((i) => i.msg ?? []), goals.value ?? [], w.flatMap((i) => i.pair ?? []));
});
const total = computed(() => counts(rows.value));
/** The tab on screen: the tile the owner tapped, else the group of the picked row, else what needs them. */
const tab = computed<AskGroup>(() => chosen.value ?? rows.value.find((r) => r.key === picked.value)?.group ?? startGroup(total.value));
const list = computed(() => rows.value.filter((r) => r.group === tab.value));
const cur = computed(() => list.value.find((r) => r.key === picked.value) ?? (phoneDetail.value && picked.value ? undefined : list.value[0]));
const show = (g: AskGroup) => { chosen.value = g; picked.value = ""; phoneDetail.value = false; };
const pick = (k: string) => { open(k); };
const det = ref<HTMLElement | null>(null);
watch(() => cur.value?.key, () => { missing.value = ""; note.value = ""; void nextTick(() => det.value?.scrollTo({ top: 0 })); });
const leave = () => { phoneDetail.value = false; picked.value = ""; };

const TILE: Record<AskGroup, { hue: number; icon: IconName; hint: string; none: string }> = {
  answer: { hue: 150, icon: "circle-check", hint: "Questions from agents, and reports waiting to be read.", none: "Nothing needs you right now." },
  agent: { hue: 40, icon: "hourglass", hint: "You asked for this. An agent is on it.", none: "Nothing is waiting on an agent." },
  done: { hue: 212, icon: "square-check", hint: "Finished. Nothing to do.", none: "Nothing is done yet." },
};
const tiles = computed(() => ASK_GROUPS.map((g) => ({ ...g, ...TILE[g.id], n: g.id !== "answer" && !goals.value ? "…" : total.value[g.id], foot: tileFoot(g.id, rows.value, g.id === tab.value, clockNow.value) })));

const known = (name: string) => Object.values(net.agents).some((a) => a.name === name);
/** The owner's own messages go to root, which runs the ledger; a voice turn is only named as voice. */
const toRoot = (g: Goal) => g.source !== "voice" && known("root");
async function copy(text: string) { try { await navigator.clipboard.writeText(text); toast("Copied"); } catch { toast("Could not copy"); } }

const pairBusy = ref(false);
async function decide(p: PairReq, op: "approve" | "deny") {
  if (pairBusy.value) return; pairBusy.value = true;
  const e = await decidePair(p.user_code, op); pairBusy.value = false;
  toast(e || (op === "approve" ? `${p.name} is signed in` : "Request denied")); if (!e) leave();
}
const left = (p: PairReq) => { const m = Math.max(0, Math.ceil((p.expires - clockNow.value) / 60000)); return m <= 1 ? "under a minute" : `${m} min`; };

const ITEM: Record<string, [IconName, string]> = { done: ["circle-check", "Done"], doing: ["loader", "In work"], open: ["circle", "No step yet"], dropped: ["minus", "Dropped"] };
const who = (i: GoalItem) => (i.agent ? `${i.agent}, step ${i.step_n}` : i.origin === "owner" ? "From your message" : "");

async function post(path: string, body: unknown, ok: string) {
  try { await api(path, { method: "POST", body }); toast(ok); await load(); } catch (e) { toast((e as Error).message); }
}
async function answer(c: Check, label: string) { const e = await answerCheck(c.id, label, note.value); note.value = ""; leave(); toast(e || "Answered"); }
const read = (m: Msg) => { if (m.id != null) markRead(m.id); leave(); };
const mark = (i: GoalItem, m: string) => post(`v1/panel/items/${i.id}/mark`, { mark: m }, m === "clear" ? "Mark removed" : "Root is told");
const sendMissing = (g: Goal) => { if (missing.value.trim()) void post(`v1/panel/goals/${g.id}/missing`, { text: missing.value }, "Added, root is told").then(() => { missing.value = ""; }); };
const heart = (g: Goal) => post(`v1/panel/goals/${g.id}/heart`, {}, "Saved as liked");
</script>

<template>
  <div class="sx ak" :class="{ det: phoneDetail && !!cur }">
    <div class="sx-top"><h1>Asks</h1></div>
    <div class="sx-hero" role="tablist" aria-label="Asks">
      <button v-for="x in tiles" :key="x.id" type="button" role="tab" class="sx-tile tab" :class="{ cur: tab === x.id }" :style="{ '--th': x.hue }" :aria-selected="tab === x.id" :title="x.hint" @click="show(x.id)">
        <span class="t"><Icon :name="x.icon" :size="14" />{{ x.short }}</span>
        <span class="n">{{ x.n }}</span>
        <span class="f"><span v-if="x.foot.state" class="sx-st" :class="x.foot.state">{{ x.foot.word }}</span><span v-if="x.foot.note" class="clip">{{ x.foot.note }}</span></span>
      </button>
    </div>
    <div v-if="err" class="sx-ban" role="alert"><Icon name="triangle-alert" :size="16" /><span class="grow">Could not load your requests: {{ err }}</span><button type="button" class="sx-b" @click="load">Try again</button></div>

    <div class="sx-split">
      <div v-more class="sx-card sx-fill list" role="listbox" :aria-label="TILE[tab].hint" @keydown="listKeys">
        <div v-if="!goals && !list.length" class="wait"><Skel :lines="3" /><Skel :lines="3" /></div>
        <template v-else>
          <button v-for="(r, i) in list" :key="r.key" type="button" role="option" class="sx-r pg-r tab" :class="{ cur: cur?.key === r.key }" :aria-selected="cur?.key === r.key" :tabindex="cur?.key === r.key || (!cur && i === 0) ? 0 : -1" @click="pick(r.key)">
            <span class="tx"><span class="k"><span class="ln">{{ r.line }}</span></span><span class="s">{{ rowSub(r, clockNow) }}</span></span>
            <span class="sx-v"><span class="stc" :class="tagTone(r.tag)">{{ r.tag }}</span></span>
          </button>
          <p v-if="!list.length" class="empty">
            <b>{{ TILE[tab].none }}</b>
            <span v-if="!on">Your own requests are not tracked here yet: the ledger is off on this server (it starts when owner-sources.json is set and AGENTNET_OWNER_ASKS=1).</span>
            <span v-else-if="tab !== 'done'">Your next Telegram or voice request shows up here within a minute.</span>
          </p>
        </template>
      </div>

      <section v-if="cur" ref="det" class="sx-det" aria-live="polite" aria-label="The picked ask">
        <button type="button" class="sx-b back" @click="phoneDetail = false"><Icon name="chevron-left" :size="14" />Back</button>
        <div class="hd"><span class="stc" :class="tagTone(cur.tag)">{{ cur.tag }}</span><span class="grow" /><span class="soft">{{ since(cur.at, clockNow) }}</span></div>

        <template v-if="cur.check">
          <div class="bub">{{ cur.check.question }}</div>
          <p v-if="cur.check.detail" class="body">{{ cur.check.detail }}</p>
          <div class="by"><AgentRef :name="cur.who" /> asks you</div>
          <input v-model="note" class="sx-in" type="text" placeholder="Add a note (optional)" aria-label="Note" />
          <div class="acts wrap"><button v-for="o in cur.check.options" :key="o.label" type="button" class="sx-b tall grow" :class="{ pri: o.tone === 'good', dng: o.tone === 'bad' }" @click="answer(cur.check!, o.label)">{{ o.label }}</button></div>
          <div class="acts"><button type="button" class="sx-b tall grow" @click="openAgent(cur.who)">Open {{ cur.who }}</button><button type="button" class="sx-b ico tall" aria-label="Copy text" title="Copy text" @click="copy(askText(cur))"><Icon name="copy" :size="14" /></button></div>
          <ul class="what" aria-label="What each button does">
            <li v-for="o in cur.check.options" :key="o.label"><b>{{ o.label }}</b> sends this answer to {{ cur.who }} and closes the question.</li>
            <li>Your note, if you write one, goes with the answer.</li>
          </ul>
        </template>

        <template v-else-if="cur.pair">
          <div class="bub">{{ cur.pair.name }} wants access to agentnet.</div>
          <p class="soft">Check that this code matches the one the app shows. It expires in {{ left(cur.pair) }}.</p>
          <p class="code" aria-label="Pairing code">{{ cur.pair.user_code }}</p>
          <div class="acts"><button type="button" class="sx-b pri tall grow" :disabled="pairBusy" @click="decide(cur.pair!, 'approve')"><Icon name="check" :size="14" />Approve</button><button type="button" class="sx-b dng tall" :disabled="pairBusy" @click="decide(cur.pair!, 'deny')">Deny</button></div>
          <ul class="what" aria-label="What each button does">
            <li><b>Approve</b> gives this app its own key with the same access as you. You can revoke it under Settings, Devices.</li>
            <li><b>Deny</b> refuses it. The app says it was denied.</li>
          </ul>
        </template>

        <template v-else-if="cur.msg">
          <div class="bub">{{ cur.line }}</div>
          <div class="by"><AgentRef :name="cur.who" /> reported to root, and root has not replied yet.</div>
          <div class="acts"><button type="button" class="sx-b pri tall grow" @click="read(cur.msg!)"><Icon name="check" :size="14" />Mark as read</button><button type="button" class="sx-b tall" @click="openAgent(cur.who)">Open {{ cur.who }}</button><button type="button" class="sx-b ico tall" aria-label="Copy text" title="Copy text" @click="copy(askText(cur))"><Icon name="copy" :size="14" /></button></div>
          <p class="body">{{ cur.msg.body }}</p>
          <ul class="what" aria-label="What each button does">
            <li><b>Mark as read</b> takes this report off the list on this device. Nothing is sent.</li>
            <li><b>Open {{ cur.who }}</b> shows that agent. Nothing is sent.</li>
          </ul>
        </template>

        <template v-else-if="cur.goal">
          <div class="bub">{{ cur.goal.text }}</div>
          <div class="by"><template v-if="toRoot(cur.goal)">You asked <AgentRef name="root" /></template><template v-else>You asked by {{ cur.goal.source }}</template></div>
          <div class="acts"><button v-if="known('root')" type="button" class="sx-b pri tall grow" @click="openChat('root')">Open the chat</button><button type="button" class="sx-b ico tall" aria-label="Copy text" title="Copy text" @click="copy(askText(cur))"><Icon name="copy" :size="14" /></button></div>
          <p class="soft" :class="{ bad: cur.goal.status === 'stuck' }">{{ GOAL_LINE[cur.goal.status] }}<template v-if="cur.goal.drop_reason"> {{ cur.goal.drop_reason }}</template></p>
          <div class="by"><span>{{ said(cur.goal) }} · {{ stepsDone(cur.goal) }}</span><template v-if="cur.goal.links.length"><span>· worked on by</span><AgentRef v-for="a in [...new Set(cur.goal.links.map((l) => l.agent))]" :key="a" :name="a" /></template></div>
          <div v-if="cur.goal.coverage.length" class="cov" role="note"><Icon name="triangle-alert" :size="15" /><span>No step covers: <b v-for="(w, i) in cur.goal.coverage" :key="w">{{ i ? ", " : "" }}"{{ w }}"</b>. Root was told.</span></div>
          <div class="lbl">Steps</div>
          <ul class="steps" aria-label="Steps">
            <li v-for="i in cur.goal.items" :key="i.id" :class="i.status">
              <Icon class="si" :name="ITEM[i.status]?.[0] ?? 'circle'" :size="15" :label="ITEM[i.status]?.[1]" />
              <div class="ib">
                <span class="itx">{{ i.text }}</span>
                <span class="soft">{{ who(i) }}<template v-if="i.mark"> · you marked it {{ i.mark === "unwanted" ? "not wanted" : i.mark }}</template><template v-if="i.drop_reason"> · {{ i.drop_reason }}</template></span>
                <code v-if="i.proof" class="pf">{{ i.proof }}</code>
                <span v-if="(!i.mark && i.status !== 'dropped') || (i.mark && i.mark !== 'missing')" class="ia">
                  <template v-if="!i.mark"><button type="button" class="sx-b" @click="mark(i, 'wrong')">Wrong</button><button type="button" class="sx-b" @click="mark(i, 'unwanted')">Not wanted</button></template>
                  <button v-else type="button" class="sx-b" @click="mark(i, 'clear')">Undo</button>
                </span>
              </div>
            </li>
            <li v-if="!cur.goal.items.length" class="soft">No steps yet: no agent has picked this up.</li>
          </ul>
          <form class="acts" @submit.prevent="sendMissing(cur.goal)">
            <input v-model="missing" class="sx-in" type="text" maxlength="200" placeholder="Something missing? Say what" aria-label="What is missing" />
            <button type="submit" class="sx-b tall" :disabled="!missing.trim()"><Icon name="plus" :size="14" />Add</button>
          </form>
          <button type="button" class="sx-b tall" :class="{ pri: cur.goal.note?.includes('♥') }" :aria-pressed="!!cur.goal.note?.includes('♥')" @click="heart(cur.goal)"><Icon name="sparkles" :size="14" />{{ cur.goal.note?.includes("♥") ? "Liked" : "I like this work" }}</button>
          <ul class="what" aria-label="What each button does">
            <li><b>Wrong</b> tells root this step is not right.</li>
            <li><b>Not wanted</b> tells root to drop this step.</li>
            <li><b>Add</b> tells root what is missing from this request.</li>
            <li><b>I like this work</b> saves a thumbs-up on this request.</li>
          </ul>
          <p v-if="cur.goal.note" class="soft">{{ cur.goal.note }}</p>
        </template>
      </section>
      <section v-else class="sx-det"><p class="soft">{{ goals ? "Nothing to show here." : "Loading your requests…" }}</p></section>
    </div>
    <p class="sx-foot">Questions agents have for you, and what you asked them to do. {{ TILE[tab].hint }}</p>
  </div>
</template>

<style scoped>
/* the lower fade shows only while the list has more below */
.sx-tile{font-family:var(--an-sans)}
.sx-tile .f .clip{min-width:0}
.list .sx-r{width:100%;font-family:var(--an-sans);content-visibility:auto;contain-intrinsic-size:auto 55px}
.list .sx-r:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
.wait{display:grid;gap:20px;padding:16px}
.empty{display:grid;gap:6px;margin:0;padding:32px 16px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}.empty b{font:var(--an-font-sx-kb);color:var(--an-ink)}
.sx-det p{margin:0}
.hd,.acts,.by{display:flex;align-items:center;gap:8px;min-width:0}
.acts{margin:0}.acts.wrap{flex-wrap:wrap}
.by{flex-wrap:wrap;gap:6px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.soft{font:var(--an-font-sx-sub);color:var(--an-sx-soft);overflow-wrap:anywhere}
.soft.bad{color:var(--an-bad)}
.bub{padding:9px 12px 10px;border-radius:var(--an-radius-card);font:var(--an-font-body);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--an-glass-sheen),var(--an-glass-fill);box-shadow:var(--an-glass-edge)}
.body{font:var(--an-font-reading);white-space:pre-wrap;overflow-wrap:anywhere}
.sx-b.tall{height:32px}
.sx-b.ico.tall{width:32px}
.sx-in{flex:1 0 auto}
.acts .sx-in{flex:1}
.code{font:var(--an-font-title);font-family:var(--an-mono);letter-spacing:.08em}
.cov{display:flex;gap:8px;align-items:flex-start;padding:10px 12px;border-radius:var(--an-radius-small);font:var(--an-font-sx-v);background:color-mix(in srgb,var(--an-pend) 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-pend) 30%,transparent)}.cov .icon{color:var(--an-pend)}
.steps{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
.steps li{display:flex;gap:8px;align-items:flex-start;min-width:0}
.steps .si{margin-top:1px;color:var(--an-muted)}.steps li.done .si{color:var(--an-on)}
.steps li.dropped .itx{text-decoration:line-through;color:var(--an-muted)}
.ib{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.itx{font:var(--an-font-sx-v);overflow-wrap:anywhere}
.pf{font:var(--an-font-chip);line-height:1.5;color:var(--an-sx-soft2);overflow-wrap:anywhere}
.ia{display:flex;flex-wrap:wrap;gap:6px;margin-top:3px}
.what{display:grid;gap:4px;margin:0;padding:10px 12px;list-style:none;border-radius:var(--an-radius-small);background:var(--an-sx-fill);font:var(--an-font-sx-sub);color:var(--an-sx-soft)}.what b{color:var(--an-ink)}
.sx-foot{margin:0}
.back{display:none}
.sx-b:focus-visible,.sx-tile:focus-visible,.sx-in:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
@media (max-width:760px){
  .list .k .clip{white-space:normal;overflow-wrap:anywhere}
  .sx-hero{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
  .sx-tile{padding:10px;gap:6px}.sx-tile .t{flex-direction:column;align-items:flex-start;gap:6px;min-height:58px}.sx-tile .f{display:none}
  .sx-split>.sx-det{display:none}
  .sx.det .sx-hero,.sx.det .sx-foot,.sx.det .list{display:none}
  .sx.det .sx-split>.sx-det{display:flex;max-height:none}
  .sx-det{overflow:visible}
  .back{display:inline-flex;align-self:flex-start}
  .sx-b.tall,.sx-b.ico.tall{height:44px}.sx-b.ico.tall{width:44px}.sx-in{min-height:44px}
}
.ln{min-width:0;overflow-wrap:anywhere}
</style>
