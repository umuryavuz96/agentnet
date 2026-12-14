<script setup lang="ts">
// The Proof tab: which proof this level's agents deliver at the end of a job (docs/research/proof-setting.md). The kinds are
// checkboxes (more than one), "check at" is each job or each step, and one taste line. An agent that has no setting of its own
// shows where its setting comes from, and an agent with its own setting can go back to the identity's.
import { computed } from "vue";
import AnButton from "../ui/AnButton.vue";
import Seg from "../ui/Seg.vue";
import { AT_ITEMS, fromWord, PROOF_KINDS, PROOF_LABEL, TASTE_MAX, withAt, withKind, withTaste, type Proof, type ProofFrom, type ProofKind } from "../pagekit/proof";
import type { Level } from "../pagekit/standing";

const p = defineProps<{ level: Level; proof: Proof | null; /** an agent: where its setting comes from now */ from: ProofFrom | null; err?: string; busy?: boolean }>();
const emit = defineEmits<{ "update:proof": [Proof | null]; reset: [] }>();
const on = (k: ProofKind) => !!p.proof?.kinds.includes(k);
const at = computed({ get: () => p.proof?.at ?? "job", set: (v: Proof["at"]) => p.proof && emit("update:proof", withAt(p.proof, v)) });
const taste = computed(() => p.proof?.taste ?? "");
const inherited = computed(() => p.level === "agent" && p.from !== null && p.from !== "agent");
</script>

<template>
  <div class="pf">
    <section class="as-card" aria-label="Proof">
      <h3 class="as-h">Proof to deliver</h3>
      <p class="as-sub">{{ level === "agent" ? "What this agent shows when it closes a job." : level === "identity" ? "What every agent of this identity shows when it closes a job, unless it has its own setting." : "What every agent shows when it closes a job, unless its identity or it has its own setting." }}</p>
      <p v-if="level === 'agent' && from" class="as-line from" role="status">
        <span class="as-v">Comes from: {{ fromWord(from) }}</span>
        <AnButton v-if="from === 'agent'" small :disabled="busy" @click="emit('reset')">Use the identity's setting</AnButton>
      </p>
      <p v-if="inherited" class="as-sub">Change a box below to give this agent a setting of its own.</p>
      <div class="kinds" role="group" aria-label="Kinds of proof">
        <label v-for="k in PROOF_KINDS" :key="k" class="pick"><input type="checkbox" :checked="on(k)" @change="emit('update:proof', withKind(proof, k, ($event.target as HTMLInputElement).checked))" /><b>{{ PROOF_LABEL[k] }}</b></label>
      </div>
      <p v-if="!proof" class="as-sub">No box is ticked: no proof is asked.</p>
      <div class="as-field">
        <span class="as-lbl">Check at</span>
        <Seg v-model="at" class="atseg" :items="AT_ITEMS" label="Check proof at" />
      </div>
      <label class="as-field">
        <span class="as-lbl">Taste <span class="as-sub">{{ taste.length }} of {{ TASTE_MAX }}</span></span>
        <input class="as-in" :value="taste" :maxlength="TASTE_MAX" :disabled="!proof" placeholder="For example: dark theme shots at 1920" aria-label="Taste line" @input="proof && emit('update:proof', withTaste(proof, ($event.target as HTMLInputElement).value))" />
      </label>
      <p v-if="err" class="as-bad" role="alert">{{ err }}</p>
    </section>
  </div>
</template>

<style scoped>
.pf{display:flex;flex-direction:column;gap:12px}
.kinds{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:2px 12px}
.pick{display:flex;align-items:center;gap:10px;min-width:0;min-height:44px;cursor:pointer}
.pick input{width:16px;height:16px;flex:none;margin:0;accent-color:var(--an-sel)}
.pick b{font:var(--an-font-sx-k);color:var(--an-ink)}
.from{justify-content:space-between;padding:8px 0;border-top:1px solid var(--an-sx-edge);border-bottom:1px solid var(--an-sx-edge);margin:0}
.as-v{font:var(--an-font-sx-v);color:var(--an-ink)}
.atseg{max-width:260px}
</style>
