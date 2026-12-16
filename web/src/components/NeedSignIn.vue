<script setup lang="ts">
// "Needs you: sign in" (or wait for a usage limit, with an hourglass): one need of one agent (needs.ts), the same part on the map, the card, the chat and the details panel.
// A key and the lock colour: amber is a question and red is blocked, and an agent can have those at the same time. On the map
// and in Cards only the first agent with a need says the whole sentence; the others name it in one line. The button is the one
// the service gives. `compact` (map, card) has no room for the token field: its button asks for the panel, where the field is.
// `runs`: its process runs now (agents/agent.ts runsNow). When the token or the connection is there, what is left is "Start <agent>" or
// "Restart <agent>"; a refused one stays here (director.refused) until the owner reads it.
// A question of agentnet's browser ("X wants to sign in to Y") has its answer here: Allow opens the sign-in sheet, No tells the agent.
import { computed, onMounted, ref, watch } from "vue";
import Icon from "../ui/Icon.vue";
import { actionParts, alsoLine, needIcon, askToken, holdersOf, needTitle, savedAt, saysAll, tokenFocus, tokenSaved, type Need } from "../needs";
import { useTokenSave } from "../tokenSave";
import { director, openTerminal } from "../next/agents/actions";
import { can, startWord } from "../next/agents/agent";
import { net } from "../net";
import { rowOf } from "../next/chat/view";
import { toHash } from "../router";
import { api, toast } from "../ui/api";
import { conn } from "../next/pagekit/connectionsStore";
import { askConnect, connectText, given } from "../next/pagekit/needConnect";

/** The app's own router: "#/next/<page>" is the old preview's address and shows Home. */
const toConnections = () => { location.hash = toHash({ page: "connections", query: {} }); };

const props = defineProps<{ agent: string; /** its row is live (it may sleep) */ live: boolean; runs: boolean; need: Need; compact?: boolean; /** takes the focus that a card's button asks for */ focuses?: boolean }>();
const emit = defineEmits<{ token: [] }>();
const names = computed(() => holdersOf(props.need));
const saved = computed(() => tokenSaved(props.need) || given(props.need));
const whole = computed(() => saysAll({ compact: props.compact, names: names.value, me: props.agent, saved: saved.value }));
const also = computed(() => (whole.value ? alsoLine(names.value, props.agent) : ""));
const title = computed(() => needTitle(props.need, props.agent));
const word = computed(() => startWord(props.runs));
const refused = computed(() => (saved.value ? director.refused[props.agent] ?? "" : ""));
/** A server need that the connect window can do: its button opens that window here (needConnect.ts). */
const connects = computed(() => props.need.button === "connect" && !!props.need.connect);
const field = ref<HTMLInputElement | null>(null);
const { err, saving, save } = useTokenSave(field, () => props.need.what, () => { savedAt[props.need.what] = Date.now(); });
const token = computed(() => props.need.button === "save-token" && !saved.value);
function pickToken() { emit("token"); askToken(props.agent); }
function focusField() {
  if (!props.focuses || tokenFocus.agent !== props.agent || Date.now() - tokenFocus.at > 5000) return;
  setTimeout(() => field.value?.focus({ preventScroll: true }), 340); // after the panel has slid in
}
const ask = computed(() => props.need.kind === "browser-ask");
const answering = ref(""), askErr = ref("");
/** The question's id comes at the press: the need names the agent and the address, and a restart of agentnet drops questions. */
async function answer(how: "allow" | "no") {
  answering.value = how; askErr.value = "";
  try {
    const { asks } = await api<{ asks: { id: string; agent: string; address: string }[] }>("v1/panel/browser-asks");
    const a = asks.find((x) => x.agent === props.agent && x.address === props.need.what);
    if (!a) throw new Error("This question is gone: it was answered, or agentnet started again and the agent asks again");
    const r = await api<{ signIn?: { browser: string } }>(`v1/panel/browser-asks/${a.id}/${how}`, { method: "POST" });
    // the sign-in shows as the page picture: the Connections page opens its sheet, the same as its own Sign in
    if (how === "allow" && r.signIn) { conn.show = r.signIn.browser; toConnections(); return; }
    toast(how === "allow" ? "The sign-in opens in the Connections page. Press the button there yourself" : `${props.agent} does not sign in there`);
  } catch (e) { askErr.value = (e as Error).message; } finally { answering.value = ""; }
}
watch(() => tokenFocus.n, focusField);
onMounted(focusField);
</script>

