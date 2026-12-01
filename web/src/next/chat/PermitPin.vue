<script setup lang="ts">
// A permission prompt of the agent's Claude Code session: what the tool was given, why it asks and the prompt's answers.
// It is never folded: the owner reads what they say yes to. Nothing answers it but a tap here or in the terminal.
// A `terminal` prompt takes No alone, unless the server read its dialog from the session's tmux pane (`pane`): then a tap
// presses that choice there. The card follows the pane, so its choices can change under it; why a tap did not go stays.
import { computed, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import type { Permit } from "./shelf";

const props = defineProps<{ permit: Permit; /** resolves to why it did not go through, "" when it did */ answer: (option: string) => Promise<string> }>();
const sent = ref(""), error = ref("");
async function tap(option: string) {
  if (sent.value) return;
  sent.value = option; error.value = "";
  const why = await props.answer(option);
  if (why) { error.value = `Not answered: ${why}`; sent.value = ""; }
  // a pane card leaves once its dialog has; the same dialog asked again straight away keeps the card, so it must take a tap
  else if (props.permit.pane) setTimeout(() => (sent.value = ""), 3_000);
}
const question = computed(() => props.permit.ask || "Do you want to proceed?");
watch(() => props.permit.options.map((o) => o.id).join(" "), () => (sent.value = ""));
</script>

<template>
  <section class="permit" :aria-label="`Permission prompt: ${permit.title}`">
    <p class="head"><Icon name="triangle-alert" :size="15" class="warn" /><b :title="permit.title">{{ permit.title }}</b></p>
    <pre v-if="permit.detail" class="detail" tabindex="0">{{ permit.detail }}</pre>
    <p v-if="permit.clipped" class="why">Only the start is shown. The terminal has the whole call.</p>
    <p v-if="permit.reason" class="why">{{ permit.reason }}</p>
    <p v-if="permit.pane" class="why">Read from this session's terminal. A tap presses that choice there.</p>
    <p v-else-if="permit.terminal" class="why">Only this session's terminal can allow this. No presses Esc there.</p>
    <div class="all" role="group" :aria-label="question">
      <span class="ask">{{ question }}</span>
      <button v-for="(o, n) in permit.options" :key="o.id" type="button" class="opt" :class="{ first: n === 0 }" :disabled="!!sent" :aria-busy="sent === o.id" :title="o.label" @click="tap(o.id)">{{ o.label }}</button>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.permit{display:flex;flex-direction:column;gap:8px;min-width:0;padding-bottom:4px}
.head{display:flex;align-items:center;gap:8px;min-width:0;min-height:32px;margin:0 0 -4px;color:var(--an-ink);font:var(--an-font-card-title)}
.head b{min-width:0;overflow:hidden;font:inherit;text-overflow:ellipsis;white-space:nowrap}
.warn{flex:none;color:var(--an-pend)}
.detail{max-height:min(132px,22vh);margin:0;padding:8px 10px;overflow:auto;border-radius:var(--an-radius-small);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-code);white-space:pre-wrap;overflow-wrap:anywhere}
.why{max-height:54px;margin:0;overflow:auto;font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere}
.all{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.ask{flex-basis:100%;font:var(--an-font-small);color:var(--an-ink)}
.opt{min-width:56px;max-width:100%;min-height:28px;padding:5px 12px;border:0;border-radius:var(--an-radius-small);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-button-sm);text-align:center;overflow-wrap:anywhere;cursor:pointer}
.opt.first{background:var(--an-ink);color:var(--an-bg)}
.opt:focus-visible,.detail:focus-visible{outline:2px solid var(--an-sel);outline-offset:2px}
.opt:disabled{opacity:.5;cursor:default}
.error{margin:0;font:var(--an-font-small);color:var(--an-bad)}
@media (pointer:coarse){.opt{min-height:44px}}
</style>
