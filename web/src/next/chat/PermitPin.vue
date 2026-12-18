<script setup lang="ts">
// A permission prompt of the agent's Claude Code session: what the tool was given, why it asks and the prompt's answers.
// It is never folded: the owner reads what they say yes to. Nothing answers it but a tap here or in the terminal.
// A `terminal` prompt takes No alone, unless the server read its dialog from the session's tmux pane (`pane`): then a tap
// presses that choice there. The card follows the pane, so its choices can change under it; why a tap did not go stays.
// With no choices read, No never stands alone: the card says so and offers the terminal.
// A `start` prompt is a question the agent's CLI asks before it connects (src/net/startAsk.ts): the question is the card, so
// its text is open, and one that cannot be read has no choice, only the terminal.
// Its head is the tool's own identity, read through the same functions as the tool row of that call (permitCall): the
// mark, the action, the connector, and a short form of the input. The dialog's own text folds into "Details".
import { computed, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import ConnectorLogo from "./Logos/ConnectorLogo.vue";
import { choicesUnread, type Permit } from "./shelf";
import { connectorOf, permitCall, permitSummary, rowName, toolIcon } from "./toolText";

const props = defineProps<{ permit: Permit; /** resolves to why it did not go through, "" when it did */ answer: (option: string, values?: Record<string, unknown>) => Promise<string>; openTerminal: (() => void) | null }>();
const unread = computed(() => choicesUnread(props.permit));
const sent = ref(""), error = ref("");
// A connector's question: what the owner filled in, by field. Accept sends it; a needed field that is not set says so and nothing goes.
const form = computed(() => props.permit.form ?? null);
const filled = ref<Record<string, unknown>>({});
watch(() => props.permit.id, () => { filled.value = Object.fromEntries((form.value?.fields ?? []).filter((f) => f.initial !== undefined).map((f) => [f.key, f.initial])); }, { immediate: true });
const missing = computed(() => (form.value?.fields ?? []).find((f) => f.required && (filled.value[f.key] === undefined || filled.value[f.key] === "")) ?? null);
async function tap(option: string) {
  if (sent.value) return;
  if (form.value && option === "yes" && missing.value) { error.value = `${missing.value.label} is not set.`; return; }
  sent.value = option; error.value = "";
  const why = await props.answer(option, form.value && option === "yes" ? { ...filled.value } : undefined);
  if (why) { error.value = `Not answered: ${why}`; sent.value = ""; }
  // a pane card leaves once its dialog has; the same dialog asked again straight away keeps the card, so it must take a tap
  else if (props.permit.pane) setTimeout(() => (sent.value = ""), 3_000);
}
const call = computed(() => permitCall(props.permit));
const known = computed(() => !!call.value.mcp || call.value.tool === "command" || call.value.tool === "edit");
const n = computed(() => rowName(call.value));
const connector = computed(() => connectorOf(call.value));
const summary = computed(() => permitSummary(call.value));
const open = ref(!!props.permit.start);
const question = computed(() => (form.value ? "" : props.permit.ask) || (form.value ? "" : props.permit.start ? "This agent waits at its terminal" : "Do you want to proceed?"));
watch(() => props.permit.id, () => (open.value = !!props.permit.start));
watch(() => props.permit.options.map((o) => o.id).join(" "), () => (sent.value = ""));
</script>

<template>
  <section class="permit" :aria-label="`Permission prompt: ${permit.title}`">
    <div class="head">
      <template v-if="known">
        <ConnectorLogo v-if="connector" :server="connector" :size="16" />
        <Icon v-else :name="toolIcon(call)" :size="15" class="ic" />
        <b :title="n.verb">{{ n.verb }}</b>
        <span class="obj" :title="n.object">{{ n.object }}</span>
      </template>
      <b v-else :title="permit.title">{{ permit.title }}</b>
      <span class="tag"><Icon name="triangle-alert" :size="13" class="warn" />{{ form ? "Asks you" : permit.start ? "Asks at start" : "Asks first" }}</span>
    </div>
    <template v-if="form">
      <p class="q">{{ permit.ask }}</p>
      <a v-if="form.url" class="opt first link" :href="form.url" target="_blank" rel="noopener noreferrer">Open the page</a>
      <label v-for="f in form.fields" :key="f.key" class="fld">
        <span class="fl">{{ f.label }}<i v-if="f.required" class="req" title="Needed">needed</i></span>
        <span v-if="f.type === 'choice'" class="chs" role="radiogroup" :aria-label="f.label">
          <button v-for="c in f.choices" :key="c.value" type="button" class="opt ch" role="radio" :aria-checked="filled[f.key] === c.value" :class="{ on: filled[f.key] === c.value }" :disabled="!!sent" @click="filled[f.key] = c.value">{{ c.label }}</button>
        </span>
        <span v-else-if="f.type === 'boolean'" class="chs" role="radiogroup" :aria-label="f.label">
          <button v-for="b in [true, false]" :key="String(b)" type="button" class="opt ch" role="radio" :aria-checked="filled[f.key] === b" :class="{ on: filled[f.key] === b }" :disabled="!!sent" @click="filled[f.key] = b">{{ b ? "Yes" : "No" }}</button>
        </span>
        <input v-else class="inp" :type="f.type === 'number' ? 'number' : 'text'" :value="filled[f.key] ?? ''" :disabled="!!sent" :aria-required="f.required" @input="filled[f.key] = ($event.target as HTMLInputElement).value" />
        <span v-if="f.hint" class="why">{{ f.hint }}</span>
      </label>
    </template>
    <p v-if="summary" class="sum" :title="summary">{{ summary }}</p>
    <template v-if="permit.detail">
      <button type="button" class="more" :aria-expanded="open" @click="open = !open"><Icon name="chevron-down" :size="14" class="cv" />Details</button>
      <pre v-if="open" class="detail" :class="{ start: permit.start }" tabindex="0">{{ permit.detail }}</pre>
    </template>
    <p v-if="permit.clipped" class="why">Only the start is shown. The terminal has the whole call.</p>
    <p v-if="permit.reason" class="why">{{ permit.reason }}</p>
    <p v-if="permit.start && unread" class="why">This agent waits at its terminal.</p>
    <p v-else-if="unread && permit.nopane" class="why">This agent has no terminal that agentnet can read. Answer the prompt at the machine.</p>
    <p v-else-if="unread" class="why">agentnet cannot read the choices of this prompt. Answer it in the terminal. No presses Esc there.</p>
    <p v-else-if="permit.pane" class="why">Read from this session's terminal. A tap presses that choice there.</p>
    <div class="all" role="group" :aria-label="question || permit.title">
      <span v-if="question && !(permit.start && unread)" class="ask">{{ question }}</span>
      <button v-if="unread && openTerminal" type="button" class="opt first" @click="openTerminal">Open terminal</button>
      <button v-for="(o, n) in permit.options" :key="o.id" type="button" class="opt" :class="{ first: n === 0 && !unread }" :disabled="!!sent" :aria-busy="sent === o.id" :title="o.label" @click="tap(o.id)">{{ o.label }}</button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.permit{display:flex;flex-direction:column;gap:8px;min-width:0;padding-bottom:4px}
.head{display:flex;align-items:center;gap:10px;min-width:0;min-height:32px;margin:0 0 -4px;color:var(--an-ink);font:var(--an-font-tool)}
.head b{flex:none;max-width:50%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.obj{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted)}
.ic{flex:none;color:var(--an-muted)}
.tag{display:inline-flex;flex:none;align-items:center;gap:4px;margin-left:auto;font:var(--an-font-meta);color:var(--an-pend)}
.warn{flex:none;color:var(--an-pend)}
.sum{margin:0;overflow:hidden;color:var(--an-muted);font:var(--an-font-small);text-overflow:ellipsis;white-space:nowrap}
.more{display:inline-flex;align-items:center;gap:4px;align-self:flex-start;min-height:28px;padding:0 6px 0 0;border:0;background:none;color:var(--an-muted);font:var(--an-font-small);cursor:pointer}
.more:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.cv{transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.more[aria-expanded=true] .cv{transform:none}
.detail{max-height:min(132px,22vh);margin:0;padding:8px 10px;overflow:auto;border-radius:var(--an-radius-small);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-code);white-space:pre-wrap;overflow-wrap:anywhere;animation:rise var(--an-dur-fold) var(--an-ease-fold)}
.detail.start{max-height:min(360px,42vh)}
@keyframes rise{from{opacity:0;transform:translateY(4px)}}
@media (prefers-reduced-motion:reduce){.detail{animation:none}.cv{transition:none}}
.why{max-height:54px;margin:0;overflow:auto;font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere}
.all{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.ask{flex-basis:100%;font:var(--an-font-small);color:var(--an-ink)}
.opt{min-width:56px;max-width:100%;min-height:28px;padding:5px 12px;border:0;border-radius:var(--an-radius-small);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-button-sm);text-align:center;overflow-wrap:anywhere;cursor:pointer}
.opt.first{background:var(--an-ink);color:var(--an-bg)}
.opt:focus-visible,.detail:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.opt:disabled{opacity:.5;cursor:default}
.error{margin:0;font:var(--an-font-small);color:var(--an-bad)}
.q{max-height:min(160px,26vh);margin:0;overflow:auto;color:var(--an-ink);font:var(--an-font-small);white-space:pre-wrap;overflow-wrap:anywhere}
.link{align-self:flex-start;text-decoration:none}
.fld{display:flex;flex-direction:column;gap:4px;min-width:0}
.fl{display:flex;align-items:baseline;gap:8px;color:var(--an-ink);font:var(--an-font-small);overflow-wrap:anywhere}
.req{flex:none;color:var(--an-pend);font:var(--an-font-meta);font-style:normal}
.chs{display:flex;flex-wrap:wrap;gap:6px}
.ch.on{background:var(--an-ink);color:var(--an-bg)}
.inp{min-width:0;min-height:28px;padding:5px 10px;border:0;border-radius:var(--an-radius-small);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-small)}
.inp:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
@media (pointer:coarse){.opt,.more{min-height:44px}}
</style>
