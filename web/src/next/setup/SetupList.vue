<script setup lang="ts">
// The rows and, under them, one output panel for the current row: the command before, live lines during, the last error
// lines after a failure. Row heights and the panel's place never change with a state, so the list cannot jump.
import { computed, nextTick, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import { buttonOf, currentIndex, detailOf, stateWord, titleOf, whyOf } from "./setup";
import { installRow, setup } from "./useSetup";

const platform = computed(() => setup.view?.platform ?? "darwin");
const current = computed(() => currentIndex(setup.rows));
const rows = computed(() => setup.rows.map((r, i) => {
  const locked = r.state !== "done" && i !== current.value;
  return { r, locked, current: i === current.value, word: stateWord(r, locked), button: buttonOf(r, locked, setup.view?.busy ?? null, !!setup.sending) };
}));
const open = computed(() => (current.value < 0 ? null : setup.rows[current.value]!));
const detail = computed(() => (open.value ? detailOf(open.value) : null));

const out = ref<HTMLElement | null>(null);
// the newest line stays in sight, also when another row's panel takes over
watch(() => `${open.value?.id}\n${detail.value?.lines.join("\n")}`, () => void nextTick(() => { if (out.value) out.value.scrollTop = out.value.scrollHeight; }), { immediate: true });

const copied = ref("");
async function copy(command: string) {
  try { await navigator.clipboard.writeText(command); copied.value = command; setTimeout(() => (copied.value = ""), 1600); }
  catch { copied.value = ""; }
}
</script>

<template>
  <div class="su-list">
    <ol class="rows" aria-label="What this machine needs">
      <li v-for="(x, i) in rows" :key="x.r.id" class="row" :class="[x.r.state, { current: x.current, locked: x.locked }]" :data-row="x.r.id" :data-state="x.r.state" :style="{ '--i': i }" :aria-current="x.current ? 'step' : undefined">
        <span class="mark" aria-hidden="true">
          <Icon v-if="x.r.state === 'done'" name="check" :size="13" />
          <Icon v-else-if="x.r.state === 'failed'" name="x" :size="13" />
          <Icon v-else-if="x.r.state === 'installing'" class="spin" name="loader" :size="15" />
          <i v-else />
        </span>
        <span class="text"><b>{{ titleOf(x.r.id, platform) }}</b><small>{{ whyOf(x.r.id, platform) }}</small></span>
        <span class="word">{{ x.word }}</span>
        <span class="act"><AnButton v-if="x.button" small :kind="x.button.primary ? 'primary' : 'plain'" :disabled="x.button.disabled" :aria-label="`${x.button.label}: ${titleOf(x.r.id, platform)}`" @click="installRow(x.r.id)">{{ x.button.label }}</AnButton></span>
        <span class="prog" aria-hidden="true"><i /></span>
        <span v-if="i < rows.length - 1" class="wire" aria-hidden="true"><i /></span>
      </li>
    </ol>
    <section v-if="detail" class="out" :class="{ bad: detail.bad }" aria-label="Output">
      <header><span class="say" aria-live="polite">{{ detail.head }}</span><AnButton small icon="copy" @click="copy(detail.command)">{{ copied === detail.command ? "Copied" : "Copy command" }}</AnButton></header>
      <pre ref="out" tabindex="0" :aria-label="`Lines for ${open ? titleOf(open.id, platform) : ''}`">{{ detail.lines.join("\n") }}</pre>
    </section>
    <section v-else-if="rows.length" class="out ready" aria-label="Output"><p role="status">Everything is ready.</p></section>
  </div>
</template>

<style scoped>
.su-list{display:flex;flex-direction:column;gap:12px;min-height:0;overflow-y:auto}
.rows{flex:none;margin:0;padding:0;list-style:none}
.row{position:relative;display:grid;grid-template-columns:24px minmax(0,1fr) 104px 112px;align-items:center;column-gap:12px;height:64px;padding:0 10px}
/* the current row's ground fades in and out in place */
.row::before{content:"";position:absolute;inset:2px 0;border-radius:var(--an-radius-card);background:var(--an-ink-6);opacity:0;transition:opacity var(--an-dur-row) var(--an-ease-row)}
.row.current::before{opacity:1}
.row > *{position:relative}
.mark{z-index:1;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--an-ink-20);color:var(--an-muted)}
.mark i{width:6px;height:6px;border-radius:50%;background:var(--an-ink-20)}
.current .mark{box-shadow:inset 0 0 0 1.5px var(--an-ink)}
.current .mark i{background:var(--an-ink)}
.done .mark{background:var(--an-on);box-shadow:none;color:var(--an-bg);animation:su-pop var(--an-dur-spring) var(--an-ease-spring) both;animation-delay:calc(var(--i) * var(--an-stagger))}
.failed .mark{background:var(--an-bad);box-shadow:none;color:var(--an-bg)}
.installing .mark{box-shadow:none;color:var(--an-sel)}
.installing .mark i{background:none}
.spin{animation:su-spin .9s linear infinite}
.text{display:flex;flex-direction:column;gap:2px;min-width:0}
.text b{font:var(--an-font-who)}
.text small{font:var(--an-font-note);color:var(--an-muted)}
.locked .text b{color:var(--an-muted)}
.word{font:var(--an-font-button-sm);color:var(--an-muted);text-align:right;white-space:nowrap}
.done .word{color:var(--an-on)}
.failed .word{color:var(--an-bad)}
.installing .word{color:var(--an-sel)}
.act{display:flex;justify-content:flex-end}
.act :deep(.an-btn){position:relative;min-width:88px}
.act :deep(.an-btn)::after{content:"";position:absolute;inset:-6px -4px}
/* live progress: a short light running along the row's lower edge */
.row > .prog{position:absolute;left:46px;right:10px;bottom:4px;height:2px;overflow:hidden;border-radius:2px;opacity:0;transition:opacity var(--an-dur-row) var(--an-ease-row)}
.installing > .prog{opacity:1;background:var(--an-ink-8)}
.prog i{display:block;width:30%;height:100%;border-radius:2px;background:var(--an-sel);transform:translateX(-100%)}
.installing .prog i{animation:su-run 1.6s var(--an-ease-page) infinite}
/* the wire from a mark to the next one lights green when its row is done, like a lit fibre on the map */
.row > .wire{position:absolute;left:21px;top:calc(50% + 14px);width:2px;height:36px;background:var(--an-ink-11)}
.wire i{display:block;width:100%;height:100%;background:var(--an-on);transform:scaleY(0);transform-origin:top;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
.done .wire i{transform:scaleY(1)}
.out{flex:1;display:flex;flex-direction:column;gap:8px;min-height:128px;padding:10px 12px 12px;border-radius:var(--an-radius-tool);background:var(--an-bg);box-shadow:inset 0 0 0 .75px var(--an-ink-12)}
.out header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex:none}
.say{min-width:0;font:var(--an-font-small);overflow-wrap:anywhere}
.bad .say{color:var(--an-bad)}
.out :deep(.an-btn){flex:none;min-width:136px}
pre{flex:1;min-height:0;margin:0;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--an-font-code);color:var(--an-muted);user-select:text}
.bad pre{color:var(--an-ink)}
.ready{align-items:center;justify-content:center}
.ready p{margin:0;font:var(--an-font-who);color:var(--an-on)}
@keyframes su-pop{from{transform:scale(.55);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes su-spin{to{transform:rotate(1turn)}}
@keyframes su-run{from{transform:translateX(-100%)}to{transform:translateX(340%)}}
/* a phone-width window: the state word stands above the button */
@media (max-width:560px){
  .row{grid-template-columns:24px minmax(0,1fr) 92px;grid-template-rows:1fr 1fr;column-gap:8px;height:80px;padding:0 4px}
  .row > .mark,.row > .text{grid-row:1 / span 2}
  .row > .word{grid-column:3;grid-row:1;align-self:end;padding-bottom:2px}
  .row > .act{grid-column:3;grid-row:2;align-self:start}
  .row > .prog{left:36px;right:4px}
  .row > .wire{left:15px;height:52px}
  .out header{flex-wrap:wrap}
}
@media (prefers-reduced-motion:reduce){
  .done .mark,.spin,.installing .prog i{animation:none}
  .installing .prog i{width:100%;transform:none;opacity:.5}
  .row::before,.row > .prog,.wire i{transition:none}
}
</style>
