<script setup lang="ts">
// The capsule under a map card's bottom edge: something waits on the owner (cardAsk.ts). A permission prompt has its line
// and the chat card's own choices; a question has its text alone. The text opens the agent's chat, a choice answers there
// and then. It lies outside the node's box, so no card moves when it comes or goes.
// Radii: the capsule is 14, padding 7, no border, so a choice is 7.
import { computed, ref, watch } from "vue";
import type { CardAsk } from "../cardAsk";
import { answerPermit } from "../next/chat/permitAnswer";
import { permitCall, permitSummary, rowName } from "../next/chat/toolText";

const props = defineProps<{ agent: string; ask: CardAsk | null }>();
const emit = defineEmits<{ open: [] }>();
const permit = computed(() => (props.ask?.kind === "permit" ? props.ask.permit : null));
// the long "always allow …" choice goes last, so Yes and No stay together near the card
const options = computed(() => [...(permit.value?.options ?? [])].sort((a, b) => Number(a.id === "always") - Number(b.id === "always")));
const line = computed(() => {
  const a = props.ask; if (!a) return "";
  if (a.kind === "question") return a.text;
  if (a.permit.ask) return a.permit.ask;
  const call = permitCall(a.permit), n = rowName(call);
  return `Allow ${[n.verb, permitSummary(call) || n.object].filter(Boolean).join(": ")}?`;
});
const sent = ref(""), error = ref("");
// a pane dialog can change its choices under the card, and another prompt can take this one's place
watch(() => permit.value && `${permit.value.id} ${permit.value.options.map((o) => o.id).join(" ")}`, () => { sent.value = ""; error.value = ""; });
async function tap(option: string) {
  const p = permit.value; if (!p || sent.value) return;
  sent.value = option; error.value = "";
  const why = await answerPermit(props.agent, p.id, option);
  if (why) { error.value = `Not answered: ${why}`; sent.value = ""; }
  else if (p.pane) setTimeout(() => (sent.value = ""), 3_000); // as the chat card: the same dialog may be asked again
}
</script>

<template>
  <Transition name="mask">
    <div v-if="ask" class="mapask" data-ask @click.stop="emit('open')" @pointerdown.stop @dblclick.stop>
      <div class="maskin">
        <button type="button" class="maskq" :title="permit?.detail || line" :aria-label="`Open ${agent} chat: ${line}`">{{ line }}</button>
        <div v-if="permit" class="maskopts" role="group" :aria-label="line">
          <button v-for="(o, i) in options" :key="o.id" type="button" :class="['maskopt', { first: i === 0, always: o.id === 'always' }]" :disabled="!!sent" :aria-busy="sent === o.id" :title="o.label" @click.stop="tap(o.id)">{{ o.label }}</button>
        </div>
        <p v-if="error" class="maskerr" role="alert">{{ error }}</p>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
/* the slot starts at the card's drawn bottom edge and clips there, so the capsule comes out from under it */
.mapask{position:absolute;left:16px;width:calc(var(--cw) - 32px);top:calc(100% + var(--mgrow,0px));overflow:hidden;padding-bottom:8px;cursor:pointer;text-align:left}
.maskin{display:flex;flex-direction:column;gap:6px;padding:7px;border-radius:0 0 14px 14px;background:color-mix(in srgb,var(--warn) 13%,var(--cd));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--warn) 45%,transparent)}
.maskq{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;min-width:0;margin:0;padding:0 4px;border:0;border-radius:7px;background:none;color:var(--ink);font:500 12.5px/17px var(--body);text-align:left;overflow-wrap:anywhere;cursor:pointer}
.maskopts{display:flex;flex-wrap:wrap;gap:6px}
.maskopt{flex:1 1 56px;min-width:56px;max-width:100%;min-height:28px;padding:5px 10px;border:0;border-radius:7px;background:color-mix(in srgb,var(--ink) 11%,transparent);color:var(--ink);font:600 12px/16px var(--body);overflow-wrap:anywhere;cursor:pointer;transition:transform .14s cubic-bezier(.23,1,.32,1),opacity .14s ease}
.maskopt.always{flex-basis:100%}
.maskopt.first{background:var(--ink);color:var(--cd)}
.maskopt:active:not(:disabled){transform:scale(.97)}
.maskopt:disabled{opacity:.5;cursor:default}
.maskopt:focus-visible,.maskq:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.maskerr{margin:0;padding:0 4px;color:var(--bad);font-size:12px;line-height:16px}
.mask-enter-active .maskin{transition:transform .24s cubic-bezier(.23,1,.32,1),opacity .24s cubic-bezier(.23,1,.32,1)}
.mask-leave-active{pointer-events:none}
.mask-leave-active .maskin{transition:transform .16s cubic-bezier(.23,1,.32,1),opacity .16s ease}
.mask-enter-active,.mask-leave-active{transition:opacity .24s linear}
.mask-leave-active{transition-duration:.16s}
.mask-enter-from .maskin,.mask-leave-to .maskin{transform:translateY(-100%);opacity:0}
.mask-enter-from,.mask-leave-to{opacity:.99}
@media (prefers-reduced-motion:reduce){.mask-enter-from .maskin,.mask-leave-to .maskin{transform:none}.maskopt:active:not(:disabled){transform:none}}
</style>
