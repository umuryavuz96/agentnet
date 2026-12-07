<script setup lang="ts">
// A video the agent named (a `video` block, or a video path alone on a line): played inline from the file service (src/net/chatFiles.ts,
// HTTP Range so seeking works). The slot is a fixed 16:9 box from the first frame, so the row never changes height when the file's
// metadata arrives; a video of another shape letterboxes inside it. preload="metadata" with #t=0.001 shows the first frame as the
// poster; nothing autoplays. The expand button opens the focus view with the same player, grown from this card.
import { computed, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import CardSurface from "./CardSurface.vue";
import FocusView from "./FocusView.vue";
import ToolTile from "./ToolTile.vue";
import { fileUrl } from "./fileApi";
import { usePicFocus } from "./picFocus";

const props = defineProps<{ src: string; caption?: string; /** the agent that wrote it: the file is asked for in its name */ from?: string }>();
const name = computed(() => props.src.slice(props.src.lastIndexOf("/") + 1));
const dir = computed(() => props.src.slice(0, Math.max(0, props.src.lastIndexOf("/"))) || "/");
const url = computed(() => (props.from ? fileUrl(props.from, props.src) : null));
const broken = ref(false), tries = ref(0), ready = ref(false);
const vsrc = computed(() => (url.value ? url.value + (tries.value ? `&r=${tries.value}` : "") : null));
function retry() { broken.value = false; ready.value = false; tries.value++; }
const card = ref<HTMLElement | null>(null);
const pf = usePicFocus(); // opens with the pictures and videos of its reply
</script>

<template>
  <p v-if="!vsrc" class="vc-plain"><code>{{ src }}</code></p>
  <div v-else ref="card" class="vc">
    <CardSurface />
    <div class="vc-head">
      <ToolTile kind="image" icon="play" size="lg" />
      <span class="vc-t"><b>{{ name }}</b><small>{{ caption || dir }}</small></span>
      <button type="button" class="vc-x" aria-label="Open the video large" @click="pf.open($event, vsrc, src, card)"><Icon name="maximize" :size="14" /></button>
    </div>
    <div class="vc-stage">
      <video v-if="!broken" :src="vsrc + '#t=0.001'" :data-pic="src" :data-src="vsrc" data-video controls playsinline preload="metadata" :class="{ on: ready }" @loadedmetadata="ready = true" @error="broken = true" />
      <div v-else class="vc-miss"><Icon name="image" :size="20" /><span>This video did not load.<br><code>{{ src }}</code></span><button type="button" data-lift="pill" @click="retry"><Icon name="rotate-ccw" :size="14" />Try again</button></div>
    </div>
    <FocusView v-if="pf.pic.value" :path="pf.pic.value.path" :video-src="pf.pic.value.src" :list="pf.pic.value.list" :at="pf.pic.value.at" :origin="pf.pic.value.origin" @close="pf.close" />
  </div>
</template>

<style scoped>
.vc{--cd:#1e1e21;--hair:rgba(255,255,255,.1);position:relative;isolation:isolate;display:flex;flex-direction:column;gap:8px;min-width:0;padding:12px 14px 14px;--an-r:16px;--an-inset:14px;border-radius:var(--an-r);background:var(--cd,var(--panel));font-size:13.5px;line-height:1.45}
.vc :deep(.cs){z-index:-1}
.vc-head :deep(.tt.lg){border-radius:var(--an-r-in)}
.vc-head{display:flex;align-items:flex-start;gap:10px;min-width:0}
.vc-t{flex:1;min-width:0;display:grid;gap:1px}
.vc-t b{font-weight:600;font-size:14px;line-height:1.35;overflow-wrap:anywhere}
.vc-t small{font-size:12.5px;color:var(--muted);overflow-wrap:anywhere}
.vc-x{flex:none;display:grid;place-items:center;width:44px;height:44px;margin:-8px -8px 0 0;border:0;border-radius:10px;background:none;color:var(--muted);cursor:pointer}
.vc-x:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.vc-stage{position:relative;margin:0 -14px -14px;aspect-ratio:16/9;border-radius:0 0 16px 16px;overflow:hidden;background:#000}
.vc-stage video{display:block;width:100%;height:100%;object-fit:contain;opacity:0;transition:opacity .2s var(--ease)}
.vc-stage video.on{opacity:1}
.vc-miss{position:absolute;inset:0;display:grid;gap:8px;justify-items:center;align-content:center;padding:12px;color:var(--muted);font-size:13px;text-align:center}
.vc-miss code{font-size:.9em}
.vc-miss button{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border:0;border-radius:8px;background:var(--cd,var(--panel));color:var(--ink);font:600 13px var(--body);cursor:pointer;box-shadow:0 0 0 .75px var(--hair),0 1px 2px rgba(0,0,0,.3);transition:transform .16s cubic-bezier(.23,1,.32,1)}
.vc-miss button:active{transform:scale(.97)}
.vc-plain{margin:0;overflow-wrap:anywhere}
.vc-plain code{font:500 12.5px/1.5 var(--mono);color:var(--muted)}
@media (prefers-reduced-motion:reduce){.vc-stage video,.vc-miss button{transition:none}.vc-miss button:active{transform:none}}
:root[data-theme="light"] .vc{--cd:#fbfbfc;--hair:rgba(0,0,0,.09)}
</style>
