<script setup lang="ts">
// The one base page (AGENT-1240, G1163): every routed page and the Home tree view render through it. It owns the frame:
// the .sx box, the .sx-top header (title, the `head` slot, the `actions` slot) and one .sx-fill that scrolls. The body sits
// in the .sx-page column, whose width has one source: sx.css. There is no width prop. The 2D map is the only page that
// does not use it (pageColumn.test.ts). The `over` slot holds what floats over the page (a side panel, a sheet).
import { vMore } from "./more";

defineProps<{ title: string; label?: string }>();
</script>

<template>
  <section class="sx" :aria-label="label ?? title">
    <div class="sx-top">
      <h1><slot name="title">{{ title }}</slot></h1>
      <slot name="head" />
      <div v-if="$slots.actions" class="acts"><slot name="actions" /></div>
    </div>
    <div v-more class="sx-fill"><div class="sx-page"><slot /></div></div>
    <slot name="over" />
  </section>
</template>
