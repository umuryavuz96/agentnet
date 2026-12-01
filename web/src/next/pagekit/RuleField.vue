<script setup lang="ts">
// One rule of the routing form: label and hint on the left, the control for its type on the right.
import { ref } from "vue";
import Switch from "../ui/Switch.vue";
import Seg from "../ui/Seg.vue";
import AnButton from "../ui/AnButton.vue";
import Pick from "./Pick.vue";
import Icon from "../../ui/Icon.vue";
import { addBand, clamp, EFFORTS, fieldLabel, MODELS, type Band, type Field } from "./routing";

const p = defineProps<{ field: Field; value: any; changed: boolean }>();
const emit = defineEmits<{ set: [any] }>();
const word = ref("");
const num = (e: Event) => { const n = Number((e.target as HTMLInputElement).value); if (Number.isFinite(n)) emit("set", clamp(p.field, n)); (e.target as HTMLInputElement).value = String(Number.isFinite(n) ? clamp(p.field, n) : p.value); };
function addWord() { const w = word.value.trim().toLowerCase(); word.value = ""; if (w && !(p.value as string[]).includes(w)) emit("set", [...p.value, w]); }
const setBand = (i: number, k: keyof Band, v: unknown) => emit("set", (p.value as Band[]).map((b, j) => (j === i ? { ...b, [k]: v } : b)));
const opts = (l: string[]) => l.map((v) => ({ value: v, label: v }));
const enumItems = () => (p.field.options ?? []).map((o) => [o, o.replace("_", " ")] as const);
</script>

<template>
  <div class="an-rule" :class="{ changed, wide: field.type === 'bands' || field.type === 'string[]' }" :title="field.path">
    <div class="l">
      <span class="t">{{ fieldLabel(field) }}</span>
      <p v-if="field.hint">{{ field.hint }}</p>
      <p v-if="field.locked"><Icon name="lock" :size="11" /> {{ field.locked }}</p>
    </div>
    <input v-if="field.type === 'int' || field.type === 'float'" class="an-k-field n an-num" type="number" inputmode="decimal" :aria-label="fieldLabel(field)" :min="field.min" :max="field.max" :step="field.type === 'float' ? 0.05 : 1" :value="value" :disabled="!!field.locked" @change="num" />
    <Switch v-else-if="field.type === 'bool'" :model-value="!!value" :label="fieldLabel(field)" :disabled="!!field.locked" @update:model-value="emit('set', $event)" />
    <Seg v-else-if="field.type === 'enum'" :model-value="String(value)" :items="enumItems()" :label="fieldLabel(field)" @update:model-value="emit('set', $event)" />
    <div v-else-if="field.type === 'string[]'" class="chips">
      <span v-for="w in (value as string[])" :key="w">{{ w }}<button type="button" :aria-label="`Remove ${w}`" @click="emit('set', (value as string[]).filter((x) => x !== w))"><Icon name="x" :size="11" /></button></span>
      <input v-model="word" class="an-k-field w" placeholder="Add a word" :aria-label="`Add to ${fieldLabel(field)}`" maxlength="40" @keydown.enter.prevent="addWord" @blur="addWord" />
    </div>
    <div v-else-if="field.type === 'bands'" class="bands">
      <div v-for="(b, i) in (value as Band[])" :key="i" class="band">
        <span class="bl">{{ b.max_score === null ? "above" : "score ≤" }}</span>
        <input v-if="b.max_score !== null" class="an-k-field n an-num" type="number" :aria-label="`Band ${i + 1} score limit`" :value="b.max_score" @change="setBand(i, 'max_score', Number(($event.target as HTMLInputElement).value))" />
        <span v-else class="n an-num">{{ (value as Band[])[i - 1]?.max_score ?? 0 }}</span>
        <Pick :model-value="b.model" :items="opts(MODELS)" :label="`Band ${i + 1} model`" @update:model-value="setBand(i, 'model', $event)" />
        <Pick :model-value="b.effort" :items="opts(EFFORTS)" :label="`Band ${i + 1} effort`" @update:model-value="setBand(i, 'effort', $event)" />
        <AnButton small icon="x" :aria-label="`Remove band ${i + 1}`" :disabled="i === value.length - 1 || value.length < 2" @click="emit('set', (value as Band[]).filter((_, j) => j !== i))" />
      </div>
      <div><AnButton small icon="plus" :disabled="value.length >= 8" @click="emit('set', addBand(value))">Add Band</AnButton></div>
    </div>
  </div>
</template>

<style scoped>
.an-rule{position:relative;display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0;min-height:44px;padding:6px 0;border-top:1px solid var(--an-ink-8)}
.an-rule.changed::before{content:"";position:absolute;left:-10px;top:50%;width:5px;height:5px;margin-top:-2.5px;border-radius:50%;background:var(--an-pend)}
.an-rule.wide{flex-direction:column;align-items:stretch}
.l{display:flex;flex-direction:column;gap:2px;min-width:0}
.t{font:var(--an-font-small)}
p{margin:0;font:var(--an-font-note);color:var(--an-muted);overflow-wrap:anywhere}
.n{width:84px;flex:none;text-align:right}
.chips{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.chips span{display:inline-flex;align-items:center;gap:2px;padding:0 2px 0 9px;border-radius:999px;background:var(--an-ink-8);font:var(--an-font-chip)}
.chips button{display:inline-grid;place-items:center;width:26px;height:26px;border:0;border-radius:50%;background:none;color:var(--an-muted);cursor:pointer}
.w{width:140px;min-height:30px;padding:4px 10px}
.bands{display:flex;flex-direction:column;gap:6px}
.band{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.bl{width:52px;font:var(--an-font-meta);color:var(--an-muted)}
.band .n{width:64px}
</style>
