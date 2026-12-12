<script setup lang="ts">
// "Who uses <it>?" for an account or a program: per agent type its Tools, its Browser and the program, each apart (who.ts, docs/api.md
// "Who may use it"). Nobody is chosen at first; a tick gives Tools read only, Browser on, the program on. The rows keep the order of the
// opening (chosen ones on top), so a tick never moves a row. Save sends only the changes, one per field. A type that names the service
// directly too is said, with the move to the connection in one write.
import { computed, reactive, ref, watch } from "vue";
import { api } from "../../ui/api";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import Seg from "../ui/Seg.vue";
import Sheet from "./Sheet.vue";
import { changesOf, changeText, isChosen, moveBody, saveChanges, ticked, whoPath, type Choice, type WhoAnswer, type WhoQuery } from "./who";

/** What the sheet is for: `key` changes when another one opens, `title` is its name, `service` the label for the direct entry. */
export interface WhoTarget { key: string; title: string; query: WhoQuery; service?: string }
const p = defineProps<{ target: WhoTarget | null }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const q = computed(() => p.target?.query ?? null);
const got = ref<WhoAnswer | null>(null), err = ref(""), saving = ref(false), find = ref(""), moving = ref("");
const set = reactive<Record<string, Pick<Choice, "tools" | "browser" | "server">>>({});
const order = ref<{ chosen: string[]; other: string[] }>({ chosen: [], other: [] });

async function load() {
  got.value = null; err.value = ""; find.value = "";
  for (const k of Object.keys(set)) delete set[k];
  if (!q.value) return;
  try {
    const a = await api<WhoAnswer>(whoPath(q.value));
    for (const c of a.types) set[c.type] = { tools: c.tools, browser: c.browser, server: c.server };
    order.value = { chosen: a.types.filter(isChosen).map((c) => c.type), other: a.types.filter((c) => !isChosen(c)).map((c) => c.type) };
    got.value = a;
  } catch (e) { err.value = (e as Error).message; }
}
watch(() => p.target?.key, (k) => { if (k) void load(); }, { immediate: true });

const shown = (list: string[]) => list.filter((t) => t.includes(find.value.trim().toLowerCase()));
const before = computed(() => new Map((got.value?.types ?? []).map((c) => [c.type, c])));
const changes = computed(() => (got.value ? changesOf(got.value.types, set) : []));
const summary = computed(() => changes.value.map((c) => changeText(c, before.value.get(c.type))).join(", "));
const readOnly = computed(() => got.value?.limit === "read");
const TOOLS_ALL = [["off", "Off"], ["read", "Read only"], ["all", "Everything"]] as const;
const toolItems = (t: string) => [...(readOnly.value ? TOOLS_ALL.slice(0, 2) : TOOLS_ALL), ...(set[t]?.tools === "some" ? [["some", "Some tools"] as const] : [])];
const BROWSER = [["off", "Off"], ["on", "On"]] as const;
const cols = computed(() => ["minmax(0,1fr)", q.value?.connection ? "300px" : "", q.value?.browser || q.value?.server ? "120px" : ""].filter(Boolean).join(" "));
const tick = (t: string, on: boolean) => { if (q.value) set[t] = ticked(q.value, on); };

/** The type keeps only the connection: the direct entry goes in the same write. A change waiting in the sheet is kept. */
async function move(type: string) {
  const c = before.value.get(type);
  if (!c || !q.value?.connection || moving.value) return;
  moving.value = type; err.value = "";
  try {
    const now = await api<Choice>(`v1/panel/who/${type}`, { method: "PUT", body: moveBody(c, q.value.connection) });
    got.value = { ...got.value!, types: got.value!.types.map((x) => (x.type === type ? now : x)) };
    set[type] = { ...set[type], tools: now.tools };
    emit("saved");
  } catch (e) { err.value = (e as Error).message; } finally { moving.value = ""; }
}
async function save() {
  if (!q.value || !got.value || !changes.value.length) return;
  saving.value = true; err.value = "";
  try {
    await saveChanges(q.value, got.value.types, changes.value, (type, body) => api<Choice>(`v1/panel/who/${type}`, { method: "PUT", body }));
    emit("saved"); emit("close");
  } catch (e) {
    err.value = `${(e as Error).message}. Nothing after it was saved; the list now shows what is saved.`;
    const keep = err.value; await load(); err.value = keep;
  } finally { saving.value = false; }
}
</script>