<template>
  <section class="nsi" :class="{ compact }" :aria-label="`${agent} needs you: ${title}`" :data-need="need.kind">
    <p class="nt"><Icon :name="needIcon([need])" :size="compact ? 13 : 15" class="nk" /><b>{{ title }}</b></p>
    <template v-if="whole">
      <p v-if="saved" class="nx">{{ connects ? `${need.connect!.label} is connected.` : "The token is saved." }} {{ word }} it to use it.</p>
      <p v-else-if="ask" class="nx">{{ need.why }}</p>
      <p v-else class="nx">{{ need.why }} <template v-for="(p, i) in actionParts(need.action)" :key="i"><code v-if="p.code">{{ p.text }}</code><template v-else>{{ p.text }}</template></template></p>
      <p v-if="also" class="nx na" :title="names.join(', ')">{{ also }}</p>
    </template>
    <form v-if="token && !compact" class="nf" autocomplete="off" @submit.prevent="save">
      <input ref="field" type="password" name="need-token" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="Paste the token it prints" :aria-label="`Token for account ${need.what}`" :aria-invalid="!!err" />
      <button type="submit" class="nb first" :disabled="saving">{{ saving ? "Saving…" : "Save token" }}</button>
    </form>
    <div v-else-if="ask" class="nbs">
      <button type="button" class="nb first" :disabled="!!answering" @click.stop="answer('allow')">{{ answering === "allow" ? "Opening…" : "Allow" }}</button>
      <button type="button" class="nb second" :disabled="!!answering" @click.stop="answer('no')">No</button>
    </div>
    <div v-else-if="need.button && (!saved || live)" class="nbs">
      <button v-if="(need.button === 'open-terminal' || (need.button === 'connect' && !connects)) && can(rowOf(net.agents, agent), 'screen')" type="button" class="nb first" @click.stop="openTerminal(agent)">Open terminal</button>
      <button v-else-if="connects && !saved" type="button" class="nb first" @click.stop="askConnect(agent, need)">{{ connectText(need) }}</button>
      <button v-else-if="need.button === 'open-connections'" type="button" class="nb first" @click.stop="toConnections">Open Connections</button>
      <button v-else-if="saved" type="button" class="nb first" @click.stop="director.askRestart = agent">{{ word }} {{ agent }}…</button>
      <button v-else type="button" class="nb first" @click.stop="pickToken">Save token</button>
    </div>
    <p v-if="err || askErr" class="ne" role="alert">{{ err || askErr }}</p>
    <p v-if="refused" class="ne nr" role="alert"><span>{{ word }} was refused: {{ refused }}</span><button type="button" class="nb second" @click.stop="delete director.refused[agent]">OK</button></p>
  </section>
</template>

<style scoped>
/* the place that holds it draws the box and sets --nb-r, the button's corner inside that box */
.nsi{display:grid;gap:8px;min-width:0;color:var(--ink);font:400 13px/1.45 var(--an-sans)}
.nsi p{margin:0;overflow-wrap:anywhere}
.nt{display:flex;align-items:flex-start;gap:7px}.nt b{min-width:0;font-weight:600;font-size:14px;line-height:20px}
.nk{flex:none;margin-top:2.5px;color:var(--lock)}
.nx{color:color-mix(in srgb,var(--ink) 80%,var(--muted))}
.nx.na{color:var(--muted)}
.nx code{padding:1px 4px;border-radius:4px;background:color-mix(in srgb,var(--ink) 9%,transparent);font:500 .92em/1.3 var(--an-mono);white-space:nowrap}
.nf{display:flex;gap:8px}
.nf input{flex:1;min-width:0;height:32px;padding:0 10px;border:0;border-radius:var(--nb-r,8px);background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink);font:13px var(--an-mono)}
.nf input::placeholder{color:var(--muted)}
.nf input[aria-invalid="true"]{box-shadow:inset 0 0 0 1px var(--bad)}
.nbs{display:flex;gap:8px}
.nb{flex:none;height:32px;padding:0 12px;border:0;border-radius:var(--nb-r,8px);font:600 12.5px/1 var(--an-sans);white-space:nowrap;cursor:pointer;transition:transform .14s cubic-bezier(.23,1,.32,1),opacity .14s ease}
.nb.first{background:var(--ink);color:var(--bg)}
.nb.second{background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--ink)}
.nb:hover:not(:disabled){opacity:.9}
.nb:active:not(:disabled){transform:scale(.97)}
.nb:disabled{opacity:.5;cursor:default}
.nb:focus-visible,.nf input:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.ne{color:var(--bad);font-size:12.5px}
.nr{display:flex;align-items:flex-start;gap:8px}.nr span{flex:1;min-width:0}.nsi .nr .nb{flex:none;height:24px;padding:0 10px}
.compact{gap:6px;font-size:12.5px;line-height:17px}
.compact .nt{gap:6px}.compact .nt b{font-size:12.5px;line-height:17px}.compact .nk{margin-top:2px}
.compact .nb{flex:1;height:28px}
@media (prefers-reduced-motion:reduce){.nb:active:not(:disabled){transform:none}}
</style>
