<script setup lang="ts">
// Canvas switch (Theme.swift ANSwitchStyle): 34 x 20, on = green, off = ink 18 %, white knob 16; snappy .18.
// The row around it names it: pass label for screen readers.
defineProps<{ modelValue: boolean; label: string; disabled?: boolean }>();
defineEmits<{ "update:modelValue": [boolean] }>();
</script>

<template>
  <button type="button" role="switch" class="an-sw" :aria-checked="modelValue" :aria-label="label" :disabled="disabled" :aria-disabled="disabled || undefined" @click="$emit('update:modelValue', !modelValue)" />
</template>

<style scoped>
.an-sw{position:relative;width:34px;height:20px;padding:0;border:0;border-radius:999px;background:var(--an-ink-18);cursor:pointer;flex:none;transition:background .18s var(--an-ease-hover)}
.an-sw::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--an-knob);box-shadow:var(--an-shadow-knob);transition:transform .18s var(--an-ease-pop)}
.an-sw[aria-checked="true"]{background:var(--an-on)}
.an-sw[aria-checked="true"]::after{transform:translateX(14px)}
.an-sw:disabled{opacity:.5;pointer-events:none}
@media (prefers-reduced-motion:reduce){.an-sw,.an-sw::after{transition:none}}
</style>