<template>
  <Sheet :open="!!target" :width="760" :height="780" :label="`Who uses ${target?.title ?? ''}?`" @close="emit('close')">
    <header class="head">
      <h2>Who uses {{ target?.title }}?</h2>
      <button type="button" class="x" aria-label="Close" @click="emit('close')"><Icon name="x" :size="18" /></button>
    </header>
    <p class="lead">Choose the agent types that may use it. Every agent of a chosen type gets what you set here.<template v-if="q?.server"> The program runs on this computer for each agent of the type.</template><template v-if="q?.connection && readOnly"> Tools can never be more than the connection: it is read only.</template></p>
    <label class="find"><Icon name="search" :size="15" /><input v-model="find" type="search" placeholder="Find an agent type" aria-label="Find an agent type" /><span v-if="got" class="n">{{ got.types.length }} types</span></label>
    <div class="box" role="list" aria-label="Agent types" :style="{ '--cols': cols }">
      <div class="colh" aria-hidden="true"><span>Agent type</span><span v-if="q?.connection"><Icon name="wrench" :size="12" />Tools</span><span v-if="q?.browser"><Icon name="globe" :size="12" />Browser</span><span v-if="q?.server"><Icon name="square-terminal" :size="12" />Program</span></div>
      <p v-if="!got && !err" class="msg" role="status">Reading the agent types…</p>
      <p v-else-if="got && !got.types.length" class="msg">No agent type yet. Make one on the Agents page first.</p>
      <template v-for="[title, list] in ([['Chosen', order.chosen], ['Other types', order.other]] as const)" :key="title">
        <p v-if="shown(list).length" class="grp">{{ title }} · {{ shown(list).length }}</p>
        <div v-for="t in shown(list)" :key="t" class="row" role="listitem" :class="{ on: isChosen(set[t] ?? {}) }">
          <label class="pick"><input type="checkbox" :checked="isChosen(set[t] ?? {})" :aria-label="`${t} may use it`" @change="tick(t, ($event.target as HTMLInputElement).checked)" /><b>{{ t }}</b></label>
          <template v-if="isChosen(set[t] ?? {})">
            <Seg v-if="q?.connection" :model-value="set[t]!.tools ?? 'off'" :items="toolItems(t)" :label="`Tools for ${t}`" @update:model-value="(v) => (set[t]!.tools = v)" />
            <Seg v-if="q?.browser" :model-value="set[t]!.browser ?? 'off'" :items="BROWSER" :label="`Browser for ${t}`" @update:model-value="(v) => (set[t]!.browser = v)" />
            <Seg v-if="q?.server" :model-value="set[t]!.server ?? 'off'" :items="BROWSER" :label="`Program for ${t}`" @update:model-value="(v) => (set[t]!.server = v)" />
          </template>
          <p v-if="q?.connection && before.get(t)?.direct" class="dir">
            <Icon name="triangle-alert" :size="13" />
            <span>{{ isChosen(before.get(t)!) ? `${t} gets ${target?.service ?? "it"} twice: from its own setup and through this connection.` : `${t} uses ${target?.service ?? "it"} directly from its own setup, not this connection.` }}</span>
            <button type="button" class="lnk" :disabled="!!moving" @click="move(t)">{{ moving === t ? "Moving…" : "Use only this connection" }}</button>
          </p>
        </div>
      </template>
    </div>
    <p class="note"><Icon name="clock" :size="14" /><span>A running agent gets a change at its next start. A new agent gets it when it starts.<template v-if="q?.browser"> A browser is never read only: an agent that has it can do all that you can on these sites.</template><span v-if="q?.connection && readOnly" class="lk"><Icon name="lock" :size="12" />Everything needs a connection with every right.</span></span></p>
    <p v-if="err" class="err" role="alert">{{ err }}</p>
    <footer class="act">
      <span class="sum">{{ changes.length ? `${changes.length} ${changes.length === 1 ? "change" : "changes"}: ${summary}` : "No change yet" }}</span>
      <AnButton @click="emit('close')">Cancel</AnButton>
      <AnButton kind="primary" data-first :disabled="!changes.length || saving" @click="save">{{ saving ? "Saving…" : changes.length > 1 ? `Save ${changes.length} changes` : "Save" }}</AnButton>
    </footer>
  </Sheet>
