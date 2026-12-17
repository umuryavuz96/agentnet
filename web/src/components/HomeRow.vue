<script setup lang="ts">
// One agent row of the Home tree (pages/Home.vue, components/HomeTree.vue). Compact: one line, the same columns on every
// row (state, logo, name, the line it works on, a need, model, time, details). Detailed: the same first line at the
// same place, and under it what the card of the map shows: goal, chips, what it does now, plan progress, sign-ins,
// cost, time, tools, context, Open and Close. Every slot has a fixed height, so a status patch changes no row's size.
import { computed } from "vue";
import Icon from "../ui/Icon.vue";
import AgentMark from "../next/pagekit/AgentMark.vue";
import type { MarkState } from "../next/pagekit/agentMark";
import ProviderModel from "./ProviderModel.vue";
import TrailLine from "./TrailLine.vue";
import NeedSignIn from "./NeedSignIn.vue";
import RollText from "./RollText.vue";
import Logo from "../next/chat/Logos/Logo.vue";
import { net, windows, humanDoing, ctxView, pendingChecks, type AgentRow } from "../net";
import { useWaitingAsks } from "../mapHooks";
import { curJob, endedText, planCount, planLine } from "../plan";
import { short, trailView } from "../trailView";
import { isBypass, modeText } from "../permissionMode";
import { brk, crewState } from "../crewTree";
import { restWord } from "../cardline";
import { agentPhase } from "../agentPhase";
import { costText, marksOf, runText } from "../cardParts";
import { failedFor } from "../startFailed";
import { needChip as needChipOf, needIcon, needKey } from "../needs";
import { idleEpicMark, needsOwner, stateWordShown } from "../homeTree";
import { vFit } from "../next/pagekit/fitText";
import { can, finishLeft, freshView, runsNow } from "../next/agents/agent";
import { useDirectorLaunch } from "../ui/directorLaunch";
import { directorRowState, launchErrorLine } from "../ui/launchText";

const props = defineProps<{
  row: AgentRow | null; name: string; detailed: boolean; sel?: boolean; lead?: boolean;
  /** the goal of the group it sits in (grouped by goal): the goal text shows only when it holds another one */
  groupGoal?: number | null;
  /** folded: how many of its people under it need the owner (they show here while folded) */
  under?: number;
  /** the director's row: offers Resume or Start fresh when it is not running, the set-up when it never ran */
  dir?: boolean; hadRoot?: boolean; stopped?: boolean; last?: { dir: string | null; at: number } | null;
  /** Compact: the id of the hidden whole text (goal and step) that the tree row names as its description */
  descId?: string;
}>();
const emit = defineEmits<{ details: []; open: []; close: []; resume: []; fresh: [] }>();

const gone = computed(() => !!props.row && (props.row.life === "gone" || props.row.life === "failed"));
type St = "setup" | "notrunning" | "starting" | "stopping" | "closed" | "failed" | "working" | "idle" | "waiting" | "blocked";
const st = computed<St>(() => directorRowState(st0.value, !!props.dir, boot.value));
const st0 = computed<St>(() => {
  const r = props.row;
  if (!r) return props.hadRoot ? "notrunning" : "setup";
  const f = freshView(r); if (f) return f.st; // a fresh restart shows its phase, whatever the life of the row says
  if (props.dir && gone.value) return "notrunning";
  const phase = agentPhase(r);
  if (phase === "starting" || phase === "stopping" || phase === "failed" || phase === "closed") return phase;
  if (phase === "lost") return "closed"; // the look of an ended one; the word says Lost
  const s = crewState(r);
  return s === "working" || s === "waiting" || s === "blocked" ? s : "idle";
});
const WORD: Record<St, string> = { setup: "Not set up", notrunning: "Not running", starting: "Starting", stopping: "Stopping", closed: "Closed", failed: "Failed", working: "Working", idle: "Idle", waiting: "Needs you", blocked: "Blocked" };
const asleep = computed(() => st.value === "idle" && !!props.row?.asleepAt);
const word = computed(() => (!props.dir && props.row?.startFailed ? "Start failed" : null) ?? freshView(props.row)?.word ?? ((st.value === "working" && props.row?.waitingOn) || (asleep.value ? restWord(props.row!) : props.row && agentPhase(props.row) === "lost" ? "Lost" : WORD[st.value])));
const finish = computed(() => finishLeft(props.row, net.now));
const globe = computed<MarkState>(() => (st.value === "working" || st.value === "starting" ? "running" : st.value === "idle" || st.value === "waiting" || st.value === "blocked" ? "idle" : "stopped"));
const launch = useDirectorLaunch(); // one start state for every card: Resume and Start fresh turn off while the director boots
const boot = computed(() => !!props.dir && launch.busy.value && props.row?.life !== "live");
const offer = computed(() => !!props.dir && !!props.hadRoot && (!!props.stopped || gone.value || !props.row || boot.value));
const attention = computed(() => !!props.row && (needsOwner(props.row, pendingChecks.value) || startAsk.value));

