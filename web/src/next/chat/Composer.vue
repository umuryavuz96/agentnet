<script setup lang="ts">
// The message box (agentnet-mac Sources/Chat/Composer/ComposerView.swift): the shelf attached to its top, then pasted pictures, the text, and the buttons: picture, settings, stop and send.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Popover from "../ui/Popover.vue";
import ComposerSettings from "./ComposerSettings.vue";
import LibraryPicker from "./LibraryPicker.vue";
import { insertItem, nextBlank, triggerAt, type Trigger } from "./libraryMention";
import { loadLibrary } from "../pagekit/libraryStore";
import type { Item } from "../pagekit/library";
import ContextRing from "./ContextRing.vue";
import ComposerSwitches from "./ComposerSwitches.vue";
import QuestionCard from "./QuestionCard.vue";
import { questionsOpen } from "./questions";
import Shelf from "./Shelf.vue";
import OwnerHold from "./OwnerHold.vue";
import { prefs } from "../../chatPrefs";
import { LIMIT, keyAction, placeholder, recall, sendTitle, showsQueueHint } from "./compose";
import type { ChatData } from "./useChat";
import { can } from "../agents/agent";
import { drop as dropRef, held, referTarget } from "../../works/refer";

const props = defineProps<{ chat: ChatData; /** the chat on screen: it takes ⌘. */ active: boolean }>();
const c = props.chat;

const shelf = ref<InstanceType<typeof Shelf> | null>(null);
const box = ref<HTMLTextAreaElement | null>(null), picker = ref<HTMLInputElement | null>(null), gear = ref<HTMLElement | null>(null);
const settings = ref(false), dropping = ref(false);
const refs = computed(() => held[c.name] ?? []);
const canSend = computed(() => !c.off.value && !c.picsBusy.value && (!!c.text.value.trim() || c.pics.value.some((p) => !!p.path) || refs.value.length > 0));
// the chat on screen is where "Refer in chat" puts its chip
watch(() => props.active, (on) => { if (on) referTarget.agent = c.name; else if (referTarget.agent === c.name) referTarget.agent = null; }, { immediate: true });
// with a question on the card, the box is the way to answer in other words
const words = computed(() => (c.questions.value.length && !c.off.value ? "Or type another answer" : placeholder(c.off.value, c.name, c.turn.value, prefs.busy)));
const hint = computed(() => showsQueueHint(c.turn.value, prefs.sendKey, prefs.busy));

// the box grows with its text up to 200, then scrolls
function grow() {
  const el = box.value;
  if (!el) return;
  el.style.height = "auto";
  el.style.height = Math.min(el.scrollHeight, 200) + "px";
  el.style.overflowY = el.scrollHeight > 200 ? "auto" : "hidden"; // no empty scroll bar (a dark capsule) on short text
}
watch(() => c.text.value, () => void nextTick(grow));
let ro: ResizeObserver | undefined, width = 0;
onMounted(() => { ro = new ResizeObserver(([e]) => { if (e!.contentRect.width !== width) { width = e!.contentRect.width; grow(); } }); ro.observe(box.value!); grow(); });

// "$" opens the library picker (libraryMention.ts); the library button puts a "$" at the caret. Esc closes it and keeps the text.
const walking = ref(false); // Tab walks the open {blanks} of a prompt just picked
const mention = ref<Trigger | null>(null), closed = ref(-1), lib = ref<InstanceType<typeof LibraryPicker> | null>(null);
function look() {
  const el = box.value; if (!el || el.selectionStart !== el.selectionEnd) { mention.value = null; return; }
  const t = triggerAt(el.value, el.selectionStart);
  if (t && t.start === closed.value) { mention.value = null; return; }
  if (!t) closed.value = -1;
  if (t && !mention.value) void loadLibrary();
  mention.value = t;
}
function chosen(item: Item) {
  const t = mention.value, el = box.value; if (!t || !el) return;
  const r = insertItem(el.value, t, item);
  c.text.value = r.text; mention.value = null; closed.value = -1; walking.value = !!item.prompt;
  void nextTick(() => { el.focus(); el.setSelectionRange(r.from, r.to); look(); });
}
function dollar() {
  const el = box.value; if (!el || c.off.value) return;
  el.focus();
  const at = el.selectionStart, pre = el.value.slice(0, at), lead = pre && !/\s$/.test(pre) ? " " : "";
  c.text.value = pre + lead + "$" + el.value.slice(el.selectionEnd);
  void nextTick(() => { const to = at + lead.length + 1; el.setSelectionRange(to, to); closed.value = -1; look(); });
}
watch(() => c.text.value, (t) => { if (!t) walking.value = false; void nextTick(look); });

