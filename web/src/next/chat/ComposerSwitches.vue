<script setup lang="ts">
// Model, effort and run mode of the agent in view, in the composer's button bar (AGENT-1282 job d). The choices come only from the
// runtime view (switches.ts). A change posts to live-settings: 200 shows "from next turn"; 409 shows its reason and a "Restart and
// resume" button (the restart happens only after that click); 422 shows the server's text. The note sits in the bar's own line: no jump.
import { computed, onMounted, reactive, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Menu from "../ui/Menu.vue";
import type { MenuItem } from "../ui/menu";
import { loadRuntimes, type RuntimeView } from "../agents/runtimes";
import { change, modelPatch, switchView, type Outcome, type Patch } from "./switches";
import type { ChatData } from "./useChat";

const props = defineProps<{ chat: ChatData }>();
const list = ref<RuntimeView[]>([]);
onMounted(async () => { try { list.value = await loadRuntimes(); } catch { /* the controls stay off */ } });
const sent = reactive<Partial<Record<"model" | "effort" | "mode", string>>>({}); // a change the server took: shown until the agent row reports it
const view = computed(() => { const v = switchView(list.value, props.chat.agent.value, props.chat.isRoot); for (const k of ["model", "effort", "mode"] as const) if (sent[k] !== undefined) v[k].value = sent[k]!; return v; });
watch(() => [props.chat.agent.value?.model, props.chat.agent.value?.effort, props.chat.agent.value?.permissionMode], () => { for (const k of ["model", "effort", "mode"] as const) delete sent[k]; });
type Key = "model" | "effort" | "mode";
const KEYS: { key: Key; label: string }[] = [{ key: "model", label: "Model" }, { key: "effort", label: "Effort" }, { key: "mode", label: "Mode" }];
const open = ref<Key | null>(null), anchors = ref<Partial<Record<Key, HTMLElement | null>>>({});
const note = ref<Outcome | null>(null), pending = ref<Patch | null>(null), busy = ref(false);
const shown = (k: Key) => { const s = view.value[k]; return s.items.find((i) => i.value === s.value)?.label ?? (s.value || "Default"); };
const title = (k: Key, label: string) => view.value[k].off ?? `${label}: ${shown(k)}`;
const items = (k: Key): MenuItem[] => view.value[k].items.map((i) => ({ label: i.label, ...(i.hint ? { hint: i.hint } : {}), checked: i.value === view.value[k].value, run: () => void pick(k, i.value) }));
async function send(p: Patch, restart: boolean) {
  busy.value = true; pending.value = p;
  const o = await change(props.chat.name, p, restart);
  busy.value = false; note.value = o; if (o.kind !== "restart") { pending.value = null; if (o.kind === "live") Object.assign(sent, p); }
}
function pick(k: Key, value: string) { if (value === view.value[k].value) return; note.value = null; return send(k === "model" ? modelPatch(list.value, { ...props.chat.agent.value, effort: view.value.effort.value }, value) : { [k]: value }, false); }
const dismiss = () => { note.value = null; pending.value = null; };
const restart = () => (pending.value ? send(pending.value, true) : undefined);
</script>

<template>
  <div v-if="note && note.kind !== 'live'" class="cswitch ask" :class="note.kind" role="alert">
    <span class="why" :title="note.text">{{ note.kind === 'restart' ? 'Applies after a restart' : note.text }}</span>
    <button v-if="note.kind === 'restart'" type="button" class="again" :disabled="busy" @click="restart">Restart and resume</button>
    <button type="button" class="dismiss" aria-label="Dismiss" title="Dismiss" @click="dismiss"><Icon name="x" :size="13" /></button>
  </div>
  <div v-else class="cswitch" role="group" aria-label="Model, effort and mode">
    <template v-for="s in KEYS" :key="s.key">
      <button :ref="(el) => (anchors[s.key] = el as HTMLElement | null)" type="button" class="chip" :class="{ on: open === s.key }" :disabled="!!view[s.key].off || busy || !!chat.off.value" :title="title(s.key, s.label)" :aria-label="`${s.label}: ${shown(s.key)}`" aria-haspopup="menu" :aria-expanded="open === s.key" @click="open = open === s.key ? null : s.key">
        <span class="k">{{ s.label }}</span><span class="v">{{ shown(s.key) }}</span><Icon name="chevron-down" :size="11" />
      </button>
      <Menu :open="open === s.key" :items="items(s.key)" :anchor="anchors[s.key]" :label="s.label" :min-width="180" @close="open = null" />
    </template>
    <span class="note" :class="note?.kind" :title="note?.text" role="status" aria-live="polite">{{ note?.text }}</span>
  </div>
</template>

<style scoped>
.cswitch{display:flex;align-items:center;gap:4px;min-width:0;flex:1 1 auto}
.chip{display:inline-flex;align-items:center;gap:5px;flex:none;max-width:170px;height:30px;padding:0 8px;border:0;border-radius:var(--an-radius-button);background:none;color:var(--an-muted);font:var(--an-font-small);cursor:pointer;transition:background var(--an-dur-hover) var(--an-ease-hover),color var(--an-dur-hover) var(--an-ease-hover)}
.chip:hover:not(:disabled),.chip.on{background:var(--an-ink-9);color:var(--an-ink)}
.chip:disabled{opacity:.4;cursor:default}
.k{flex:none;color:var(--an-muted)}
.v{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-ink)}
.note{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-left:6px;font:var(--an-font-foot);color:var(--an-muted)}
.note.bad{color:var(--an-bad)}
.ask{gap:8px}
.why{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-small);color:var(--an-ink)}
.ask.bad .why{color:var(--an-bad)}
.dismiss{display:inline-grid;place-items:center;flex:none;width:26px;height:26px;padding:0;border:0;border-radius:var(--an-radius-button);background:none;color:var(--an-muted);cursor:pointer}
.dismiss:hover{background:var(--an-ink-9);color:var(--an-ink)}
.again{flex:none;height:26px;padding:0 10px;border:0;border-radius:var(--an-radius-button);background:var(--an-ink);color:var(--an-bg);font:var(--an-font-small);cursor:pointer}
.again:disabled{opacity:.5;cursor:default}
</style>
