<script setup lang="ts">
// The Status tab's view: Now and Next (the agent's plan steps, read live, no model call), then one heading per section the
// server names with its lines. Every line cites where it came from; a click scrolls that chat to the message and lights it.
// The first read shows grey lines in the same slots, replaced in place, so the panel never jumps.
import { computed, nextTick, ref, watch } from "vue";
import Skel from "../../../ui/Skel.vue";
import Icon from "../../../ui/Icon.vue";
import { readItems, type ItemsAnswer } from "../../../works/detail";
import { groupItems, lineTarget, type ItemView } from "../../../works/view";
import { citeLine, works } from "../../../works/store";
import type { ViewProps } from "./registry";

const props = defineProps<ViewProps>();
const emit = defineEmits<{ refer: [item: ItemView, quote: string | null] }>();
const data = ref<ItemsAnswer | null>(null), loaded = ref(false), failed = ref(false);
let asked = 0;
async function load() {
  const n = ++asked, id = props.workId;
  const r = await readItems(id);
  if (n !== asked) return; // a newer read (another work, a newer rev) wins
  if (r) { data.value = r; failed.value = false; } else failed.value = true;
  loaded.value = true;
}
watch(() => props.workId, () => { data.value = null; loaded.value = false; void load(); }, { immediate: true });
watch(() => props.rev, () => void load());

const groups = computed(() => (data.value ? groupItems(data.value.items, data.value.sections) : []));
const open = (i: ItemView) => { const t = lineTarget(i); if (t) citeLine(t.agent, t.item); };
/** A selection inside one line is the quote; else the whole line. */
function selected(): string | null { const s = getSelection()?.toString().trim(); return s ? s : null; }
// a reference chip opened this work at one of its lines: bring the line into view and light it once (after the first read)
const root = ref<HTMLElement | null>(null);
watch([() => works.open?.n, loaded], async () => {
  const o = works.open;
  if (!o?.line || o.id !== props.workId || !loaded.value) return;
  await nextTick();
  const el = root.value?.querySelector<HTMLElement>(`[data-item="${o.line}"]`);
  if (!el) return;
  el.scrollIntoView({ block: "nearest" });
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.animate([{ boxShadow: "0 0 0 2px var(--on)" }, { boxShadow: "0 0 0 2px transparent" }], { duration: still ? 1 : 1600, easing: "ease-out" });
}, { immediate: true });
defineExpose({ reload: load });
</script>

<template>
  <div ref="root" class="lv">
    <div class="lv-now">
      <p class="lv-step"><span class="lv-k">Now</span><span v-if="!loaded" class="lv-sk"><Skel :lines="1" /></span><span v-else class="lv-t">{{ data?.now?.text ?? "No step running" }}<i v-if="data?.now" class="lv-who">{{ data.now.agent }} · step {{ data.now.job }}.{{ data.now.n }}</i></span></p>
      <p class="lv-step"><span class="lv-k">Next</span><span v-if="!loaded" class="lv-sk"><Skel :lines="1" /></span><span v-else class="lv-t">{{ data?.next?.text ?? "Nothing planned" }}<i v-if="data?.next" class="lv-who">{{ data.next.agent }} · step {{ data.next.job }}.{{ data.next.n }}</i></span></p>
    </div>
    <p v-if="failed && !data" class="lv-none">Could not read this work. It tries again on the next change.</p>
    <template v-if="!loaded">
      <section v-for="n in 2" :key="'s' + n" class="lv-sec" aria-hidden="true"><h3 class="lv-h"><Skel :lines="1" /></h3><Skel :lines="3" /></section>
    </template>
    <section v-for="g in groups" v-else :key="g.kind" class="lv-sec" :data-kind="g.kind">
      <h3 class="lv-h">{{ g.label }}<span class="lv-n num">{{ g.items.length - g.closed.size }}<template v-if="g.closed.size"> open · {{ g.closed.size }} closed</template></span></h3>
      <p v-if="!g.items.length" class="lv-empty">None yet</p>
      <ul v-else class="lv-list">
        <li v-for="i in g.items" :key="i.id" :class="['lv-row', { closed: g.closed.has(i.id) }]" :data-item="i.id">
          <button type="button" class="lv-line" :title="lineTarget(i) ? 'Show this message in the chat' : undefined" :disabled="!lineTarget(i)" @click="open(i)" @contextmenu.prevent="emit('refer', i, selected())">
            <Icon v-if="g.closed.has(i.id)" name="check" :size="14" class="lv-ic" />
            <span class="lv-text">{{ i.text }}</span>
            <span class="lv-src">{{ i.state && g.closed.has(i.id) ? i.state + " · " : "" }}{{ i.ref.label }}</span>
          </button>
          <button type="button" class="lv-ref" :aria-label="`Refer in chat: ${i.text}`" title="Refer in chat" @click="emit('refer', i, selected())"><Icon name="message" :size="14" /></button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.lv{display:grid;align-content:start;gap:18px}
.lv-now{display:grid;gap:6px;padding:12px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2)}
.lv-step{margin:0;display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;align-items:baseline;font-size:13.5px;line-height:1.4}
.lv-k{color:var(--muted);font:600 11.5px/1.4 var(--mono);text-transform:uppercase;letter-spacing:.04em}
.lv-t{color:var(--ink);overflow-wrap:anywhere}
.lv-sk{display:block;padding-top:3px}
.lv-who{display:block;font-style:normal;color:var(--muted);font:500 11.5px/1.4 var(--mono)}
.lv-sec{display:grid;gap:6px}
.lv-h{margin:0;display:flex;align-items:baseline;gap:8px;color:var(--ink);font:700 13px/1.3 var(--body);text-transform:none}
.lv-n{color:var(--muted);font:500 11.5px/1 var(--mono)}
.lv-empty,.lv-none{margin:0;color:var(--muted);font-size:13px}
.lv-list{list-style:none;margin:0;padding:0;display:grid;gap:2px}
.lv-row{position:relative;display:flex;align-items:stretch;border-radius:10px}
.lv-line{flex:1;display:grid;grid-template-columns:minmax(0,1fr);gap:2px;min-height:44px;padding:7px 10px;border:0;border-radius:10px;background:transparent;color:var(--ink);text-align:left;font:inherit;cursor:pointer;transition:background-color .15s var(--ease)}
.lv-line:has(.lv-ic){grid-template-columns:16px minmax(0,1fr)}
.lv-line:has(.lv-ic) .lv-src{grid-column:2}
.lv-line:disabled{cursor:default}
.lv-line:not(:disabled):hover,.lv-row:focus-within .lv-line{background:var(--track)}
.lv-line:focus-visible,.lv-ref:focus-visible{outline:2px solid var(--on);outline-offset:-2px}
.lv-text{font-size:13.5px;line-height:1.45;overflow-wrap:anywhere;user-select:text}
.lv-src{color:var(--muted);font:500 11.5px/1.3 var(--mono);overflow-wrap:anywhere}
.lv-ic{margin-top:3px;color:var(--on)}
.closed .lv-text{color:var(--muted)}
.lv-ref{flex:none;display:grid;place-items:center;width:44px;border:0;border-radius:10px;background:transparent;color:var(--muted);cursor:pointer;opacity:0;transition:opacity .15s var(--ease)}
.lv-row:hover .lv-ref,.lv-ref:focus-visible{opacity:1}
@media (hover:none){.lv-ref{opacity:1}}
</style>