// the line it works on: why it is blocked, else the plan step (with its number), else how the job ended, else what it does
const blockedOn = computed(() => props.row?.reported?.blockedOn ?? null);
const pl = computed(() => (props.row && st.value !== "notrunning" && !blockedOn.value ? planLine(props.row) : null));
const doing = computed(() => { const t = props.row ? humanDoing(props.row.doing) ?? "" : ""; return t && t.toLowerCase() !== word.value.toLowerCase() && t.toLowerCase() !== st.value ? t : ""; });
const ended = computed(() => { const p = pl.value; return p && !("no" in p) ? endedText(p, short(net.now - p.ended.closedAt!)) : ""; });
const line = computed<{ no?: string; text: string; bad?: boolean }>(() => {
  const fail = props.dir ? launchErrorLine(launch.error.value, boot.value) : null;
  if (fail) return fail;
  if (!props.row) return { text: props.hadRoot ? "The director ran before and is not running now." : "No director connected yet." };
  if (blockedOn.value) return { text: "Blocked: " + blockedOn.value, bad: true };
  const p = pl.value;
  if (p && "no" in p) return { no: String(p.no), text: p.text };
  if (p) return { text: ended.value };
  return { text: doing.value || word.value };
});
/** Detailed: what it does now, beside the chips, unless the first line already says it. */
const doingShown = computed(() => { const d = doing.value, t = line.value.text; return d && !d.startsWith(t) && !t.startsWith(d) ? d : ""; });
const lineTip = computed(() => (line.value.no ? `${line.value.no} ${line.value.text}` : line.value.text));
/** Detailed: the state word stands once on a row (homeTree.ts stateWordShown) */
const wordShown = computed(() => !!props.row && stateWordShown(line.value.text, word.value, trailView(props.row, check.value).mode));
const grew = computed(() => { const j = props.row ? curJob(props.row) : null; return !!j && !j.legacy && planCount(j).grew; });
const isLead = computed(() => props.lead ?? Object.values(net.agents).some((a) => a.boss === props.name && a.name !== props.name && a.life !== "gone"));
const winOpen = computed(() => (props.row?.window as { open?: boolean } | undefined)?.open === true);
const goalShown = computed(() => { const h = props.row?.held ?? []; return h.length && (h[0]!.goal !== props.groupGoal || h.length > 1) ? h : []; });
/** Detailed: the chip row shows only with something in it, so a wrapped step text has no empty line under it */
const chipsAny = computed(() => !!props.row && ((isLead.value && !props.dir) || (props.row.standing && !props.dir) || winOpen.value || grew.value || isBypass(props.row.permissionMode) || !!doingShown.value || wordShown.value));
const goalTip = computed(() => goalShown.value.map((g) => `G${g.goal} ${g.title}`).join("\n"));
/** the whole goal and step text for a screen reader, where Compact shows them shortened to one line */
const desc = computed(() => [goalTip.value.replace(/\n/g, ", "), lineTip.value].filter(Boolean).join(". "));