// Up and Down walk the owner's earlier prompts
const browsing = ref(-1);
let draft = "", recalled = "";
watch(() => c.text.value, (t) => { if (t !== recalled) browsing.value = -1; });
function walk(older: boolean) {
  if (browsing.value < 0) draft = c.text.value;
  const to = recall(c.history(), browsing.value, draft, older);
  if (!to) return false;
  recalled = to.text; browsing.value = to.at; c.text.value = to.text;
  void nextTick(() => { const at = older ? 0 : to.text.length; box.value?.setSelectionRange(at, at); });
  return true;
}
function send(now: boolean) { if (canSend.value && c.send(now)) browsing.value = -1; }
function onKey(e: KeyboardEvent) {
  const el = box.value!;
  if (mention.value && lib.value?.key(e)) { e.preventDefault(); return; }
  if (e.key === "Tab" && !e.shiftKey && walking.value) { const b = nextBlank(el.value, el.selectionEnd); if (b) { e.preventDefault(); el.setSelectionRange(b.from, b.to); return; } }
  const act = keyAction(e, { sendKey: prefs.sendKey, caretAtStart: el.selectionStart === 0 && el.selectionEnd === 0, caretAtEnd: el.selectionStart === el.value.length, empty: !c.text.value, browsing: browsing.value >= 0 });
  if (!act) return;
  if (act === "older" || act === "newer") { if (walk(act === "older")) e.preventDefault(); return; }
  e.preventDefault();
  if (!e.repeat) send(act === "send-now");
}

// ⌘. stops the agent's turn
const canStop = computed(() => c.working.value && !c.isRoot && !c.gone.value && can(c.agent.value, "interrupt"));
const stopKey = (e: KeyboardEvent) => { if (props.active && e.metaKey && e.key === "." && canStop.value && !e.defaultPrevented) { e.preventDefault(); void c.stop(); } };
addEventListener("keydown", stopKey);
onBeforeUnmount(() => { ro?.disconnect(); removeEventListener("keydown", stopKey); });

// pictures: pasted, dropped or picked
function paste(e: ClipboardEvent) {
  const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  e.preventDefault(); c.addPics(files);
}
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files") && !c.off.value;
function over(e: DragEvent) { if (!hasFiles(e)) return; e.preventDefault(); dropping.value = true; }
function leave(e: DragEvent) { if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) dropping.value = false; }
function drop(e: DragEvent) { if (!hasFiles(e)) return; e.preventDefault(); dropping.value = false; c.addPics([...e.dataTransfer!.files]); }
function picked(e: Event) { const el = e.target as HTMLInputElement; c.addPics([...(el.files ?? [])]); el.value = ""; box.value?.focus(); }
defineExpose({ focus: () => box.value?.focus({ preventScroll: true }), openPlan: () => shelf.value?.openPlan() });
</script>

