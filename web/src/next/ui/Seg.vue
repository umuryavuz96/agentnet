<script setup lang="ts" generic="T extends string">
// Segmented switch (canvas mac.css ".sgc"): one round track, the current item on a lighter fill that slides between
// items. fill: items share the width. Arrow keys move.
import { computed, nextTick, onMounted, ref, watch } from "vue";
const p = defineProps<{ items: readonly (readonly [T, string])[]; modelValue: T; fill?: boolean; label?: string }>();
const emit = defineEmits<{ "update:modelValue": [T] }>();
const root = ref<HTMLElement | null>(null);
const knob = ref({ x: 0, w: 0, ready: false });
const idx = computed(() => p.items.findIndex(([v]) => v === p.modelValue));
function place() {
  const el = root.value?.querySelectorAll<HTMLElement>("button")[idx.value];
  if (el) knob.value = { x: el.offsetLeft, w: el.offsetWidth, ready: true };
}
onMounted(() => { place(); new ResizeObserver(place).observe(root.value!); });
watch(() => [p.modelValue, p.items], () => nextTick(place));
function key(e: KeyboardEvent) {
  const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
  if (!d) return;
  e.preventDefault();
  const n = p.items[(idx.value + d + p.items.length) % p.items.length];
  emit("update:modelValue", n[0]);
  nextTick(() => root.value?.querySelectorAll<HTMLElement>("button")[p.items.indexOf(n)]?.focus());
}
</script>

<template>
  <div ref="root" class="an-seg" :class="{ fill }" role="tablist" :aria-label="label" @keydown="key">
    <span class="knob" :class="{ ready: knob.ready }" :style="{ transform: `translateX(${knob.x}px)`, width: knob.w + 'px' }" aria-hidden="true" />
    <button v-for="[v, t] in items" :key="v" type="button" role="tab" :aria-selected="v === modelValue" :tabindex="v === modelValue ? 0 : -1" :class="{ on: v === modelValue }" @click="emit('update:modelValue', v)">{{ t }}</button>
  </div>
</template>

<style scoped>
/* a capsule of capsules (canvas mac.css ".sgc"): 28 high, quiet dividers between items that are not picked */
.an-seg{position:relative;display:inline-flex;height:28px;border-radius:var(--an-radius-seg);background:var(--an-ink-8);flex:none}
.an-seg.fill{display:flex}
.an-seg.fill button{flex:1 1 0;padding:0 4px}
.knob{position:absolute;top:0;left:0;height:28px;border-radius:var(--an-radius-seg);background:var(--an-ink-14);opacity:0}
.knob.ready{opacity:1;transition:transform var(--an-dur-hover) var(--an-ease-hover),width var(--an-dur-hover) var(--an-ease-hover)}
button{position:relative;height:28px;padding:0 16px;border:0;background:none;color:var(--an-ink);font:var(--an-font-button);font-weight:500;white-space:nowrap;cursor:pointer;border-radius:var(--an-radius-seg)}
button+button:not(.on)::before{content:"";position:absolute;left:0;top:7px;bottom:7px;width:1px;background:var(--an-ink-14)}
button.on+button::before{display:none}
</style>