const ctxv = computed(() => ctxView(props.row));
const tok = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "k");
const marks = computed(() => marksOf(props.row?.recentTools));
const cost = computed(() => costText(props.row?.cost));
const sinceFail = computed(() => (props.row ? failedFor(props.row, net.now) : null)); // AGENT-1273 r3: a failed start counts from its failure
const since = computed(() => { const r = props.row, t0 = r?.spawnedAt; if (sinceFail.value != null) return sinceFail.value; return t0 ? (gone.value ? r.lifeSince : net.now) - t0 : null; });
const needs = computed(() => (props.row && props.row.life !== "gone" ? props.row.needs ?? [] : []));
const check = computed(() => (props.row ? pendingChecks.value.find((c) => c.agent === props.row!.name) ?? null : null));
const asks = useWaitingAsks();
/** AGENT-1322: the agent's CLI asks a question before it connects (permits.ts start): the chat card has its choices. */
const startAsk = computed(() => (props.row ? asks.value[props.row.name]?.start ?? false : false));
const needChip = computed(() => (needs.value.length ? needChipOf(needs.value) : check.value || startAsk.value ? "Question" : st.value === "waiting" ? "Needs you" : ""));

const idleMark = computed(() => { const i = props.row && !gone.value ? props.row.idle_epic : null; return i ? idleEpicMark(i, short(net.now - i.since)) : null; });
const folder = computed(() => props.last?.dir?.replace(/^\/Users\/[^/]+/, "~") ?? null);
const TIP = "Opens a Terminal window on the server Mac";
const btnOff = computed(() => gone.value || !windows.available || !!windows.busy);
const btnTip = computed(() => (gone.value ? "Agent is gone" : !windows.available ? `${TIP} (arrives with M8)` : TIP));
</script>

