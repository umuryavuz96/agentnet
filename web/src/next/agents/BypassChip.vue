<script setup lang="ts">
// The marker of an agent that was spawned with permissions bypassed; nothing for every other mode.
import Pill from "../ui/Pill.vue";
import { isBypass, modeText } from "../../permissionMode";
defineProps<{ mode: string | null | undefined }>();
</script>

<template><Pill v-if="isBypass(mode)" class="byp" tone="bad" :dot="false" :title="modeText(mode)">Bypass</Pill></template>

<style scoped>
.an-pill.byp{height:20px} /* the model chip's height: a card does not grow for the marker */
</style>
