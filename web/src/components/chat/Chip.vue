<script setup lang="ts">
// Shared chip (canvas "Chips" artboard). Tones: plain (a tag), ok, warn, bad, info (a state, round with a dot), ref (a
// thing it opens; with `logo`, the mark of the product it is in, from the provider registry). md.ts writes the same classes
// as HTML, so both look alike.
import { computed } from "vue";
import { iconPaths, isChatIcon } from "../../chatIcons";
import "./chatText.css";
import "../../next/chat/Logos/logoSheetInstall";

export type ChipTone = "plain" | "ok" | "warn" | "bad" | "info" | "ref" | "skip";
const props = withDefaults(defineProps<{ tone?: ChipTone; text: string; /** a name from chatIcons.ts, e.g. git-commit-horizontal */ icon?: string; /** a logo key (next/chat/Logos) the chip wears */ logo?: string; strong?: boolean }>(), { tone: "plain", strong: true });
const paths = computed(() => (props.icon && isChatIcon(props.icon) ? iconPaths(props.icon) : ""));
</script>

<template>
  <span :class="['cx-chip', 'cx-' + (props.tone === 'plain' ? 'tag' : props.tone)]">
    <span v-if="props.logo" class="cx-logo" :data-logo="props.logo" aria-hidden="true" />
    <!-- eslint-disable-next-line vue/no-v-html -- static paths from chatIcons.ts -->
    <svg v-else-if="paths" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" v-html="paths" />
    <b v-if="strong">{{ text }}</b>
    <span v-else>{{ text }}</span>
  </span>
</template>