<template>
  <div :class="['hr', 's-' + st, { det: detailed, sel, att: attention, dim: (st === 'closed' || st === 'failed' || st === 'stopping') && !row?.startFailed }]" :data-s="st">
    <span class="hr-1">
      <span class="hr-st" :title="word" role="img" :aria-label="word">
        <Icon v-if="st === 'idle'" :name="asleep ? 'moon' : 'pause'" :size="12" :class="['hr-gl', { on: asleep }]" />
        <i v-else :class="['hr-spin', { turn: st === 'working' || st === 'waiting' || st === 'starting' }]" />
      </span>
      <span class="hr-av" aria-hidden="true"><AgentMark :name="name" :size="18" :state="globe" /></span>
      <b class="hr-nm" :title="name">{{ row ? brk(name) : hadRoot ? "Director" : "Set up your director" }}</b>
      <span class="hr-rl"><span v-if="dir" class="hr-chip role">Director</span></span>
      <span class="hr-goal" :title="goalTip || undefined"><template v-if="goalShown.length"><span class="num">G{{ goalShown[0]!.goal }}</span><span v-fit="{ text: goalShown[0]!.title, on: true, room: 'max' }" class="hr-gt" /><span v-if="goalShown.length > 1" class="num">+{{ goalShown.length - 1 }}</span></template></span>
      <span :class="['hr-ln', { bad: line.bad }]" :title="detailed && !line.bad ? undefined : lineTip"><span v-if="line.no" class="hr-no">{{ line.no }}</span><span v-fit="{ text: line.text, on: !detailed }" class="hr-tx" /></span>
      <span class="hr-need"><span v-if="idleMark" v-fit="{ text: idleMark.text, on: true, room: 'max' }" class="hr-chip warn hr-idle" :title="idleMark.tip" /><span v-if="offer && !detailed" class="hr-offer" @click.stop @keydown.stop>
          <button v-if="can(row, 'resume')" type="button" class="hr-btn first sm" :disabled="boot" :title="launch.error.value ?? undefined" @click="emit('resume')">{{ boot ? launch.word.value : "Resume director" }}</button>
          <button type="button" class="hr-btn sm" :disabled="boot" @click="emit('fresh')">Start fresh</button>
        </span><span v-else-if="needChip" class="hr-chip warn" :title="needs.map((n) => n.what).join(', ') || check?.question || (startAsk ? 'The agent waits at a question of its start. Open its chat.' : word)"><Icon :name="needIcon(needs)" v-if="needs.length" :size="11" />{{ needChip }}</span><span v-else-if="under" class="hr-chip warn" title="Fold open to see who">{{ under }} below need{{ under === 1 ? "s" : "" }} you</span></span>
      <span class="hr-md"><ProviderModel :row="row" /></span>
      <span class="hr-t num" :title="since != null ? `${sinceFail != null ? 'Failed' : 'Running for'} ${runText(since)}${sinceFail != null ? ' ago' : ''}` : undefined">{{ since != null ? short(since) : "" }}</span>
      <button v-if="row" type="button" class="hr-det" aria-label="Details" :title="`Details: ${name}`" @click.stop="emit('details')" @keydown.stop><Icon name="panel-right" :size="14" /></button>
      <span v-else class="hr-det" aria-hidden="true" />
    </span>
    <span v-if="descId && !detailed" :id="descId" hidden>{{ desc }}</span>

    <span v-if="detailed" class="hr-more">
      <template v-if="row">
        <span v-if="chipsAny" class="hr-r chips">
          <span v-if="isLead && !dir" class="hr-chip role">Lead</span>
          <span v-if="row.standing && !dir" class="hr-chip" title="Standing: not finished or put to sleep">Standing</span>
          <span v-if="winOpen" class="hr-chip on" title="Its Terminal window is open on the server Mac"><Icon name="square-terminal" :size="11" /> open</span>
          <span v-if="grew" class="hr-chip pend" title="The plan grew by more than half of the brief's steps">Scope grew</span>
          <span v-if="isBypass(row.permissionMode)" class="hr-chip bad" :title="modeText(row.permissionMode)">Bypass</span>
          <span class="hr-do">{{ doingShown }}</span>
          <span v-if="wordShown" class="hr-word">{{ word }}</span>
        </span>
        <TrailLine :row="row" class="hr-trail" />
        <div v-if="needs.length" class="hr-needs" @click.stop @keydown.stop><NeedSignIn v-for="n in needs" :key="needKey(n)" compact :agent="name" :live="row.life === 'live'" :runs="runsNow(row)" :need="n" @token="emit('details')" /></div>
        <span class="hr-r foot">
          <span class="hr-cost num"><RollText v-if="cost" :text="cost" /><template v-if="cost && since != null"> · </template>{{ since != null ? runText(since) : "" }}</span>
          <span class="hr-tools" aria-label="Tools it used"><template v-for="m in marks" :key="m.key"><Logo v-if="'logo' in m" :server="m.logo" :size="14" /><Icon v-else :name="m.icon" :size="14" /></template></span>
          <span v-if="ctxv" :class="['hr-ctx', { hi: ctxv.pct >= 80 }]" :title="`${tok(ctxv.tokens)} of ${tok(ctxv.window)} context used`">
            <span class="hr-bar"><i :style="{ transform: `scaleX(${Math.max(0.02, Math.min(1, ctxv.pct / 100))})` }" /></span>
            <span class="num">{{ Math.round(ctxv.pct) }}% of {{ tok(ctxv.window) }}</span>
          </span>
          <span v-if="finish" class="hr-fin num" title="The server finishes this agent when the time ends, or at once when its boss grades the job">{{ finish }}</span>
        </span>
      </template>
      <span v-else-if="hadRoot && folder" class="hr-r do" :title="last?.dir ?? undefined"><span class="num">{{ folder }}</span></span>
      <span class="hr-r acts" @click.stop @keydown.stop>
        <template v-if="offer">
          <button v-if="can(row, 'resume')" type="button" class="hr-btn first" :disabled="boot" :title="launch.error.value ?? undefined" @click="emit('resume')"><template v-if="boot">{{ launch.word.value }}</template><template v-else>Resume director <Icon name="arrow-up-right" :size="13" /></template></button>
          <button type="button" class="hr-btn" :disabled="boot" @click="emit('fresh')">Start fresh</button>
        </template>
        <template v-else-if="row">
          <button v-if="can(row, 'screen')" type="button" class="hr-btn" :disabled="btnOff" :title="btnTip" :aria-label="`Open ${name} in Terminal`" @click="emit('open')"><Icon name="square-terminal" :size="13" /> Open</button>
          <button v-if="can(row, 'screen')" type="button" class="hr-btn" :disabled="btnOff" :title="gone ? 'Agent is gone' : 'Closes its Terminal window; the agent keeps running'" :aria-label="`Close ${name} window`" @click="emit('close')"><Icon name="x" :size="13" /> Close</button>
        </template>
        <span v-else-if="!hadRoot" class="hr-btn first">Set up now <Icon name="arrow-up-right" :size="13" /></span>
      </span>
    </span>
  </div>
