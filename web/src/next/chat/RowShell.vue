<script setup lang="ts">
// The one shell of every entry in the chat feed and in the run box (tool call, hook, hook group, running hook, wait,
// owner bubble, working line, feed row). motion.ts glide() moves what carries `data-flip` and grows what carries
// `data-grow`; only this component sets them, so a new row type moves like the others without opting in by hand
// (rowShell.test.ts fails for an entry that does not render through it). `grow`: the entry is a card that changes size
// when it opens, so its surface grows as one with what it holds. `row`: the id the feed scrolls to.
defineProps<{ grow?: boolean; row?: string }>();
</script>

<template>
  <div data-flip :data-grow="grow ? '' : undefined" :data-row="row">
    <slot />
  </div>
</template>
