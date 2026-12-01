<script setup lang="ts">
// One item in Caps (Theme.swift CapButton): min 28, pad 10 with a title; current = ink 14 % fill, primary = ink fill;
// an optional state dot (7) and count badge.
import Icon from "../../ui/Icon.vue";
import type { IconName } from "../../ui/icons";
import CountBadge from "./CountBadge.vue";
const p = withDefaults(defineProps<{ title?: string; icon?: IconName; kind?: "plain" | "current" | "primary"; dot?: string; count?: string | number; label?: string; disabled?: boolean }>(), { kind: "plain" });
defineEmits<{ click: [MouseEvent] }>();
</script>

<template>
  <button type="button" class="an-cb" :class="[kind, { icon: !title }]" :aria-label="label ?? title" :aria-pressed="kind === 'current' ? true : undefined" :disabled="disabled" :aria-disabled="disabled || undefined" @click="$emit('click', $event)">
    <i v-if="dot" class="dot" :style="{ background: dot }" />
    <Icon v-if="icon" :name="icon" :size="13" />
    <span v-if="title">{{ title }}</span>
    <CountBadge v-if="p.count != null && p.count !== ''" :text="String(p.count)" />
  </button>
</template>

<style scoped>
.an-cb{display:inline-flex;align-items:center;gap:6px;min-width:28px;height:28px;padding:0 10px;border:0;border-radius:999px;background:transparent;color:var(--an-ink);font:var(--an-font-button);white-space:nowrap;cursor:pointer;transition:background var(--an-dur-hover) var(--an-ease-hover),transform var(--an-dur-hover) var(--an-ease-hover)}
.an-cb.icon{padding:0;justify-content:center}
.an-cb:hover:not(:disabled){background:var(--an-ink-7)}
.an-cb.current{background:var(--an-ink-14)}
.an-cb.primary{background:var(--an-ink);color:var(--an-bg)}
.an-cb:active:not(:disabled){transform:scale(var(--an-press))}
.an-cb:disabled{opacity:.45;pointer-events:none}
.dot{width:7px;height:7px;border-radius:50%;flex:none}
</style>