</template>

<style scoped>
/* one line: 34 px; the columns keep their width on every row, so the eye reads down a column */
.hr{--sc:var(--off);position:relative;display:grid;min-width:0;color:var(--ink);font-size:13px}
.hr[data-s="working"]{--sc:var(--on)}.hr[data-s="waiting"]{--sc:var(--warn)}.hr[data-s="blocked"]{--sc:var(--bad)}.hr[data-s="setup"]{--sc:var(--on)}
.hr-1{display:grid;grid-template-columns:14px 18px minmax(9ch,max-content) auto minmax(0,max-content) minmax(34px,1fr) auto 176px 40px 26px;align-items:center;column-gap:8px;height:34px;min-width:0}
.hr-st{display:grid;place-items:center;width:14px;height:14px}
.hr-spin{display:block;width:11px;height:11px;box-sizing:border-box;border-radius:50%;border:1.6px solid color-mix(in srgb,var(--sc) 30%,transparent);border-top-color:var(--sc)}
.hr-spin.turn{animation:hr-spin .9s linear infinite}
@keyframes hr-spin{to{transform:rotate(360deg)}}
.hr[data-s="blocked"] .hr-spin{border-color:var(--bad)}
.hr-gl{color:var(--muted)}.hr-gl.on{color:var(--on)}
.hr-av{display:grid;place-items:center;width:18px;height:18px}
.hr-nm{min-width:0;max-width:28ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;font-size:13px}
/* the goal is text on the row (the org chart has no goal level): one line, up to 60 characters, the whole goal on hover */
/* the goal title is shortened to 60 characters' room by v-fit (pagekit/fitText.ts), so nothing is clipped */
.hr-goal{display:flex;align-items:baseline;gap:4px;min-width:0;white-space:nowrap;color:var(--muted);font-size:12px}
.hr-goal:empty{margin-left:-8px}
.hr-goal .num{flex:none;font-size:11px}
.hr-gt{min-width:0;max-width:60ch;overflow:hidden;white-space:nowrap}
/* the line it works on: Compact shortens it to the room of the line (v-fit), Detailed shows all of it on more lines */
.hr-ln{display:flex;align-items:baseline;min-width:0;white-space:nowrap;color:color-mix(in srgb,var(--ink) 72%,var(--muted))}
.hr-tx{flex:1 1 0;min-width:0;overflow:hidden;white-space:nowrap}
.hr.det .hr-1{grid-template-rows:34px auto;height:auto;min-height:34px}
.hr.det .hr-ln{display:block;grid-column:6;grid-row:1 / span 2;align-self:start;padding:8px 0;line-height:18px;white-space:normal;overflow-wrap:anywhere}
.hr.det .hr-tx{display:inline;overflow:visible;white-space:normal}
.hr-ln.bad{color:var(--bad)}
.hr[data-s="waiting"] .hr-ln{color:var(--warn)}
.hr-no{flex:none;margin-right:6px;font:500 11.5px var(--mono);font-variant-numeric:tabular-nums;color:var(--muted)}
.hr-rl{display:flex}
.hr-rl:empty{margin-left:-8px}
.hr-need{display:flex;justify-content:flex-end;gap:6px;min-width:0;overflow:hidden}
.hr-idle{flex:0 1 auto;min-width:0;max-width:22ch;overflow:hidden}
.hr-md{min-width:0;overflow:hidden;font-size:12px;color:var(--muted);text-align:right}
.hr-t{font-size:11.5px;color:var(--muted);text-align:right}
.hr-chip{display:inline-flex;align-items:center;gap:3px;height:18px;padding:0 6px;border-radius:5px;font-weight:550;font-size:11px;line-height:18px;color:var(--muted);background:color-mix(in srgb,var(--ink) 7%,transparent);white-space:nowrap}
.hr-chip.warn{color:var(--warn);background:var(--warn-bg)}
.hr-chip.bad{color:var(--bad);background:var(--bad-bg)}
.hr-chip.pend{color:var(--pend);background:var(--pend-bg)}
.hr-chip.on{color:var(--on);background:var(--on-bg)}
.hr-chip.role{background:transparent;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--muted) 60%,transparent)}
/* the details button: 26 px, inside a 34 px line (6 px corners in an 8 px row: 8 - 0 border - 4 padding = 4, never under half: 6) */
.hr-det{display:grid;place-items:center;width:26px;height:26px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--muted);cursor:pointer;opacity:.7;transition:background-color .15s var(--ease),color .15s var(--ease),opacity .15s var(--ease)}
.hr-det:hover{background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink);opacity:1}
.hr-det:focus-visible{outline:2px solid var(--sel);outline-offset:1px;opacity:1}
/* idle and closed rows step back; a row that needs you never does */
.hr.dim .hr-1 > :not(.hr-det){opacity:.55}
.hr[data-s="idle"]:not(.sel):not(.att) :is(.hr-nm,.hr-ln){opacity:.8}