<template>
  <div class="composer">
    <p v-if="c.error.value" class="oops" role="alert"><Icon name="info" :size="14" />{{ c.error.value }}</p>
    <OwnerHold v-if="c.agent.value?.ownerHoldAt && !c.gone.value" :agent="c.name" />
    <QuestionCard v-if="!questionsOpen(c.name)" :chat="c" @gone="box?.focus({ preventScroll: true })" />
    <div class="stack" @dragover="over" @dragenter="over" @dragleave="leave" @drop="drop">
      <LibraryPicker v-if="mention" ref="lib" :query="mention.query" @pick="chosen" @close="closed = mention!.start; mention = null" />
      <Shelf ref="shelf" :chat="c" />
      <div class="box" :class="{ dropping }" @click.self="box?.focus()">
        <ul v-if="refs.length" class="refs" aria-label="References to send">
          <li v-for="h in refs" :key="h.id"><span class="rf" :title="h.label"><em>{{ h.tag }}</em><span class="rf-t">{{ h.label }}</span></span><button type="button" :aria-label="`Remove reference ${h.label}`" title="Remove" @click="dropRef(c.name, h.id)"><Icon name="x" :size="11" /></button></li>
        </ul>
        <ul v-if="c.pics.value.length" class="pics" aria-label="Pictures to send">
          <li v-for="(p, n) in c.pics.value" :key="p.id" :class="{ up: !p.path && !p.error, no: p.error }" :title="p.error">
            <img :src="p.src" :alt="p.error ?? `Picture ${n + 1}`" />
            <i v-if="!p.path && !p.error" class="spin" role="img" aria-label="Saving" />
            <button type="button" :aria-label="`Remove picture ${n + 1}`" title="Remove" @click="c.dropPic(p.id)"><Icon name="x" :size="11" /></button>
          </li>
        </ul>
        <textarea ref="box" v-model="c.text.value" rows="1" :disabled="!!c.off.value" :placeholder="words" :aria-label="`Message ${c.name}`" @keydown="onKey" @keyup="look" @click="look" @paste="paste" />
        <div class="bar">
          <button type="button" class="ic pick" aria-label="Attach a picture" title="Attach a picture" :disabled="!!c.off.value" @click="picker?.click()"><Icon name="image" :size="16" /></button>
          <button ref="gear" type="button" class="ic" :class="{ on: settings }" aria-label="Composer settings" title="Composer settings" :aria-expanded="settings" aria-haspopup="dialog" @click="settings = !settings"><Icon name="sliders" :size="16" /></button>
          <button type="button" class="ic" :class="{ on: !!mention }" aria-label="Library: skills and prompts" title="Library: skills and prompts ($)" :aria-expanded="!!mention" aria-haspopup="dialog" :disabled="!!c.off.value" @click="dollar"><Icon name="library" :size="16" /></button>
          <input ref="picker" type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden @change="picked" />
          <span v-if="c.bytes.value" class="bytes" :class="{ bad: c.bytes.value > LIMIT }">{{ c.bytes.value }} of {{ LIMIT }} bytes</span>
          <ComposerSwitches :chat="c" />
          <span v-if="hint" class="hint" title="Return queues, ⌘Return sends now">Return queues, ⌘Return sends now</span>
          <ContextRing :chat="c" />
          <button v-if="canStop" type="button" class="round stop" :disabled="c.stopping.value" aria-label="Stop the current turn" title="Stop the current turn (⌘.)" @click="c.stop()"><i data-own-radius /></button>
          <button type="button" class="round send" :class="{ ready: canSend }" :disabled="!canSend" :aria-label="sendTitle(prefs.sendKey, c.picsBusy.value)" :title="sendTitle(prefs.sendKey, c.picsBusy.value)" @click="send(false)"><Icon name="arrow-up" :size="16" /></button>
        </div>
      </div>
    </div>
    <Popover :open="settings" :anchor="gear" :width="360" label="Composer settings" @close="settings = false">
      <ComposerSettings :agent="c.name" :is-root="c.isRoot" />
    </Popover>
  </div>
</template>

