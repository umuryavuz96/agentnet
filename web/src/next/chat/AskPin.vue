<script setup lang="ts">
// A question the agent asked the owner (agentnet-mac Sources/Chat/Shelf/AskPin.swift): folded it shows the question and
// the first two answers; open, the whole question, its detail and every answer. A tap answers the check; the last field
// takes the owner's own words as the answer.
import { computed, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import { answerCheck, type Check } from "../../net";
import PinBody from "./PinBody.vue";

const props = defineProps<{ ask: Check; open: boolean }>();
const emit = defineEmits<{ toggle: [] }>();
const busy = ref(false), error = ref(""), own = ref("");
const folds = computed(() => !!props.ask.detail || props.ask.options.length > 2);
async function answer(option: string, typed = false) {
  if (busy.value || !option.trim()) return;
  busy.value = true; error.value = "";
  const why = await answerCheck(props.ask.id, option.trim(), "", typed);
  if (!why && typed) own.value = "";
  if (why) error.value = `Not answered: ${why}`;
  busy.value = false;
}
</script>

<template>
  <div class="ask">
    <div class="head">
      <div class="top">
      <button type="button" class="q" :aria-expanded="open" :title="ask.question" @click="emit('toggle')">
        <Icon name="triangle-alert" :size="15" class="warn" /><span>{{ ask.question }}</span>
      </button>
      <button v-if="folds" type="button" class="cv" :aria-label="open ? 'Fold the question' : 'Show the whole question'" @click="emit('toggle')"><Icon name="chevron-down" :size="14" /></button>
      </div>
      <Transition name="opts">
        <span v-if="!open" class="opts">
          <button v-for="(o, n) in ask.options.slice(0, 2)" :key="o.label" type="button" class="opt" :class="{ first: n === 0 }" :disabled="busy" @click="answer(o.label)">{{ o.label }}</button>
        </span>
      </Transition>
    </div>
    <!-- the header shows the whole question, wrapped; the body adds the detail and every answer -->
    <PinBody :open="open">
      <div class="body">
        <p v-if="ask.detail" class="detail">{{ ask.detail }}</p>
        <div class="all">
          <button v-for="(o, n) in ask.options" :key="o.label" type="button" class="opt" :class="{ first: n === 0 }" :disabled="busy" @click="answer(o.label)">{{ o.label }}</button>
        </div>
        <form class="own" @submit.prevent="answer(own, true)">
          <input v-model="own" type="text" maxlength="500" placeholder="Type your own answer" :aria-label="`Your own answer to: ${ask.question}`" :disabled="busy" />
          <button type="submit" class="opt" :disabled="busy || !own.trim()">Send</button>
        </form>
      </div>
    </PinBody>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.ask{container-type:inline-size}
/* the question and the quick answers share a row while they fit; else the answers wrap under the question */
.head{display:flex;flex-wrap:wrap;align-items:flex-start;column-gap:8px;min-height:32px}
.top{display:flex;flex:1 1 14rem;align-items:flex-start;gap:8px;min-width:0}
.q{display:flex;flex:1;align-items:flex-start;gap:8px;min-width:0;min-height:32px;padding:6px 0;border:0;background:none;color:var(--an-ink);font:var(--an-font-card-title);text-align:left;cursor:pointer}
.q span{min-width:0;overflow-wrap:anywhere;white-space:normal}
.warn{flex:none;margin-top:1px;color:var(--an-pend)}
.opts{display:flex;flex:0 1 auto;flex-wrap:wrap;gap:6px;min-width:0;max-width:100%;margin-top:2px}
@container (max-width:30rem){.opts{flex-basis:100%;padding:0 0 4px 23px;margin-top:0}}
.all{display:flex;flex-wrap:wrap;gap:6px}
.own{display:flex;gap:6px;margin-top:8px}
.own input{flex:1;min-width:0;height:28px;padding:0 10px;border:0;border-radius:var(--an-radius-small);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-button-sm);outline:none}
.own input:focus{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--an-ink) 55%,transparent)}
.own input::placeholder{color:var(--an-muted)}
.opt{min-width:0;max-width:100%;min-height:28px;padding:4px 12px;white-space:normal;overflow-wrap:anywhere;text-align:left;border:0;border-radius:var(--an-radius-button);background:var(--an-ink-11);color:var(--an-ink);font:var(--an-font-button-sm);cursor:pointer}
.opt.first{background:var(--an-ink);color:var(--an-bg)}
.opt:disabled{opacity:.5;cursor:default}
.cv{display:grid;margin-top:2px;place-items:center;flex:none;width:24px;height:28px;padding:0;border:0;background:none;color:var(--an-muted);cursor:pointer}
.cv :deep(svg){transform:rotate(180deg);transition:transform var(--an-dur-pin) var(--an-ease-pin)}
.cv[aria-label="Fold the question"] :deep(svg){transform:none}
.body{display:flex;flex-direction:column;gap:8px;padding:6px 0 4px}
.detail{max-height:160px;margin:0;overflow:auto;font:var(--an-font-small);color:var(--an-muted);white-space:pre-wrap;overflow-wrap:anywhere}
.error{margin:0;padding:2px 0 4px;font:var(--an-font-small);color:var(--an-bad)}
/* the two quick answers fade as the body takes them over */
.opts-enter-active,.opts-leave-active{transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.opts-enter-from,.opts-leave-to{opacity:0}
.opts-leave-active{pointer-events:none}
</style>
