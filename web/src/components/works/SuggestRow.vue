<script setup lang="ts">
// "Track ABC-123 as a work?" in the to-do strip over the composer: one row (icon, question with the title under it, buttons) in the Sidekick's
// green wash (AGENT-691). Any button answers it and the row leaves (TodoStrip.vue closes the gap); Not now mutes that key in
// this chat and the toast holds the Undo.
import { ref } from "vue";
import Icon from "../../ui/Icon.vue";
import RowShell from "../../next/chat/RowShell.vue";
import { answerSuggestion } from "../../works/store";
import { openWork } from "../../works/panel";
import { suggestText, type Suggestion } from "../../works/view";
import { toast } from "../../ui/api";

const props = defineProps<{ s: Suggestion }>();
const busy = ref(false);
const say = (e: unknown) => toast((e as Error).message);
async function act(op: "yes" | "no") {
  if (busy.value) return;
  busy.value = true;
  const { id, label } = props.s;
  try {
    const w = await answerSuggestion(id, op);
    if (op === "yes" && w) openWork(w.id);
    else if (op === "no") toast(`Not tracking ${label} in this chat.`, { label: "Undo", run: () => void answerSuggestion(id, "undo").catch(say) }, 6000);
  } catch (e) { say(e); } finally { busy.value = false; }
}
</script>

<template>
  <RowShell>
    <section class="sr" :data-sg="s.id" role="group" :aria-label="suggestText(s)">
      <span class="sr-i" aria-hidden="true"><Icon name="clipboard-list" :size="16" /></span>
      <div class="sr-t">
        <p class="sr-q">Track <span class="sr-k">{{ s.label }}</span> as a work?</p>
        <p v-if="s.title && s.title !== s.label" class="sr-d" :title="s.title">{{ s.title }}</p>
      </div>
      <div class="sr-acts">
        <button type="button" class="sr-b go" :disabled="busy" @click="act('yes')">Track<kbd>↩</kbd></button>
        <button type="button" class="sr-b" :disabled="busy" @click="act('no')">Not now</button>
      </div>
    </section>
  </RowShell>
</template>

<style scoped>
/* concentric: card radius 16, padding 8, icon tile and buttons radius 8 */
.sr{--th:150;--thl:78%;display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:8px;border-radius:16px;background:linear-gradient(105deg,hsl(var(--th) 70% 48% / .2),hsl(var(--th) 70% 48% / .07)),var(--an-card);box-shadow:inset 0 0 0 .75px var(--an-ink-12),0 6px 14px color-mix(in srgb,var(--an-shade) 30%,transparent);color:var(--ink)}
.sr-i{display:grid;flex:none;place-items:center;width:32px;height:32px;border-radius:8px;background:hsl(var(--th) 70% 48% / .22);color:hsl(var(--th) 85% var(--thl))}
/* light: the glyph is pale on a pale tile at 78 %, so it takes the dark lightness (34 %, the agent hue in light) */
:root[data-theme="light"] .sr{--thl:34%}
.sr-t{flex:1 1 180px;min-width:0}
.sr-q{margin:0;font:600 14px/20px var(--body);overflow-wrap:anywhere}
.sr-d{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:400 12.5px/18px var(--body);color:var(--muted)}
.sr-k{padding:1px 6px;border-radius:6px;background:color-mix(in srgb,var(--ink) 10%,transparent);font:500 13.5px var(--mono)}
.sr-acts{display:flex;gap:6px;margin-left:auto}
.sr-b{position:relative;display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 14px;border:0;border-radius:8px;background:color-mix(in srgb,var(--ink) 11%,transparent);color:var(--ink);font:600 13px/1 var(--body);cursor:pointer;transition:background .14s,transform .14s}
.sr-b::after{content:"";position:absolute;inset:-6px 0}
.sr-b.go{background:color-mix(in srgb,var(--ink) 26%,transparent)}
.sr-b:hover{background:color-mix(in srgb,var(--ink) 20%,transparent)}
.sr-b.go:hover{background:color-mix(in srgb,var(--ink) 36%,transparent)}
.sr-b:active{transform:scale(.97)}
.sr-b:disabled{opacity:.5;cursor:default}
.sr-b:focus-visible{outline:2px solid var(--sel);outline-offset:2px}
.sr-b kbd{font:500 12px var(--mono);color:var(--muted)}
/* a phone-wide strip keeps the question and its buttons on one line */
@container (max-width:420px){.sr-i,.sr-b kbd{display:none}.sr-t{flex-basis:120px;padding-left:4px}.sr-b{padding:0 12px}}
@media (prefers-reduced-motion:reduce){.sr-b{transition:none}}
</style>
