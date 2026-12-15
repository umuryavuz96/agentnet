<script setup lang="ts">
// A live picture of an agent's tab: an <img> on the multipart picture route. Two things the browser does on its own break it:
// it reuses the image it already has for the same address (an old, still picture), and it keeps loading a multipart image after the
// <img> leaves the page (the server then counts a viewer that is gone). So each picture gets its own address, and it ends its load
// when it goes. The tab and the take-over sheet use this one component.
import { onBeforeUnmount, onMounted, ref } from "vue";
import { url } from "../../ui/api";

const p = defineProps<{ path: string; alt: string }>();
/** live: a picture came; gone: the route refused or ended */
const emit = defineEmits<{ live: []; gone: [] }>();
const img = ref<HTMLImageElement | null>(null), src = ref("");
// The size of the picture box, in device pixels, goes with the request: the server makes frames no bigger than the box shows.
onMounted(() => {
  const r = img.value?.parentElement?.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  const size = r && r.width > 0 && r.height > 0 ? `&w=${Math.round(r.width * d)}&h=${Math.round(r.height * d)}` : "";
  src.value = url(p.path) + (p.path.includes("?") ? "&" : "?") + "view=" + Math.random().toString(36).slice(2, 10) + size;
});
onBeforeUnmount(() => { if (img.value) img.value.src = "data:,"; });
defineExpose({ img });
</script>

<template>
  <img ref="img" :src="src || undefined" :alt="alt" draggable="false" @load="emit('live')" @error="emit('gone')" />
</template>
