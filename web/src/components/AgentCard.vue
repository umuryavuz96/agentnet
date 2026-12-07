<script setup lang="ts">
// The one agent card: the 2D map, the Cards view and the director (running, not running, first set-up) all draw this.
// Anatomy: the agent's dotted globe, whose motion is the state (an amber or red edge when it needs you or is blocked);
// name, chips, state ring and details button in one top row; the model and the context figure under it; the line it works on; plan progress; the context window
// as a fill along the card's bottom edge. A working card carries a soft wash of its colour. A state change cross-fades the wash
// and the globe's edge, sweeps one band of light up the card and cross-fades the ring. Nothing changes size on a state, selection or hover change:
// every effect is a layer whose transform or opacity moves.
// Hover: every part reads one class (`hot`) and one token pair (--hv-d, --hv-e), so they start and end on the same frame.
import { computed, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import TrailLine from "./TrailLine.vue";
import { agentSlot, hueForSlot } from "./chat/agentHue";
import Globe from "../next/pagekit/Globe.vue";
import type { GlobeState } from "../next/pagekit/globe";
import { net, windows, humanDoing, ctxView, type AgentRow } from "../net";
import { curJob, endedText, planCount, planLine } from "../plan";
import { short } from "../trailView";
import { isBypass, modeText } from "../permissionMode";
import { brk, crewState, modelName } from "../crewTree";
import Logo from "../next/chat/Logos/Logo.vue";
import RollText from "./RollText.vue";
import FoldKey from "./FoldKey.vue";
import { costText, marksOf, runText } from "../cardParts";

const props = withDefaults(defineProps<{
  row: AgentRow | null; name: string; id?: string; dir?: boolean; lead?: boolean; sel?: boolean;
  /** Set by a parent that owns hover (the map lights the card with its lines and peek); left out, the card lights itself. */
  hot?: boolean; near?: boolean;
  /** Show the Terminal window buttons. */
  acts?: boolean; hadRoot?: boolean; last?: { dir: string | null; at: number } | null;
  /** Open found the director stopped: the card offers Resume or Start fresh instead of Open. */
  stopped?: boolean;
  /** Reports under this card on the map, and whether the map has folded them away. */
  kids?: number; folded?: boolean;
}>(), { hot: undefined, lead: undefined });
const emit = defineEmits<{ pick: []; details: []; hover: [on: boolean, el: HTMLElement]; open: []; close: []; resume: []; fresh: []; fold: [] }>();

const now = () => net.now || Date.now();
const gone = computed(() => !!props.row && (props.row.life === "gone" || props.row.life === "failed"));
const isRoot = computed(() => props.dir || !!props.row?.director);
/** A director that is not running (its row is gone, or Open found no session): the card offers Resume and Start fresh, never Open. */
const offer = computed(() => isRoot.value && !!props.hadRoot && (!!props.stopped || gone.value));
type St = "setup" | "notrunning" | "starting" | "stopping" | "closed" | "failed" | "working" | "idle" | "waiting" | "blocked";
const st = computed<St>(() => {
  const r = props.row;
  if (!r) return props.hadRoot ? "notrunning" : "setup";
  if (isRoot.value && gone.value) return "notrunning";
  if (r.life === "starting") return "starting";
  if (r.life === "stopping") return "stopping";
  if (gone.value) return r.life === "failed" ? "failed" : "closed"; // a session that ended is not stopping: nothing is on its way
  const s = crewState(r);
  return s === "working" || s === "waiting" || s === "blocked" ? s : "idle";
});
const WORD: Record<St, string> = { setup: "Not set up", notrunning: "Not running", starting: "Starting", stopping: "Stopping", closed: "Closed", failed: "Failed", working: "Working", idle: "Idle", waiting: "Needs you", blocked: "Blocked" };
const word = computed(() => (st.value === "working" && props.row?.waitingOn) || WORD[st.value]);
// one ripple per state change, none on first paint
const rip = ref(0);
watch(st, () => { rip.value++; });

const ctxv = computed(() => ctxView(props.row));
/** The model line: the family with its version, and whether an Anthropic logo goes before it. */
const mn = computed(() => modelName(props.row?.model));
const ctx = computed(() => (ctxv.value ? Math.round(ctxv.value.pct) : null));
const tok = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "k");
const win = computed(() => (ctxv.value ? tok(ctxv.value.window) : null));
// each agent its own colour (owner msg 8240: "all agents are in same color"): the shared rule in chat/agentHue.ts, so the chat
// shows the same hue as this card.
const hue = computed(() => hueForSlot(isRoot.value ? 0 : agentSlot(props.name)));
// the agent's globe turns with the card's state: no live session is still and grey, work and starting spin, the rest turn slowly
const globe = computed<GlobeState>(() => (st.value === "working" || st.value === "starting" ? "running" : st.value === "idle" || st.value === "waiting" || st.value === "blocked" ? "idle" : "stopped"));
const ctxTip = computed(() => (ctxv.value ? `${tok(ctxv.value.tokens)} of ${tok(ctxv.value.window)} context used` : word.value));
const isLead = computed(() => props.lead ?? Object.values(net.agents).some((a) => a.boss === props.name && a.name !== props.name));
const winOpen = computed(() => (props.row?.window as { open?: boolean } | undefined)?.open === true);

