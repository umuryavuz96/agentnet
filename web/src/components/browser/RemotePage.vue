<script setup lang="ts">
// A page of a browser that the owner uses through its picture: the live picture, and the owner's clicks, wheel and keys sent to an input
// route as places from 0 to 1 of the page's picture (the letterbox around it is no page). Only the two addresses differ between uses:
// an agent's tab in Take over, and later a sign-in in the page.
// Keys go through a hidden text field: a key with a sign goes as that key, with its modifiers; a letter that comes by composition (a dead
// key, an input method) goes as text when the composition ends, and a paste goes as text in parts of 2000. Esc and the Mac's Cmd
// shortcuts that do not edit stay the app's. Nothing typed is kept or shown here.
import { ref } from "vue";
import { api } from "../../ui/api";
import type { OwnerEvent } from "../../../../src/net/browser/watch";
import LivePicture from "./LivePicture.vue";
import { inputQueue, inputText, keyEvent, pointOn, textParts } from "./tabs";

const p = defineProps<{ picture: string; input: string; alt: string }>();
const emit = defineEmits<{ live: []; gone: [] }>();
const pic = ref<InstanceType<typeof LivePicture> | null>(null), keys = ref<HTMLTextAreaElement | null>(null);
const q = inputQueue((events) => api(p.input, { method: "POST", body: { events } }));

function at(e: MouseEvent, hold = false) {
  const el = pic.value?.img; if (!el) return null;
  const r = el.getBoundingClientRect();
  return pointOn({ left: r.left, top: r.top, width: r.width, height: r.height }, { width: el.naturalWidth, height: el.naturalHeight }, e.clientX, e.clientY, hold);
}
const BUTTON = ["left", "middle", "right"] as const;
/** The buttons that went down on the page and are not up yet: their moves and their release go to the page also outside the picture. */
const held = new Set<number>();
let last: { x: number; y: number } | null = null;
function mouse(e: MouseEvent, action: "down" | "up" | "move") {
  if (action === "up" && !held.has(e.button)) return;
  const pt = at(e, held.size > 0); if (!pt) return;
  if (action === "down") { keys.value?.focus({ preventScroll: true }); held.add(e.button); }
  if (action === "up") held.delete(e.button);
  last = pt;
  q.push({ kind: "mouse", action, ...pt, ...(action === "move" ? {} : { button: BUTTON[e.button] ?? "left", clicks: e.detail || 1 }) });
}
/** The pointer stays with the page while a button is down (pointer capture): a release outside the picture, or outside the window, still
 *  comes here. When the capture ends with no release (the window lost the focus), the page gets the release at the last place. */
const capture = (e: PointerEvent) => (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
function lost() {
  setTimeout(() => { // after the mouseup that a normal release sends: that one has the true place
    if (!last) return;
    for (const b of held) q.push({ kind: "mouse", action: "up", ...last, button: BUTTON[b] ?? "left", clicks: 1 });
    held.clear();
  }, 0);
}
function wheel(e: WheelEvent) { const pt = at(e); if (pt) q.push({ kind: "mouse", action: "wheel", ...pt, dx: e.deltaX, dy: e.deltaY }); }
function key(e: KeyboardEvent, action: "down" | "up") {
  const ev = keyEvent(e, action); if (!ev) return; // the app's, a composition or a paste: the browser does it
  e.preventDefault(); e.stopPropagation();
  q.push(ev);
}
const clear = () => { if (keys.value) keys.value.value = ""; };
function typed(e: InputEvent) { if (e.isComposing) return; const text = inputText(e); if (text) q.push({ kind: "text", text }); clear(); }
function composed(e: CompositionEvent) { if (e.data) q.push({ kind: "text", text: e.data }); clear(); }
function paste(e: ClipboardEvent) {
  e.preventDefault();
  for (const text of textParts(e.clipboardData?.getData("text/plain") ?? "")) q.push({ kind: "text", text } satisfies OwnerEvent);
}
</script>

<template>
  <div class="rp" @pointerdown="capture" @lostpointercapture="lost" @mousedown.prevent="mouse($event, 'down')" @mouseup="mouse($event, 'up')" @mousemove="mouse($event, 'move')" @wheel.prevent="wheel" @contextmenu.prevent>
    <LivePicture ref="pic" :path="picture" :alt="alt" @live="emit('live')" @gone="emit('gone')" />
    <textarea ref="keys" class="keys" aria-label="The page: click it, then type" autocomplete="off" autocapitalize="off" spellcheck="false"
      @keydown="key($event, 'down')" @keyup="key($event, 'up')" @compositionend="composed" @paste="paste" @input="typed($event as InputEvent)" />
  </div>
</template>

<style scoped>
/* one track of 0..1fr: the picture fits the box; an auto track takes the picture's own height and cuts its bottom */
.rp{position:relative;flex:1;min-height:0;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;outline:0;cursor:default}
.rp:focus-within{box-shadow:inset 0 0 0 2px var(--an-sel)}
/* the field that takes the keys: in the page for the input method, seen by nobody */
.keys{position:absolute;left:0;top:0;width:1px;height:1px;padding:0;border:0;opacity:0;resize:none;pointer-events:none}
.rp :deep(img){width:100%;height:100%;object-fit:contain;display:block;user-select:none}
</style>
