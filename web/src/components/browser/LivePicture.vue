<script setup lang="ts">
// A live picture of an agent's tab: an <img> on the multipart picture route. Two things the browser does on its own break it:
// it reuses the image it already has for the same address (an old, still picture), and it keeps loading a multipart image after the
// <img> leaves the page (the server then counts a viewer that is gone). So each picture gets its own address, and it ends its load
// when it goes. The tab and the take-over sheet use this one component.
import { onBeforeUnmount, ref } from "vue";
import { url } from "../../ui/api";

const p = defineProps<{ path: string; alt: string }>();
/** live: a picture came; gone: the route refused or ended (a box that still starts answers 409) */
const emit = defineEmits<{ live: []; gone: [] }>();
const src = url(p.path) + (p.path.includes("?") ? "&" : "?") + "view=" + Math.random().toString(36).slice(2, 10);
const img = ref<HTMLImageElement | null>(null);
onBeforeUnmount(() => { if (img.value) img.value.src = "data:,"; });
defineExpose({ img });
</script>

<template>
  <img ref="img" :src="src" :alt="alt" draggable="false" @load="emit('live')" @error="emit('gone')" />
</template>