// the line under the head: why it is blocked, else the plan step in work (with its number), else how the job ended, else what it does
const blockedOn = computed(() => props.row?.reported?.blockedOn ?? null);
const pl = computed(() => (props.row && st.value !== "notrunning" && !blockedOn.value ? planLine(props.row) : null));
const doing = computed(() => { const t = props.row ? humanDoing(props.row.doing) ?? "" : ""; return t && t.toLowerCase() !== word.value.toLowerCase() && t.toLowerCase() !== st.value ? t : ""; });
const ended = computed(() => { const p = pl.value; return p && !("no" in p) ? endedText(p, short(net.now - p.ended.closedAt!)) : ""; });
const grew = computed(() => { const j = props.row ? curJob(props.row) : null; return !!j && !j.legacy && planCount(j).grew; });

// the foot: tools it used (the last three different ones), cost and time on one line, the reports under it
// the clock is read only where a card shows a time, so a tick renders no other card
const marks = computed(() => marksOf(props.row?.recentTools));
const cost = computed(() => costText(props.row?.cost));
const runTime = computed(() => { const r = props.row, t0 = r?.spawnedAt; return t0 ? runText((gone.value ? r.lifeSince : net.now) - t0) : ""; });
const foot = computed(() => !!props.row && (!!cost.value || !!runTime.value || marks.value.length > 0 || !!props.kids));

// a director that ran before and is gone: where it ran and when
const folder = computed(() => props.last?.dir?.replace(/^\/Users\/[^/]+/, "~") ?? null);
const ago = computed(() => {
  const t = props.last?.at; if (!t) return null;
  const m = Math.max(0, Math.round((now() - t) / 60000));
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
});

const TIP = "Opens a Terminal window on the server Mac";
const btnOff = computed(() => (gone.value && !isRoot.value) || !windows.available || !!windows.busy);
const btnTip = computed(() => (isRoot.value && gone.value ? "Start director" : gone.value ? "Agent is gone" : !windows.available ? `${TIP} (arrives with M8)` : TIP));

// hover: the parent's `hot` when it gives one, else the card's own
const hov = ref(false), el = ref<HTMLElement | null>(null);
const isHot = computed(() => props.hot ?? hov.value);
const onEnter = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; hov.value = true; emit("hover", true, e.currentTarget as HTMLElement); };
const onLeave = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; hov.value = false; emit("hover", false, e.currentTarget as HTMLElement); };
/** The sheen follows the pointer (paint only; nothing depends on it). */
const onMove = (e: PointerEvent) => { const c = el.value; if (!c || e.pointerType !== "mouse") return; const r = c.getBoundingClientRect(); c.style.setProperty("--px", ((e.clientX - r.left) / r.width) * 100 + "%"); c.style.setProperty("--py", ((e.clientY - r.top) / r.height) * 100 + "%"); };
</script>

