<script setup lang="ts">
// The Instructions tab. An agent: its identity's text (read only), or its own version of it ("Use its own version", with
// a way back), and its additional rules. An identity: its text and its rules, both editable. The base: its rules only.
import { computed } from "vue";
import AnButton from "../ui/AnButton.vue";
import Md from "../pagekit/Md.vue";
import type { Draft, Level, SetupView } from "../pagekit/standing";

const p = defineProps<{ level: Level; view: SetupView; draft: Draft; errs: Record<string, string> }>();
const ownOn = computed(() => p.draft.text.own !== null);
function useOwn() { p.draft.text.own = p.draft.text.own ?? p.view.text.identity; }
function back() { p.draft.text.own = null; }
const textErr = computed(() => p.errs.text || p.errs.own || p.errs.identity_text || "");
</script>

<template>
  <div class="ins">
    <section v-if="level !== 'base'" class="as-card grow">
      <h3 class="as-h">
        <template v-if="level === 'identity'">The identity's text</template>
        <template v-else-if="ownOn">Its own version of the identity's text</template>
        <template v-else>The identity's text <span class="n">read only</span></template>
        <span class="grow" />
        <AnButton v-if="level === 'agent' && !ownOn" small icon="pen" @click="useOwn">Use its own version</AnButton>
        <AnButton v-else-if="level === 'agent'" small icon="rotate-ccw" @click="back">Follow the identity again</AnButton>
      </h3>
      <p v-if="level === 'agent'" class="as-sub">{{ ownOn ? "It keeps this text when the identity changes. Go back to follow the identity's changes again." : "It follows the identity: a change of the identity's text counts here at the next start." }}</p>
      <textarea v-if="level === 'identity'" v-model="draft.text.identity" class="as-in mono txt" :class="{ bad: textErr }" aria-label="The identity's text" />
      <textarea v-else-if="ownOn" v-model="draft.text.own" class="as-in mono txt" :class="{ bad: textErr }" aria-label="Its own version of the identity's text" />
      <div v-else class="ro"><Md v-if="view.text.identity" :text="view.text.identity" /><p v-else class="as-none">The identity has no text.</p></div>
      <p v-if="textErr" class="as-bad" role="alert">{{ textErr }}</p>
    </section>
    <section class="as-card rules" :class="{ grow: level === 'base' }">
      <h3 class="as-h">Additional rules</h3>
      <p class="as-sub">{{ level === "base" ? "Rules for every agent, before its identity's text." : level === "identity" ? "Rules on top of the text, for every agent of this identity." : "Rules on top of the identity, for this agent only." }}</p>
      <textarea v-model="draft.text.rules" class="as-in mono" :class="{ bad: errs.rules, txt: level === 'base' }" rows="5" aria-label="Additional rules" placeholder="Answer in two lines." />
      <p v-if="errs.rules" class="as-bad" role="alert">{{ errs.rules }}</p>
    </section>
  </div>
</template>

<style scoped>
.ins{display:flex;flex-direction:column;gap:12px;height:100%;min-height:0}
.grow{flex:1 1 auto;min-height:0}
.as-h .grow{flex:1}
.txt{flex:1;min-height:200px}
.ro{flex:1;min-height:0;overflow:auto;padding:8px 10px;border-radius:var(--an-r-in);background:var(--an-sx-fill);font:var(--an-font-sx-v);color:var(--an-ink)}
.rules:not(.grow){flex:none}
.rules.grow{display:flex;flex-direction:column}
</style>