</template>

<style scoped>
.head{display:flex;align-items:center;gap:10px}
.head h2{margin:0;font:var(--an-font-card-title-lg);color:var(--an-ink)}
.x{display:grid;place-items:center;width:36px;height:36px;margin-left:auto;border:0;border-radius:50%;background:var(--an-ink-6);color:var(--an-ink);cursor:pointer}
.lead,.note,.err,.msg{margin:0;font:var(--an-font-small);color:var(--an-ink-2, var(--an-ink))}
.err{color:var(--an-bad)}
.note{display:flex;gap:8px;align-items:flex-start}.note > :first-child{flex:none;margin-top:2px}
.find{display:flex;align-items:center;gap:8px;height:36px;padding:0 12px;border-radius:var(--an-radius-field);background:var(--an-ink-6);color:var(--an-ink-2, var(--an-ink))}
.find input{flex:1;min-width:0;border:0;background:none;color:var(--an-ink);font:var(--an-font-small);outline:0}
.find .n{font:var(--an-font-note)}
/* the list scrolls inside; its columns line up with the head */
.box{flex:1;min-height:0;overflow:auto;border:1px solid var(--an-ink-12);border-radius:var(--an-radius-field)}
.colh,.row{display:grid;grid-template-columns:var(--cols);gap:12px;align-items:center;padding:0 12px}
.colh{position:sticky;top:0;z-index:1;height:32px;background:var(--an-sx-fill);border-bottom:1px solid var(--an-ink-12);font:var(--an-font-table-head);color:var(--an-ink-2, var(--an-ink))}
.colh span{display:flex;align-items:center;gap:5px}
.grp{margin:0;padding:8px 12px 4px;font:var(--an-font-table-head);color:var(--an-ink-2, var(--an-ink))}
.row{min-height:44px;border-top:1px solid var(--an-ink-6)}
.dir{grid-column:1/-1;display:flex;align-items:center;gap:6px;margin:-6px 0 8px 26px;font:var(--an-font-small);color:var(--an-ink-2, var(--an-ink))}
.dir > :first-child{flex:none;color:var(--an-pend)}
.dir .lnk{margin-left:4px;padding:0;border:0;background:none;color:var(--an-sel);font:inherit;cursor:pointer}
.dir .lnk:hover{text-decoration:underline}
.dir .lnk:disabled{opacity:.5;pointer-events:none}
.row > :deep(.an-seg){justify-self:start}
.lk{display:inline-flex;align-items:center;gap:4px;margin-left:4px}
.row.on{background:color-mix(in srgb,var(--an-sel) 6%,transparent)}
.pick{display:flex;align-items:center;gap:10px;min-width:0;min-height:44px;cursor:pointer}
.pick input{width:16px;height:16px;flex:none;margin:0;accent-color:var(--an-sel)}
.pick b{font:var(--an-font-unit);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.msg{padding:12px}
.act{display:flex;align-items:center;gap:8px}
.sum{flex:1;min-width:0;font:var(--an-font-small);color:var(--an-ink-2, var(--an-ink));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style>