<template>
  <div ref="el" :class="['fcard', 'anc', 's-' + st, { dir: isRoot, sel, hot: isHot, near, norow: !row, ctxl: ctx != null }]" :data-id="id ?? row?.id ?? name" :data-s="st" :style="{ '--ah': hue }" role="button" tabindex="0" :aria-pressed="sel ? 'true' : 'false'"
    @click="emit('pick')" @keydown.enter.self.prevent="emit('pick')" @keydown.space.self.prevent="emit('pick')" @pointerenter="onEnter" @pointerleave="onLeave" @pointermove="onMove">
    <i class="fsh" aria-hidden="true" />
    <span class="ffx" aria-hidden="true">
      <Transition name="xf"><i :key="st" class="faura" :data-s="st" /></Transition>
      <i v-if="rip" :key="rip" class="frip" :data-s="st" />
      <i class="fspot" />
    </span>
    <i class="fsheen" aria-hidden="true" />
    <span v-if="ctx != null" :class="['fbar', { hi: ctx >= 80 }]" aria-hidden="true"><i :style="{ transform: `scaleX(${Math.max(0.02, Math.min(1, ctx / 100))})` }" /></span>
    <span v-if="ctx != null" :class="['fcl', { hi: ctx >= 80 }]" :title="ctxTip"><b class="fctx">{{ ctx }}%</b></span>
    <span v-if="ctx != null && win" class="fcr" :title="ctxTip">{{ win }}</span>

    <span class="fhd">
      <span class="fav" aria-hidden="true"><Globe :name="name" :size="32" :state="globe" /><Transition name="xf"><i v-if="st === 'waiting' || st === 'blocked'" :key="st" class="fring" :data-s="st" /></Transition></span>
      <span class="fid">
        <span class="fr top">
          <span class="fch">
            <b class="fnm">{{ row ? brk(name) : hadRoot ? "Director" : "Set up your director" }}</b>
          </span>
          <span class="fslot" role="img" :aria-label="ctx != null ? `${word}, context ${ctx}% used` : word">
            <Transition name="xf">
              <i :key="st" :class="['fspin', { turn: st === 'working' || st === 'waiting' }]" :data-s="st" :title="word" />
            </Transition>
          </span>
          <!-- the card opens the chat; this small button opens the details panel instead (owner 8362) -->
          <button v-if="row" type="button" class="fdet" aria-label="Details" :title="`Details: ${name}`" @click.stop="emit('details')" @keydown.stop @pointerdown.stop><Icon name="panel-right" :size="14" /></button>
        </span>
        <span v-if="row" class="fr fmr">
          <span v-if="mn" class="fmd" :title="row?.model ?? undefined"><svg v-if="mn.anthropic" class="fanth" viewBox="0 0 24 24" aria-hidden="true"><path fill="#D97757" d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" /></svg>{{ mn.text }}</span>
          <span v-if="isRoot" class="fchip role">Director</span><span v-else-if="isLead" class="fchip role">Lead</span>
          <span v-if="winOpen" class="fchip win" title="Its Terminal window is open on the server Mac"><Icon name="square-terminal" :size="11" /> open</span>
          <span v-if="grew" class="fchip grew" title="The plan grew by more than half of the brief's steps">Scope grew</span>
          <span v-if="isBypass(row.permissionMode)" class="fchip byp" :title="modeText(row.permissionMode)">Bypass</span>
        </span>
      </span>
    </span>

    <template v-if="row">
      <span v-if="blockedOn" :key="'b' + blockedOn" class="fline bad fx" :title="blockedOn">Blocked: {{ blockedOn }}</span>
      <span v-else-if="pl && 'no' in pl" :key="pl.no" class="fline fx" :title="pl.text"><span class="fno">{{ pl.no }}</span>{{ pl.text }}</span>
      <span v-else-if="pl" :key="'job' + pl.ended.id" class="fline fx">{{ ended }}</span>
      <span v-else-if="doing" :key="doing" class="fline fx" :title="doing">{{ doing }}</span>


      <TrailLine :row="row" />
      <span v-if="foot" class="fft">
        <span v-if="cost || runTime" class="fcost"><RollText v-if="cost" :text="cost" :class="{ shim: st === 'working' }" /><template v-if="cost && runTime"> · </template>{{ runTime }}</span>
        <span v-if="marks.length" class="ftl" aria-label="Tools it used"><template v-for="m in marks" :key="m.key"><Logo v-if="'logo' in m" :server="m.logo" :size="15" /><Icon v-else :name="m.icon" :size="15" /></template></span>
        <FoldKey v-if="kids" :n="kids" :folded="!!folded" noun="report" @fold="emit('fold')" />
      </span>
      <span v-if="offer" class="acts" @click.stop @keydown.stop>
        <button type="button" class="cta" @click="emit('resume')">Resume director <Icon name="arrow-up-right" :size="14" /></button>
        <button type="button" class="fresh" @click="emit('fresh')">Start fresh</button>
      </span>
      <span v-else-if="acts" class="acts" @click.stop @keydown.stop>
        <button type="button" class="btn sm" :disabled="btnOff" :title="btnTip" :aria-label="`Open ${name} in Terminal`" @click="emit('open')"><Icon name="square-terminal" :size="14" /> Open</button>
        <button type="button" class="btn sm ghost" :disabled="btnOff" :title="gone ? 'Agent is gone' : 'Closes its Terminal window; the agent keeps running'" :aria-label="`Close ${name} window`" @click="emit('close')"><Icon name="x" :size="14" /> Close</button>
      </span>
    </template>
    <template v-else>
      <span class="fline">{{ hadRoot ? "The director ran before and is not running now." : "No director connected yet." }}</span>
      <span v-if="hadRoot && folder" class="flast" :title="last?.dir ?? undefined"><span class="mono">{{ folder }}</span><span v-if="ago">last active {{ ago }}</span></span>
      <span v-if="hadRoot" class="acts" @click.stop @keydown.stop>
        <button type="button" class="cta" @click="emit('resume')">Resume director <Icon name="arrow-up-right" :size="14" /></button>
        <button type="button" class="fresh" @click="emit('fresh')">Start fresh</button>
      </span>
      <span v-else class="acts"><span class="cta">Set up now <Icon name="arrow-up-right" :size="14" /></span></span>
    </template>
  </div>