<style scoped>
.composer{display:flex;flex-direction:column;gap:8px;flex:0 1 auto;min-height:0;width:100%;max-width:calc(var(--an-size-lane) + 2 * var(--composer-side));margin:0 auto;padding:0 var(--composer-side) var(--chat-bottom)}
.oops{display:flex;align-items:center;gap:6px;margin:0;padding:0 4px;font:var(--an-font-small);color:var(--an-bad)}
.stack{position:relative;display:flex;flex-direction:column;min-width:0;min-height:0}
/* solid, never see-through: card with a 6 % white top sheen, ink edge, soft drop (ComposerView.swift:104-120) */
.box{--an-r:var(--an-radius-composer);--an-inset:10px;flex:none;position:relative;z-index:10;display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px 10px 10px 16px;border-radius:var(--an-radius-composer);background:linear-gradient(color-mix(in srgb,var(--an-sheen) 6%,transparent),transparent 80px),var(--an-card);box-shadow:inset 0 0 0 .75px var(--an-ink-12),0 6px 14px color-mix(in srgb,var(--an-shade) 30%,transparent)}
.box.dropping{outline:2px dashed var(--an-sel);outline-offset:-1px}
.bad{color:var(--an-bad);font:var(--an-font-small)}
.refs{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.refs li{display:inline-flex;align-items:center;gap:2px;max-width:100%;min-width:0}
/* a reference from Sidekick (page 10 "Refer anything"): a 28 px pill in the select colour, its kind as a tag at the left */
.rf{display:inline-flex;align-items:center;gap:8px;min-width:0;max-width:100%;height:28px;padding:0 12px 0 4px;border-radius:999px;background:color-mix(in srgb,var(--sel) 16%,transparent);font:var(--an-font-ref);color:var(--ink)}
.rf em{flex:none;height:20px;padding:0 8px;border-radius:999px;background:color-mix(in srgb,var(--sel) 30%,transparent);font:var(--an-font-pill);line-height:20px;font-style:normal}
.rf-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.refs button{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--an-muted);cursor:pointer}
.refs button:hover{background:var(--an-ink-9);color:var(--an-ink)}
.pics{display:flex;gap:8px;margin:0;padding:0;overflow-x:auto;list-style:none}
.pics li{position:relative;flex:none;width:64px;height:64px;border-radius:var(--an-radius-field);overflow:hidden;box-shadow:inset 0 0 0 1px var(--an-ink-14)}
.pics img{width:100%;height:100%;object-fit:cover}
.pics .up img{opacity:.45}
.pics .no img{opacity:.25}
.pics .no::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1.5px var(--an-bad);pointer-events:none}
.pics button{position:absolute;top:3px;right:3px;z-index:1;display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:50%;background:color-mix(in srgb,var(--an-shade) 68%,transparent);color:var(--an-on-accent);cursor:pointer}
.spin{position:absolute;inset:23px;border-radius:50%;border:2px solid var(--an-ink-18);border-top-color:var(--an-ink);animation:turn .8s linear infinite}
@keyframes turn{to{transform:rotate(360deg)}}
textarea{display:block;width:100%;max-height:200px;margin:0;padding:2px 0 0;border:0;background:none;color:var(--an-ink);font:var(--an-font-chat);resize:none;overflow-y:auto;overscroll-behavior:contain}
textarea:focus{outline:none}
textarea::placeholder{color:var(--an-muted)}
textarea:disabled{opacity:.6}
.box:focus-within{box-shadow:inset 0 0 0 1px var(--an-ink-20),0 6px 14px color-mix(in srgb,var(--an-shade) 30%,transparent)}
.bar{display:flex;align-items:center;gap:4px;min-width:0}
.ic,.round{display:inline-grid;place-items:center;flex:none;width:30px;height:30px;padding:0;border:0;cursor:pointer;transition:transform var(--an-dur-hover) var(--an-ease-hover)}
.ic{border-radius:var(--an-radius-button);background:none;color:var(--an-muted)}
.ic.pick{margin-left:-8px}
.ic:hover:not(:disabled),.ic.on{background:var(--an-ink-9);color:var(--an-ink)}
.ic:disabled{opacity:.4;cursor:default}
.bytes{font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.space{flex:1}
.hint{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:var(--an-font-foot);color:var(--an-muted);margin-right:4px}
.round{--an-inset2:10px;border-radius:var(--an-r-in)}
.round:active:not(:disabled){transform:scale(var(--an-press))}
.stop{background:var(--an-bad)}
.stop i{width:10px;height:10px;border-radius:2px;background:var(--an-on-accent)}
.stop:disabled{opacity:.5}
.send{background:var(--an-ink-12);color:var(--an-muted)}
.send.ready{background:var(--an-ink);color:var(--an-bg)}
.send:disabled{cursor:default}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
</style>
