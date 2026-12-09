<script setup lang="ts">
// The focus view (canvas Files, "Focus view, open"): one file or picture read large, in a dialog that grows out of the card
// it was opened from (260 ms in, 180 ms out; transform and opacity only). Focus is trapped, Esc and Close return it to the card.
// A folder lists its content; a row opens this same view on top (a file reads, a folder lists), and Esc goes back one step.
// The lines the agent named are marked; code gets the reply's syntax colours. Reduced motion: no grow, the view just appears.
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, useSlots, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import ToolTile from "./ToolTile.vue";
import { fileUrl, loadFile, loadFolder, type FolderList } from "./fileApi";
import { isVideoPath } from "../../chatBlocks";
import { hlLine } from "../../chatMarkers";
import { useSteps, type Item } from "./picFocus";
import { renderMd } from "../../md";
import { toggleFold, vMdFolds } from "../../mdFolds";
import LineNotes from "./LineNotes.vue";
import { counted, useLineComments } from "./lineComments";
import { chatCtx } from "../../next/chat/ctx";
import AnButton from "../../next/ui/AnButton.vue";
import "./chatText.css";
import { vModal } from "../../ui/modal";

const props = defineProps<{ path: string; lines?: string; /** the path is a folder */ dir?: boolean; content?: string; from?: string; imageSrc?: string | null; /** a video: the player replaces the picture */ videoSrc?: string | null; origin?: { x: number; y: number; w: number; h: number } | null; /** the pictures and videos of one reply; two or more can be stepped through */ list?: Item[]; /** the one that was opened */ at?: number }>();
const emit = defineEmits<{ close: [] }>();

