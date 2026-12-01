<script setup lang="ts">
// The canvas button (Theme.swift ANButtonStyle): 36 high (small 32), a capsule, ink 8 % fill; primary ink fill;
// danger red at 12 %. Pressed scales to .97.
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";
withDefaults(defineProps<{ kind?: "plain" | "primary" | "danger"; small?: boolean; icon?: IconName; disabled?: boolean; type?: "button" | "submit" }>(), { kind: "plain", type: "button" });
</script>

<template>
  <button :type="type" class="an-btn" :class="[kind, { small }]" :disabled="disabled" :aria-disabled="disabled || undefined"><Icon v-if="icon" :name="icon" :size="small ? 13 : 14" /><slot /></button>
</template>

<style scoped>
.an-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:36px;padding:0 14px;border:0;border-radius:999px;background:var(--an-ink-8);color:var(--an-ink);font:var(--an-font-button);white-space:nowrap;cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover),opacity var(--an-dur-hover) var(--an-ease-hover)}
.an-btn.small{height:32px;padding:0 11px;font:var(--an-font-button-sm)}
.an-btn.primary{background:var(--an-ink);color:var(--an-bg)}
.an-btn.danger{background:var(--an-soft-bad);color:var(--an-bad)}
.an-btn:hover:not(:disabled){opacity:.88}
.an-btn:active:not(:disabled){transform:scale(var(--an-press))}
.an-btn:disabled{opacity:.5;pointer-events:none}
</style>
