<script setup lang="ts">
// The inspector at the right (Inspectors/AgentInspector.swift, TeamInspector.swift): w340, glass r20 (Shell.vue draws
// the frame), under the page head.
import type { InspectorTarget } from "../shell/state";
import AgentInspector from "./AgentInspector.vue";
import TeamInspector from "./TeamInspector.vue";
defineProps<{ target: InspectorTarget }>();
defineEmits<{ close: [] }>();
</script>

<template>
  <AgentInspector v-if="target.kind === 'agent'" :id="target.id" @close="$emit('close')" />
  <TeamInspector v-else :id="target.id" @close="$emit('close')" />
</template>