</template>

<style scoped>
.fcard{--bg:#1e1e21;--hair:rgba(255,255,255,.1);--shl:rgba(255,255,255,.55);--she:rgba(255,255,255,.16);--spot:rgba(255,255,255,.04);--trk:rgba(255,255,255,.1);--drop:0 1px 2px rgba(0,0,0,.35),0 4px 10px -6px rgba(0,0,0,.5);--lift:0 14px 28px -14px rgba(0,0,0,.8);--acl:62%;--wash:26%;
  --hd:var(--hv-d,.22s);--he:var(--hv-e,cubic-bezier(.2,.8,.2,1));--sc:var(--off);--ac:hsl(var(--ah,212) 78% var(--acl));
  position:relative;isolation:isolate;box-sizing:border-box;width:100%;min-width:0;display:flex;flex-direction:column;gap:8px;padding:12px 14px 15px;border-radius:16px;
  color:var(--ink);text-align:left;font:inherit;font-size:13px;cursor:pointer;transition:opacity var(--hd) var(--he)}
:root[data-theme="light"] .fcard{--bg:#ffffff;--hair:rgba(0,0,0,.08);--shl:rgba(20,22,40,.5);--she:rgba(20,22,40,.2);--spot:rgba(20,22,40,.025);--trk:rgba(0,0,0,.08);--drop:0 1px 1px -1px rgba(0,0,0,.1),0 1px 3px rgba(0,0,0,.06);--lift:0 12px 24px -12px rgba(20,22,40,.28);--acl:52%;--wash:20%}
[data-s="working"]{--sc:var(--on)}[data-s="waiting"]{--sc:var(--warn)}[data-s="blocked"]{--sc:var(--bad)}[data-s="setup"]{--sc:var(--on)}
[data-s="idle"],[data-s="starting"],[data-s="stopping"],[data-s="closed"],[data-s="failed"],[data-s="notrunning"]{--sc:var(--off)}
.fcard:focus-visible{outline:2px solid var(--sel);outline-offset:3px}
/* idle agents step back; a stopping one too */
.fcard.s-idle:not(.sel):not(.hot):not(:focus-visible){opacity:.55}
.fcard:is(.s-stopping,.s-closed,.s-failed):not(.sel):not(.hot){opacity:.6}
/* rings: selection (::before), needs you and the message glow (::after; the map animates its opacity) */
.fcard::before,.fcard::after{content:"";position:absolute;inset:-2px;border-radius:18px;pointer-events:none;opacity:0;z-index:3}
.fcard::before{box-shadow:0 0 0 2px var(--sel);transition:opacity .16s ease}
.fcard.sel::before{opacity:1}
.fcard::after{box-shadow:0 0 0 1.5px var(--warn),0 0 18px color-mix(in srgb,var(--warn) 26%,transparent);transition:opacity .45s ease}
.fcard.s-waiting::after{opacity:1}
.fcard[data-glow]::after{box-shadow:0 0 0 1.5px var(--gk),0 0 22px color-mix(in srgb,var(--gk) 45%,transparent)}
/* depth: a hairline and a small soft shadow; a deeper one fades in on hover */
.fsh{position:absolute;inset:0;border-radius:inherit;z-index:-1;pointer-events:none;background:var(--bg);box-shadow:0 0 0 .75px var(--hair),var(--drop);transition:opacity var(--hd) var(--he)}
.fsh::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:var(--lift);opacity:0;transition:opacity var(--hd) var(--he)}
.fcard.hot .fsh::after{opacity:1}
/* a soft glow of the agent's colour round a working card; it breathes on the line pulse clock (3.2 s), opacity only */
.fsh::before{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:0 0 0 1px color-mix(in srgb,var(--ac) 40%,transparent),0 0 26px -2px color-mix(in srgb,var(--ac) 45%,transparent);opacity:0;transition:opacity .45s ease}
.fcard.s-working .fsh::before{opacity:.75;animation:ac-glow 3.2s cubic-bezier(.65,0,.35,1) infinite}
@keyframes ac-glow{0%,100%{opacity:.5}50%{opacity:1}}
.fcard.s-starting .fsh,.fcard.s-notrunning .fsh,.fcard.s-setup .fsh{box-shadow:none;border:1px dashed color-mix(in srgb,var(--muted) 60%,transparent)}
/* light inside the card: a wash of the agent's colour while it works (amber or red when it needs you or is blocked),
   one band of light per state change, the pointer spot */
