<script setup lang="ts">
// A page of the new screens: the page head on top, the body fills the rest (Screens/PageScreen.swift: min 480 x 400,
// pages fill the window, only lists scroll). Slots: summary, actions (page head), default (body).
import PageHead from "../ui/PageHead.vue";
defineProps<{ title: string }>();
</script>

<template>
  <div class="an-page">
    <PageHead :title="title"><template v-if="$slots.summary" #summary><slot name="summary" /></template><template #actions><slot name="actions" /></template></PageHead>
    <div class="body"><slot /></div>
  </div>
</template>

<style scoped>
.an-page{flex:1;min-height:0;min-width:0;display:flex;flex-direction:column}
.body{flex:1;min-height:0;display:flex;flex-direction:column;gap:var(--an-space-gap)}
</style>