const steps = useSteps(() => props.list, () => props.at);
// what the view shows: the list's current entry when there is a list to step, else what it was opened with
const shownPath = computed(() => steps.item.value?.path ?? props.path);
const picSrc = computed(() => (steps.item.value ? (steps.item.value.video ? null : steps.item.value.src) : props.imageSrc));
const vidSrc = computed(() => (steps.item.value ? (steps.item.value.video ? steps.item.value.src : null) : props.videoSrc));
const moved = ref(false); // a step fades the next one in; the first frame belongs to the grow
watch(steps.at, () => { moved.value = true; });
const ext = computed(() => (shownPath.value.split(".").pop() ?? "").toLowerCase());
const LANG: Record<string, string> = { ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", vue: "Vue", json: "JSON", jsonl: "JSON lines", md: "Markdown", mdx: "Markdown", css: "CSS", scss: "SCSS", html: "HTML", yaml: "YAML", yml: "YAML", toml: "TOML", sh: "Shell", zsh: "Shell", py: "Python", rs: "Rust", go: "Go", swift: "Swift", sql: "SQL" };
const text = ref<string | undefined>(props.content);
const miss = ref(false);
const folder = ref<FolderList | null>(null);
const name = (p: string) => p.slice(p.lastIndexOf("/") + 1) || p;
// the row that was tapped: its view opens on top of this one
const sub = ref<{ path: string; dir: boolean; imageSrc: string | null; videoSrc: string | null; origin: { x: number; y: number; w: number; h: number } } | null>(null);
function openRow(e: MouseEvent, entry: FolderList["entries"][number]) {
  const path = `${folder.value!.path.replace(/\/$/, "")}/${entry.name}`, r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const url = entry.dir || !props.from ? null : fileUrl(props.from, path);
  sub.value = { path, dir: entry.dir, imageSrc: /\.(png|jpe?g|gif|webp)$/i.test(path) ? url : null, videoSrc: isVideoPath(path) ? url : null, origin: { x: r.left, y: r.top, w: r.width, h: r.height } };
}
const rows = computed(() => (text.value ?? "").replace(/\n$/, "").split("\n"));
const mark = computed<[number, number] | null>(() => { const m = /^(\d+)(?:-(\d+))?$/.exec(props.lines ?? ""); return m ? [Number(m[1]), Number(m[2] ?? m[1])] : null; });
const marked = (n: number) => !!mark.value && n >= mark.value[0] && n <= mark.value[1];
// Line comments (G869): only a text file opened inside a chat takes them, since Send goes to that chat's agent.
const chat = inject(chatCtx, null);
const takes = computed(() => !!chat && !props.dir && !picSrc.value && !vidSrc.value);
const notes = useLineComments(chat?.agent ?? "", () => shownPath.value, () => rows.value);
const { draft, sent, error: sendError } = notes;
const said = computed(() => (takes.value ? notes.list() : []));
const noted = (n: number) => said.value.some((c) => n >= c.from && n <= c.to) || (!!draft.value && n >= draft.value.from && n <= draft.value.to);
const under = (n: number) => said.value.filter((c) => c.to === n);
// one line number is in the Tab order; the arrow keys move it
const cursor = ref(Number(/^\d+/.exec(props.lines ?? "")?.[0] ?? 1));
let anchor = 0;
const lineOf = (n: Node | null | undefined) => Number((n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>("[data-n]")?.dataset.n ?? 0);
/** A click comments that line; Shift click, or a selection over two or more lines, comments the range. A selection inside one line stays a selection. */
function pickLine(e: MouseEvent) {
  if (!takes.value || (e.target as Element).closest(".lc")) return; // a comment's own box and buttons
  // a drag over lines ends in a click on the pre itself, so the selection is read before the line under the pointer
  const sel = window.getSelection(), n = lineOf(e.target as Node);
  if (e.shiftKey && anchor && n) { sel?.removeAllRanges(); notes.open(anchor, n); return; }
  if (sel && !sel.isCollapsed) {
    const a = lineOf(sel.anchorNode), b = lineOf(sel.focusNode);
    if (a && b && a !== b) notes.open(a, b, false); // no caret move: the selection can still be copied
    return;
  }
  if (!n) return;
  anchor = cursor.value = n;
  notes.open(n);
}
function lineKey(e: KeyboardEvent, n: number) {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); notes.open(n); return; }
  const to = n + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0);
  if (to === n || to < 1 || to > rows.value.length) return;
  e.preventDefault();
  cursor.value = to;
  body.value?.querySelector<HTMLElement>(`[data-n="${to}"] .fv-n`)?.focus();
}
// A box or button that goes away takes the focus out of the dialog with it, and then Esc and Tab are dead: give it back to the line.
watch([draft, () => said.value.length], () => nextTick(() => {
  if (!takes.value || !dlg.value || dlg.value.contains(document.activeElement)) return;
  (body.value?.querySelector<HTMLElement>(`[data-n="${cursor.value}"] .fv-n`) ?? body.value)?.focus({ preventScroll: true });
}));
// The same three syntax colours as the code block in the reply (chatMarkers hlLine: keyword, string, comment).
// Renderable files open rendered; Raw is today's line view. md is sanitised by renderMd; html and svg go in a frame with sandbox="" (no script, no same-origin).
const kind = computed<"md" | "frame" | null>(() => (["md", "mdx"].includes(ext.value) ? "md" : ["html", "htm", "svg"].includes(ext.value) ? "frame" : null));
const showRaw = ref(false);
const rendered = computed(() => !!kind.value && !showRaw.value && text.value !== undefined && !props.imageSrc && !props.videoSrc);
const mdHtml = computed(() => (kind.value === "md" && text.value !== undefined ? renderMd(text.value) : ""));
// svg: a neutral mid-grey checker behind it (not a glaring white page); an svg with no width or height fits the frame instead of its 300 px default.
const SVG_CSS = "html,body{margin:0;min-height:100%}body{display:grid;place-items:center;min-height:100vh;background:conic-gradient(#8f8f96 25%,#85858c 0 50%,#8f8f96 0 75%,#85858c 0) 0 0/20px 20px}svg:not([width]):not([height]){width:min(100%,960px);height:auto;max-height:100vh}svg{max-width:100%}";
const frameDoc = computed(() => (kind.value === "frame" ? (ext.value === "svg" ? `<!doctype html><style>${SVG_CSS}</style>${text.value ?? ""}` : (text.value ?? "")) : ""));
// html with nothing to see (no text, no picture, no form control) gets a hint, not an empty panel.
const emptyFrame = computed(() => {
  if (kind.value !== "frame" || ext.value === "svg" || text.value === undefined) return false;
  const d = new DOMParser().parseFromString(text.value, "text/html");
  return !(d.body.textContent ?? "").trim() && !d.body.querySelector("img,svg,video,canvas,picture,iframe,input,button,select,textarea,object,embed,hr,table");
});
const hl = computed(() => rows.value.map((l) => hlLine(l, ext.value)));
const gutter = computed(() => String(rows.value.length).length);

