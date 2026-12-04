<script setup lang="ts">
// "Track ABC-123 as a work?" under the chat message that named the key, drawn as the green tile of design page 10 "Button and
// pick-up" (gap row E2). Track makes one work and opens its panel; Not now mutes that key in this chat and leaves an Undo in the
// same place, so the feed does not move.
import { ref } from "vue";
import { answerSuggestion } from "../../works/store";
import { openWork } from "../../works/panel";
import { suggestText, type Suggestion } from "../../works/view";
import { toast } from "../../ui/api";

const props = defineProps<{ s: Suggestion }>();
const busy = ref(false);
async function act(op: "yes" | "no" | "undo") {
  if (busy.value) return;
  busy.value = true;
  try { const w = await answerSuggestion(props.s.id, op); if (op === "yes" && w) openWork(w.id); }
  catch (e) { toast((e as Error).message); } finally { busy.value = false; }
}
</script>

<template>
  <section class="sr" :data-state="s.state" role="group" :aria-label="suggestText(s)">
    <h3 class="sr-l">Pick-up, asked in the chat</h3>
    <template v-if="s.state === 'open'">
      <p class="sr-q">Track <span class="sr-k">{{ s.label }}</span> as a work?</p>
      <div class="sr-acts">
        <button type="button" class="sr-b go" :disabled="busy" @click="act('yes')">Track<kbd>↩</kbd></button>
        <button type="button" class="sr-b" :disabled="busy" @click="act('no')">Not now</button>
      </div>
    </template>
    <template v-else>
      <p class="sr-q muted">Not tracking {{ s.label }} in this chat.</p>
      <div class="sr-acts"><button type="button" class="sr-b" :disabled="busy" @click="act('undo')">Undo</button></div>
    </template>
  </section>
</template>

<style scoped>
/* a Sidekick tile (components/works/tile.css numbers): radius 16, padding 14, the green wash, the label 12.5/600 */
.sr{--th:150;display:flex;flex-direction:column;gap:12px;max-width:580px;margin:4px 0 8px;padding:14px;border-radius:16px;background:linear-gradient(165deg,hsl(var(--th) 70% 48% / .2),hsl(var(--th) 70% 48% / .07)),var(--tile);color:var(--ink)}
.sr[data-state="no"]{--th:0;background:var(--tile)}
.sr-l{margin:0;font:600 12.5px/16px var(--body);color:hsl(var(--th) 85% 78%)}
.sr[data-state="no"] .sr-l{color:var(--muted)}
.sr-q{margin:0;font:600 15.5px/21px var(--body);overflow-wrap:anywhere}
.sr-q.muted{color:var(--muted);font-weight:500}
.sr-k{padding:1px 6px;border-radius:6px;background:color-mix(in srgb,var(--ink) 10%,transparent);font:500 13.5px var(--mono)}
.sr-acts{display:flex;flex-wrap:wrap;gap:8px}
.sr-b{position:relative;display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 14px;border:0;border-radius:999px;background:color-mix(in srgb,var(--ink) 11%,transparent);color:var(--ink);font:600 13px/1 var(--body);cursor:pointer;transition:background .14s,transform .14s}
.sr-b::after{content:"";position:absolute;inset:-6px 0}
.sr-b.go{background:color-mix(in srgb,var(--ink) 26%,transparent)}
.sr-b:hover{background:color-mix(in srgb,var(--ink) 20%,transparent)}
.sr-b.go:hover{background:color-mix(in srgb,var(--ink) 36%,transparent)}
.sr-b:active{transform:scale(.97)}
.sr-b:disabled{opacity:.5;cursor:default}
.sr-b:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.sr-b kbd{font:500 12px var(--mono);color:var(--muted)}
@media (prefers-reduced-motion:reduce){.sr-b{transition:none}}
</style>