.ffx{position:absolute;inset:0;border-radius:inherit;overflow:hidden;pointer-events:none;z-index:0}
.faura{position:absolute;inset:0;--wc:var(--ac)}
.faura[data-s="waiting"],.faura[data-s="blocked"]{--wc:var(--sc)}
.faura[data-s="working"],.faura[data-s="waiting"],.faura[data-s="blocked"]{background:radial-gradient(130% 95% at 0% 100%,color-mix(in srgb,var(--wc) var(--wash),transparent),transparent 62%),linear-gradient(180deg,color-mix(in srgb,var(--wc) 7%,transparent),transparent 60%)}
.faura[data-s="working"]{animation:ac-breathe 3.2s ease-in-out infinite}
@keyframes ac-breathe{50%{opacity:.6}}
.frip{position:absolute;left:-10%;right:-10%;top:0;height:100%;--wc:var(--ac);background:linear-gradient(8deg,transparent 22%,color-mix(in srgb,var(--wc) 30%,transparent) 48%,color-mix(in srgb,#fff 16%,transparent) 54%,transparent 76%);animation:ac-rip .95s cubic-bezier(.3,.6,.2,1) forwards}
.frip[data-s="waiting"],.frip[data-s="blocked"]{--wc:var(--sc)}
.frip[data-s="idle"],.frip[data-s="stopping"],.frip[data-s="closed"],.frip[data-s="failed"],.frip[data-s="notrunning"]{--wc:var(--muted)}
@keyframes ac-rip{0%{transform:translateY(85%);opacity:0}30%{opacity:1}100%{transform:translateY(-85%);opacity:0}}
.fspot{position:absolute;inset:0;background:radial-gradient(220px circle at var(--px,50%) var(--py,0%),var(--spot),transparent 62%);opacity:0;transition:opacity var(--hd) var(--he)}
.fcard.hot .fspot{opacity:1}
/* edge light: a ring one pixel wide, brighter under the pointer; neighbours of a hovered card get a quieter one */
.fsheen{position:absolute;inset:0;border-radius:inherit;padding:1px;pointer-events:none;z-index:2;background:radial-gradient(200px circle at var(--px,50%) var(--py,0%),var(--shl),transparent 62%),linear-gradient(var(--she),var(--she));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);opacity:0;transition:opacity var(--hd) var(--he)}
.fcard.hot .fsheen{opacity:1}
.fcard.near:not(.hot) .fsheen{opacity:.5}
/* content sits over the light */
.fhd,.fline,.flast,.trl,.acts{position:relative;z-index:1}
.fhd{display:flex;align-items:flex-start;gap:10px;min-width:0}
.fdet{flex:none;display:grid;place-items:center;width:26px;height:26px;margin:-4px -6px -4px 0;padding:0;border:0;border-radius:8px;background:transparent;color:var(--muted);cursor:pointer;transition:background-color .15s var(--he),color .15s var(--he)}
.fdet:hover{background:var(--trk);color:var(--ink)}
.fdet:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.fid{display:flex;flex-direction:column;gap:0;min-width:0;flex:1}
.fr{display:flex;align-items:flex-start;gap:10px;min-width:0;min-height:16px}
/* the name keeps 12 characters; the chips yield first (they shrink to nothing before the name) */
.fch{display:flex;align-items:center;min-width:0;flex:0 1 auto}
.fnm{flex:0 1 auto;min-width:12ch;margin-right:8px;font-weight:600;font-size:14px;line-height:18px;letter-spacing:-.005em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* top row: name, then the state ring, 8 px before the details button */
.fr.top{gap:0}
/* the model row: the Anthropic mark and model, then the chips; a chip is whole or not drawn */
.fmr{min-height:16px;align-items:center;gap:4px}
.fmd{flex:0 1 auto;min-width:0;display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:16px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fmr > .fchip{flex:none}
.fanth{flex:none;width:11px;height:11px}
/* the globe's slot; a still amber or red edge round it when the agent needs you or is blocked */
.fav{position:relative;flex:none;width:32px;height:32px}
.fring{position:absolute;inset:-2px;border-radius:50%;pointer-events:none;box-shadow:inset 0 0 0 1.5px var(--sc)}
/* the state word: a grid cell flush right; the roll leaves and enters in the same cell; a longer word ends in an ellipsis */
/* the state: a fixed 14 px slot left of the details button; a ring in the state's colour, no word. Working and waiting rings turn (transform only); the others stay still. The word is the tooltip. */
.fslot{flex:none;display:flex;align-items:center;justify-content:center;width:14px;height:16px;margin:0 8px 0 auto}
.fspin{--pc:var(--muted);display:block;width:13px;height:13px;box-sizing:border-box;border-radius:50%;border:1.75px solid color-mix(in srgb,var(--pc) 26%,transparent);border-top-color:var(--pc)}
.fspin.turn{animation:ac-spin .9s linear infinite}
@keyframes ac-spin{to{transform:rotate(360deg)}}
.fspin[data-s="working"],.fspin[data-s="setup"]{--pc:var(--on)}.fspin[data-s="waiting"]{--pc:var(--warn)}.fspin[data-s="blocked"]{--pc:var(--bad);border-color:var(--bad)}
.xf-enter-active,.xf-leave-active{transition:opacity .45s ease}
.xf-enter-from,.xf-leave-to{opacity:0}
.fchip{display:inline-flex;align-items:center;gap:3px;height:16px;padding:0 5px;border-radius:5px;font-weight:550;font-size:10.5px;line-height:16px;color:var(--muted);background:color-mix(in srgb,var(--ink) 7%,transparent);white-space:nowrap}
.fchip.byp{color:var(--bad);background:color-mix(in srgb,var(--bad) 15%,transparent)}
.fchip.grew{color:var(--pend);background:color-mix(in srgb,var(--pend) 13%,transparent)}
.fchip.win{color:var(--on);background:var(--on-bg)}
/* what it works on: two lines at most; the whole text is in the tooltip and the peek */
.fline{color:color-mix(in srgb,var(--ink) 86%,var(--muted));font-size:13px;line-height:18px;overflow-wrap:anywhere;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden}
.norow .fline{display:block;color:var(--muted)}
.fline.bad{color:var(--bad)}
.s-waiting .fline{color:var(--warn)}
.fno{margin-right:6px;font:500 11.5px/18px var(--mono);font-variant-numeric:tabular-nums;color:var(--muted)}
.fx{animation:ac-in .3s ease}
@keyframes ac-in{from{opacity:0}to{opacity:1}}
/* context: the card's bottom edge fills in the agent's colour (amber from 80%); the figure sits in the bottom corners */
.fbar{position:absolute;left:0;right:0;bottom:0;height:16px;border-radius:0 0 16px 16px;overflow:hidden;pointer-events:none;z-index:1}
.fbar::before,.fbar i{content:"";position:absolute;left:0;right:0;bottom:0;height:3px}
.fbar::before{background:var(--trk)}
.fbar i{border-radius:0 2px 2px 0;background:var(--ac);transform-origin:0 50%;transition:transform .7s cubic-bezier(.23,1,.32,1)}
.fbar.hi i{background:var(--warn)}
/* the context figure: two minimal labels on the bar, in the card's bottom padding (no row of its own) */
/* owner (Telegram, 6 Dec): 4 px clear above the bar, 6 px clear below the last row; the card grows to make room */
.fcard.ctxl{padding-bottom:24px}
.fcl,.fcr{position:absolute;bottom:7px;z-index:1;pointer-events:none;font:500 10px/10px var(--mono);font-variant-numeric:tabular-nums;color:var(--muted);white-space:nowrap}
.fcl{left:14px}
.fcr{right:14px}
.fcl.hi .fctx{color:var(--warn)}
/* plan progress: thin beads; the bead in work shimmers while the agent works */
.fcard :deep(.tr-segs:not(.none)){height:3px;gap:3px}
.fcard :deep(.tr-seg){border-radius:2px}
.fcard.s-working :deep(.tr-seg.cur .sw){animation:ac-shim 2.3s cubic-bezier(.65,0,.35,1) infinite}
@keyframes ac-shim{0%{opacity:.9;transform:translateX(-100%)}60%,100%{opacity:0;transform:translateX(260%)}}
/* the foot: cost · time on the left (a fixed width, so a rolling figure never moves the line), tools, then the reports and their arrow */
.fft{position:relative;z-index:1;display:flex;align-items:center;gap:10px;min-height:20px;font-size:12px;line-height:20px}
.fcost{flex:none;min-width:12ch;font:500 12px/20px var(--mono);font-variant-numeric:tabular-nums;color:var(--muted);white-space:pre}
.ftl{display:inline-flex;align-items:center;gap:6px;margin-left:auto;color:var(--muted)}
.fkid{margin:0 -4px 0 auto}
.ftl + .fkid{margin-left:0}
/* running: the state word and the cost carry a band of light (paint only, no size change) */
.shim{-webkit-mask:linear-gradient(100deg,rgba(0,0,0,.5) 36%,#000 50%,rgba(0,0,0,.5) 64%) 100% 0/250% 100% no-repeat;mask:linear-gradient(100deg,rgba(0,0,0,.5) 36%,#000 50%,rgba(0,0,0,.5) 64%) 100% 0/250% 100% no-repeat;animation:ac-text 2.2s linear infinite}
@keyframes ac-text{to{-webkit-mask-position:0 0;mask-position:0 0}}
/* background work */
/* actions */
.acts{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;margin-top:auto;padding-top:2px}
.acts .btn{display:inline-flex;align-items:center;gap:5px;min-height:30px;border-radius:8px;padding:0 11px;font-size:12.5px}
.acts .btn.ghost{background:transparent}
.cta{display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:0 13px;border:0;border-radius:8px;background:var(--ink);color:var(--bg);font:600 13px/32px var(--body);cursor:pointer}
.fresh{border:0;border-radius:8px;background:color-mix(in srgb,var(--ink) 7%,transparent);color:var(--ink);font:550 13px var(--body);min-height:32px;padding:0 13px;cursor:pointer;transition:background-color var(--hd) var(--he)}
.fresh:hover{background:color-mix(in srgb,var(--ink) 12%,transparent)}
.acts button:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.flast{display:grid;gap:2px;min-width:0;color:var(--muted);font-size:12px;line-height:1.35}
.flast .mono{font-family:var(--mono);overflow-wrap:anywhere}
/* the 2D map moves the card's drawn bottom edge to a new height (--mgrow, with its lines): every layer ends there, and
   while the edge is still above the content (data-short) the content is cut just under it */
.fsh,.ffx,.fsheen,.fbar{bottom:calc(0px - var(--mgrow,0px))}
.fcard::before,.fcard::after{bottom:calc(-2px - var(--mgrow,0px))}
.fcard[data-short]{clip-path:inset(-60px -60px calc(0px - var(--mgrow) - 3px) -60px)}
@media (prefers-reduced-motion:reduce){
  .faura,.fx,.frip,.fsh::before,.shim,.fspin.turn{animation:none!important}
  .shim{-webkit-mask:none;mask:none}
  .frip{display:none}
  .fcard.s-working :deep(.tr-seg.cur .sw){animation:none}
  .fbar i{transition:none}
}
</style>