/* detailed: the first line stays where it is; the rest opens under the name column */
.hr-more{display:grid;gap:6px;padding:0 34px 10px 48px;min-width:0}
.hr-r{display:flex;align-items:center;gap:6px;min-width:0;min-height:18px;font-size:12px;line-height:18px}
.hr-r.chips{flex-wrap:nowrap;align-items:flex-start;overflow:hidden}
.hr-fin{flex:none;min-width:17ch;margin-left:auto;text-align:right;color:var(--pend);font-weight:550;font-variant-numeric:tabular-nums;white-space:nowrap}
.hr-word{flex:none;margin-left:auto;color:var(--sc);font-weight:600;white-space:nowrap}
.hr[data-s="idle"] .hr-word{color:var(--muted)}
.hr-r.do{display:block;height:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted)}
/* what it does now: all of it, on more lines when it is long (Detailed never cuts a text) */
.hr-do{flex:1;min-width:0;overflow-wrap:anywhere;color:var(--muted)}
.hr-trail{min-height:20px}
.hr-needs{--nb-r:4px;max-width:640px;display:grid;gap:8px;padding:8px 10px;border-radius:8px;background:color-mix(in srgb,var(--lock) 8%,transparent)}
.hr-r.foot{gap:12px;min-height:20px}
.hr-cost{flex:none;min-width:16ch;font-size:12px;color:var(--muted);white-space:pre}
.hr-tools{display:inline-flex;align-items:center;gap:6px;min-width:60px;color:var(--muted)}
.hr-ctx{display:inline-flex;align-items:center;gap:8px;margin-left:auto;color:var(--muted);font-size:11.5px;white-space:nowrap}
.hr-bar{position:relative;width:96px;height:4px;border-radius:2px;background:var(--track);overflow:hidden}
.hr-bar i{position:absolute;inset:0;background:var(--muted);transform-origin:0 50%;transition:transform .7s cubic-bezier(.23,1,.32,1)}
.hr-ctx.hi{color:var(--warn)}.hr-ctx.hi .hr-bar i{background:var(--warn)}
.hr-r.acts{gap:8px;min-height:28px}
/* a button in the row: 28 px, 6 px corners (the row's 8 px corner minus 2 px of air, not under half of 8) */
.hr-btn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border:0;border-radius:6px;background:color-mix(in srgb,var(--ink) 7%,transparent);color:var(--ink);font:550 12px/1 var(--body);white-space:nowrap;cursor:pointer;transition:background-color .15s var(--ease)}
.hr-btn:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 12%,transparent)}
.hr-btn.first{background:var(--ink);color:var(--bg)}
.hr-btn:disabled{opacity:.45;cursor:default}
.hr-btn:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
/* compact: a stopped director offers its two buttons in the need slot (24 px high in the 34 px line) */
.hr-offer{display:flex;gap:6px}
.hr-btn.sm{height:24px;padding:0 8px}
@media (prefers-reduced-motion:reduce){.hr-spin.turn{animation:none}.hr-bar i{transition:none}}
</style>