const root = ref<HTMLElement | null>(null), dlg = ref<HTMLElement | null>(null), body = ref<HTMLElement | null>(null), closeBtn = ref<HTMLButtonElement | null>(null);
const leaving = ref(false);
// A picture waits for its first decoded frame before the view shows and grows, so the grow starts at the picture's real
// size (no blank or jumping frame). The thumbnail already loaded the same URL, so this is the browser cache.
const waiting = ref(!!props.imageSrc);
// the `map` slot: a map of the panel read large (ZoomMap.vue); it takes the body of a picture's card
const slots = useSlots();
const img = ref<HTMLImageElement | null>(null);
const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let opener: Element | null = null;
let overflow = ""; // a view on top of another keeps the page locked when it closes

// The dialog starts at the card's place and size (FLIP): the first frame is the card, the last is the view.
function grow() {
  const d = dlg.value, o = props.origin;
  if (!d || !o || reduce) return;
  const r = d.getBoundingClientRect();
  const sx = Math.max(.2, o.w / r.width), sy = Math.max(.2, o.h / r.height);
  const dx = o.x + o.w / 2 - (r.left + r.width / 2), dy = o.y + o.h / 2 - (r.top + r.height / 2);
  d.animate([{ transform: `translate(${dx}px,${dy}px) scale(${sx},${sy})`, opacity: .4 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.23,1,.32,1)" });
}
function close() {
  if (leaving.value) return;
  leaving.value = true;
  const d = dlg.value;
  const done = () => { emit("close"); (opener as HTMLElement | null)?.focus?.({ preventScroll: true }); };
  if (!d || reduce) return done();
  const o = steps.at.value === (props.at ?? 0) ? props.origin : null, r = d.getBoundingClientRect();
  const to = o ? `translate(${o.x + o.w / 2 - (r.left + r.width / 2)}px,${o.y + o.h / 2 - (r.top + r.height / 2)}px) scale(${Math.max(.2, o.w / r.width)},${Math.max(.2, o.h / r.height)})` : "scale(.97)";
  d.animate([{ transform: "none", opacity: 1 }, { transform: to, opacity: 0 }], { duration: 180, easing: "cubic-bezier(.4,0,1,1)", fill: "forwards" }).onfinish = done;
}
function key(e: KeyboardEvent) {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (steps.key(e)) return;
  if (e.key !== "Tab" || !dlg.value) return;
  const f = [...dlg.value.querySelectorAll<HTMLElement>("button,textarea,[tabindex='0'],a[href]")].filter((x) => !x.hasAttribute("disabled"));
  if (!f.length) return;
  const first = f[0]!, last = f[f.length - 1]!;
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
onMounted(async () => {
  if (props.dir && props.from) loadFolder(props.from, props.path).then((r) => { folder.value = r; }, () => { miss.value = true; });
  else if (text.value === undefined && !props.imageSrc && !props.videoSrc && props.from) loadFile(props.from, props.path).then((r) => { text.value = r.text; nextTick(jump); }, () => { miss.value = true; });
  opener = document.activeElement;
  overflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = "hidden";
  await nextTick();
  if (waiting.value) {
    await Promise.race([img.value?.decode().catch(() => {}), new Promise((ok) => setTimeout(ok, 400))]);
    waiting.value = false;
    await nextTick();
  }
  grow();
  closeBtn.value?.focus({ preventScroll: true });
  jump();
});
// Code blocks in the rendered view copy and unfold as in the chat.
async function mdClick(e: MouseEvent) {
  const t = e.target as HTMLElement, box = t.closest(".md-code");
  if (!box) return;
  const more = t.closest(".md-more");
  if (more) { toggleFold(more); return; }
  const l = t.closest(".md-copy")?.querySelector("span");
  if (!l) return;
  try { await navigator.clipboard.writeText(box.querySelector("code")?.textContent ?? ""); l.textContent = "Copied"; } catch { l.textContent = "Copy failed"; }
  setTimeout(() => { l.textContent = "Copy"; }, 2000);
}
function jump() {
  const first = body.value?.querySelector<HTMLElement>("[data-mark]");
  if (first && body.value) body.value.scrollTop = Math.max(0, first.offsetTop - 60);
}
// A sandboxed frame keeps the key events once it is clicked. When focus moves into it, take focus back to the dialog so Esc and Tab still work.
function reclaim() {
  setTimeout(() => { if (document.activeElement?.tagName === "IFRAME" && dlg.value?.contains(document.activeElement)) body.value?.focus({ preventScroll: true }); }, 0);
}
onMounted(() => window.addEventListener("blur", reclaim));
onBeforeUnmount(() => { document.documentElement.style.overflow = overflow; window.removeEventListener("blur", reclaim); });
</script>

<template>
  <Teleport to="body">
    <dialog ref="root" v-modal :class="['fv', { leaving, wait: waiting }]" @keydown="key">
      <div class="fv-scrim" @click="close" />
      <div ref="dlg" :class="['fv-dlg', { dir, pic: picSrc || slots.map, vid: vidSrc, set: steps.item.value, moved, rv: kind && text !== undefined, cm: takes && !slots.map, map: slots.map }]" role="dialog" aria-modal="true" :aria-label="shownPath">
        <div class="fv-head">
          <ToolTile :kind="picSrc || vidSrc || slots.map ? 'image' : 'read'" :icon="slots.map ? 'network' : dir ? 'folder' : vidSrc ? 'play' : picSrc ? 'image' : 'file-code'" />
          <span class="fv-path" :title="picSrc || vidSrc ? shownPath : undefined">{{ picSrc || vidSrc ? name(shownPath) : shownPath }}</span>
          <span v-if="lines" class="fv-lines">{{ lines.includes("-") ? "lines " + lines.replace("-", " to ") : "line " + lines }}</span>
          <AnButton v-if="said.length" small kind="primary" icon="arrow-up" class="fv-send" @click="notes.send(chat!.say)">Send {{ counted(said.length) }}</AnButton>
          <span v-else-if="sent" class="fv-sent" role="status"><Icon name="check" :size="14" />Sent {{ counted(sent) }} to {{ chat!.agent }}</span>
          <div v-if="kind && text !== undefined && !picSrc" class="fv-sw" role="group" aria-label="View"><button type="button" :class="{ on: !showRaw }" :aria-pressed="!showRaw" @click="showRaw = false">Rendered</button><button type="button" :class="{ on: showRaw }" :aria-pressed="showRaw" @click="showRaw = true">Raw</button></div>
          <div v-if="steps.item.value" class="fv-steps" role="group" aria-label="Pictures of this reply">
            <button type="button" aria-label="Previous" :aria-disabled="steps.at.value === 0" @click="steps.go(-1)"><Icon name="chevron-left" :size="16" /></button>
            <span class="fv-count" aria-live="polite">{{ steps.at.value + 1 }} / {{ steps.total.value }}</span>
            <button type="button" aria-label="Next" :aria-disabled="steps.at.value === steps.total.value - 1" @click="steps.go(1)"><Icon name="chevron-right" :size="16" /></button>
          </div>
          <button ref="closeBtn" type="button" class="fv-x" aria-label="Close" @click="close"><Icon name="x" :size="14" /><span>Close</span></button>
        </div>
        <div ref="body" class="fv-body" tabindex="0">
          <slot v-if="slots.map" name="map" />
          <template v-else-if="dir">
            <ul v-if="folder?.entries.length" class="fv-ls">
              <li v-for="e in folder.entries" :key="e.name">
                <button type="button" :disabled="!e.open" :title="e.open ? undefined : 'No preview for this type'" @click="openRow($event, e)"><Icon :name="e.dir ? 'folder' : 'file-text'" :size="14" /><span>{{ e.name }}{{ e.dir ? "/" : "" }}</span></button>
              </li>
            </ul>
            <p v-else-if="folder" class="fv-none">This folder is empty.</p>
            <p v-else-if="miss" class="fv-none">No preview here. The path is <code>{{ path }}</code>.</p>
          </template>
          <video v-else-if="vidSrc" :key="vidSrc" :src="vidSrc" class="fv-vid" controls playsinline preload="metadata" />
          <img v-else-if="picSrc" :key="picSrc" ref="img" :src="picSrc" :alt="shownPath" class="fv-img">
          <!-- eslint-disable-next-line vue/no-v-html -- sanitised by renderMd (DOMPurify) -->
          <div v-else-if="rendered && kind === 'md'" v-md-folds class="fv-md ac-md" @click="mdClick" v-html="mdHtml" />
          <p v-else-if="rendered && emptyFrame" class="fv-none">This html has nothing to show: no text, picture or control. Switch to Raw to read it.</p>
          <iframe v-else-if="rendered" class="fv-frame" sandbox="" referrerpolicy="no-referrer" :srcdoc="frameDoc" title="Rendered file" />
          <!-- no space between the tags inside pre: it would show -->
          <pre v-else-if="text !== undefined" :class="{ takes }" @click="pickLine"><template v-for="(l, i) in rows" :key="i"><span :class="['fv-l', { hit: marked(i + 1), noted: takes && noted(i + 1) }]" :data-mark="marked(i + 1) && !marked(i) ? '' : undefined" :data-n="i + 1"><span class="fv-n" :style="{ width: gutter + 2 + 'ch' }" :role="takes ? 'button' : undefined" :tabindex="takes ? (cursor === i + 1 ? 0 : -1) : undefined" :aria-label="takes ? `Comment on line ${i + 1}` : undefined" @keydown="takes && lineKey($event, i + 1)">{{ i + 1 }}</span><!-- eslint-disable-next-line vue/no-v-html -- escaped in hlLine --><span v-html="hl[i] || ' '" /></span><LineNotes v-if="takes && (under(i + 1).length || draft?.to === i + 1)" :style="{ paddingLeft: `calc(${gutter + 2}ch + 12px)` }" :items="under(i + 1)" :draft="draft?.to === i + 1 ? draft : null" @save="notes.save" @cancel="draft = null" @edit="notes.edit" @remove="notes.remove" /></template></pre>
          <p v-else-if="miss || !from" class="fv-none">No preview here. The path is <code>{{ path }}</code>.</p>
        </div>
        <div class="fv-foot"><span v-if="!slots.map">{{ dir ? "Folder" : picSrc && !/\.\w+$/.test(shownPath) ? "Image" : LANG[ext] ?? ext.toUpperCase() }}</span><span v-if="folder">{{ folder.entries.length }}{{ folder.truncated ? "+" : "" }} items</span><span v-if="text !== undefined">{{ rows.length }} lines</span><span v-if="rendered">Rendered</span><span v-if="takes && text !== undefined">{{ rendered ? "Switch to Raw to comment" : "Click a line to comment" }}</span><span v-if="sendError" class="fv-err" role="alert">{{ sendError }}</span><span v-if="steps.item.value">Arrow keys step</span><span>Esc closes</span></div>
      </div>
    </dialog>
  </Teleport>
  <FocusView v-if="sub" :key="sub.path" :path="sub.path" :dir="sub.dir" :from="from" :image-src="sub.imageSrc" :video-src="sub.videoSrc" :origin="sub.origin" @close="sub = null" />
</template>

<style scoped>
.fv{--cd:#1e1e21;--hair:rgba(255,255,255,.1);position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:24px}
.fv-scrim{position:absolute;inset:0;background:rgba(0,0,0,.55);animation:fv-in .2s var(--ease) both}
:root[data-theme="light"] .fv-scrim{background:rgba(22,22,26,.4)}
.fv.leaving .fv-scrim{opacity:0;transition:opacity .18s var(--ease);animation:none}
.fv-dlg{position:relative;display:flex;flex-direction:column;width:min(1100px,100%);max-height:100%;min-height:0;border-radius:16px;background:var(--cd,var(--panel));overflow:hidden;box-shadow:0 0 0 .75px rgba(255,255,255,.12),inset 0 1px 0 rgba(255,255,255,.08),0 12px 24px -8px rgba(0,0,0,.55),0 40px 80px -24px rgba(0,0,0,.75)}
:root[data-theme="light"] .fv-dlg{box-shadow:0 0 0 .75px rgba(22,22,26,.1),0 12px 24px -8px rgba(22,22,26,.2),0 40px 80px -24px rgba(22,22,26,.3)}
.fv-head{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 8px 0 14px;border-bottom:1px solid var(--hair);flex-wrap:wrap}
.fv-path{flex:1;min-width:0;font:500 12.5px/1.3 var(--mono);overflow-wrap:anywhere}
.fv-lines{flex:none;padding:0 8px;border-radius:999px;background:color-mix(in srgb,var(--ink) 9%,transparent);color:var(--muted);font:500 11.5px/20px var(--mono)}
.fv-x{display:inline-flex;align-items:center;gap:5px;min-height:44px;padding:0 10px;border:0;border-radius:7px;background:none;color:var(--muted);font:600 12px var(--body);cursor:pointer}
.fv-x:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.fv-body{flex:1;min-height:0;overflow:auto;background:var(--panel-2,var(--panel));overscroll-behavior:contain}
.fv-body:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
pre{margin:0;padding:10px 0;font:500 12.5px/1.6 var(--mono);tab-size:2;min-width:max-content}
.fv-l{display:block;white-space:pre;padding:0 14px 0 0}
.fv-n{display:inline-block;box-sizing:content-box;padding-right:12px;text-align:right;color:var(--muted);font-variant-numeric:tabular-nums;user-select:none}
.fv-l.hit{background:color-mix(in srgb,var(--lock) 22%,transparent);box-shadow:inset 3px 0 0 var(--lock)}
.fv-dlg.rv,.fv-dlg.cm{height:min(860px,100%)}
/* comments: one fixed size from the first frame (cm above), so a comment box or the Send button moves no edge. Send: radius 8 in the 16 dialog (padding 8). */
.fv-head .fv-send{border-radius:8px}
.fv-sent{display:inline-flex;align-items:center;gap:5px;color:var(--muted);font:600 12px var(--body)}
.fv-err{color:var(--an-bad)}
pre.takes .fv-l{cursor:pointer}
pre.takes .fv-l:hover{background:color-mix(in srgb,var(--ink) 6%,transparent)}
.fv-l.noted{box-shadow:inset 3px 0 0 var(--sel)}
.fv-n:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.fv-sw{display:inline-flex;gap:2px;padding:2px;border-radius:9px;background:color-mix(in srgb,var(--ink) 8%,transparent)}
.fv-sw button{min-height:30px;padding:0 12px;border:0;border-radius:7px;background:none;color:var(--muted);font:600 12px var(--body);cursor:pointer}
.fv-sw button.on{background:var(--panel);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.3)}
.fv-sw button:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.fv-md{padding:18px 24px 28px;font:400 14px/1.65 var(--body);overflow-wrap:anywhere}
.fv-md :deep(:where(p,h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,hr)){margin:0}
.fv-md :deep(> * + *){margin-top:12px}
.fv-md :deep(h1){font-size:22px}.fv-md :deep(h2){font-size:18px}.fv-md :deep(h3){font-size:15px}
.fv-md :deep(:where(ul,ol)){padding-left:1.4em}
.fv-md :deep(blockquote){padding-left:12px;border-left:2px solid var(--hair);color:var(--muted)}
.fv-md :deep(a){color:var(--sel);text-decoration:underline}
.fv-md :deep(:where(th,td)){padding:5px 10px;border:1px solid var(--hair);text-align:left}
.fv-md :deep(table){border-collapse:collapse}.fv-md :deep(.md-table){overflow-x:auto}
.fv-md :deep(.md-ch){display:flex;align-items:center;justify-content:space-between}
.fv-md :deep(.md-copy){display:inline-flex;align-items:center;gap:5px;min-height:26px;padding:0 8px;border:0;border-radius:7px;background:none;color:var(--muted);font:600 12px var(--body);cursor:pointer}
.fv-md :deep(.md-copy:hover){color:var(--ink)}
.fv-frame{display:block;width:100%;height:100%;border:0;background:var(--panel-2,var(--panel));color-scheme:dark}
:root[data-theme="light"] .fv-frame{color-scheme:light}
.fv-body{color-scheme:dark}:root[data-theme="light"] .fv-body{color-scheme:light}
.fv-body::-webkit-scrollbar-corner{background:transparent}
.fv-img{display:block;max-width:100%;max-height:calc(100vh - 160px);margin:0 auto;object-fit:contain}
/* A picture: the view is as wide as the picture, at most about 90 % of the window each way, never past its natural size. */
.fv-dlg.pic{width:min-content;min-width:min(320px,100%);max-width:90vw;max-height:90vh}
.fv-dlg.pic .fv-body{display:grid;place-items:center;overflow:hidden}
.fv-dlg.pic .fv-img{max-width:calc(90vw - 2px);max-height:calc(90vh - 90px)}
/* A video: a 16:9 stage up to 1280 wide (about 90 % of the window); the player letterboxes any other shape. */
.fv-dlg.vid{width:min(1280px,90vw);max-height:90vh}
.fv-dlg.vid .fv-body{overflow:hidden;background:#000}
.fv-vid{display:block;width:100%;aspect-ratio:16/9;max-height:calc(90vh - 90px);background:#000;object-fit:contain}
/* A set (one reply's pictures): one fixed box, so a step moves nothing; only the next picture's opacity changes. */
.fv-dlg.set{width:90vw;max-width:90vw;height:90vh}
.fv-dlg.set .fv-body{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;overflow:hidden}
.fv-dlg.set .fv-img{max-width:100%;max-height:100%;min-width:0;min-height:0}
.fv-dlg.set .fv-vid{width:100%;height:100%;max-height:100%;aspect-ratio:auto}
.fv-dlg.set.moved :is(.fv-img,.fv-vid){animation:fv-in .16s var(--ease) both}
.fv-steps{display:inline-flex;align-items:center;gap:2px}
.fv-steps button{display:grid;place-items:center;width:44px;height:44px;padding:0;border:0;border-radius:7px;background:none;color:var(--ink);cursor:pointer}
.fv-steps button[aria-disabled="true"]{color:var(--muted);opacity:.4;cursor:default}
.fv-steps button:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.fv-count{min-width:6ch;text-align:center;color:var(--muted);font:500 12px/1 var(--mono);font-variant-numeric:tabular-nums}
.fv.wait .fv-dlg{opacity:0}
/* a map: a picture's card (it carries .pic too); ZoomMap sizes its box by the picture rule and the map pans inside it */
.fv-dlg.map .fv-body{display:flex;flex-direction:column;overflow:hidden}
.fv-none{margin:0;padding:24px 16px;color:var(--muted);font-size:13px}
/* A folder: one fixed size from the first frame, so the list arriving resizes nothing. Row radius 8 inside the 16 dialog (padding 8). */
.fv-dlg.dir{width:min(720px,100%);height:min(720px,100%)}
.fv-ls{margin:0;padding:8px;list-style:none}
.fv-ls button{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:0 10px;border:0;border-radius:8px;background:none;color:var(--ink);font:500 12.5px/1.4 var(--mono);text-align:left;cursor:pointer;overflow-wrap:anywhere}
.fv-ls span{min-width:0}
.fv-ls svg{flex:none;color:var(--muted)}
.fv-ls button:hover:not(:disabled){background:color-mix(in srgb,var(--ink) 8%,transparent)}
.fv-ls button:focus-visible{outline:2px solid var(--sel);outline-offset:-2px}
.fv-ls button:disabled{color:var(--muted);cursor:default}
.fv-foot{display:flex;gap:12px;padding:8px 14px;border-top:1px solid var(--hair);color:var(--muted);font:500 11.5px/1.3 var(--mono)}
@keyframes fv-in{from{opacity:0}}
@media (prefers-reduced-motion:reduce){.fv-scrim,.fv-dlg.set.moved :is(.fv-img,.fv-vid){animation:none}}
:root[data-theme="light"] .fv{--cd:#fbfbfc;--hair:rgba(0,0,0,.09)}
</style>
