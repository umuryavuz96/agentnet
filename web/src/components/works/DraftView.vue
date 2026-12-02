<script setup lang="ts">
// The body of a draft's panel (Sidekick draft mode): the draft drawn with the chat's own renderer for its block kind, its rows
// editable in place, and the draft's own buttons. A button sends the agent one structured prompt; the row under the buttons
// says the action runs, then done or failed from the agent's result. The list is never redrawn whole: rows are keyed by id.
import { computed } from "vue";
import ChatBlock from "../ChatBlock.vue";
import TicketsCard from "../chat/TicketsBlock.vue";
import { draftBlock, editDraft, runDraftAction, runLine, type DraftState } from "../../works/draft";
import type { TicketsBlock, Ticket } from "../../chatTickets";

const props = defineProps<{ draft: DraftState }>();
const block = computed(() => draftBlock(props.draft));
const line = computed(() => runLine(props.draft));
const acts = computed(() => props.draft.actions.map((a) => ({ ...a, running: props.draft.run?.action === a.id && props.draft.run.state === "running" })));
const busy = computed(() => props.draft.run?.state === "running" || props.draft.state !== "open");
const edit = (key: string, fields: Partial<Ticket>) => void editDraft(props.draft.id, { op: "set", key, fields: fields as Record<string, unknown> });
const remove = (key: string) => void editDraft(props.draft.id, { op: "remove", key });
const run = (id: string) => { if (!busy.value) void runDraftAction(props.draft.id, id); };
</script>

<template>
  <div class="dv">
    <p v-if="!block" class="dv-none">This draft does not draw as a {{ draft.kind }} block.</p>
    <TicketsCard v-else-if="block.type === 'tickets'" :block="block as TicketsBlock" :editable="draft.state === 'open'" :can-send="false" :actions="draft.state === 'open' ? acts : undefined" :busy="busy" @edit="edit" @remove="remove" @action="run" />
    <template v-else>
      <ChatBlock :block="block" :can-send="false" />
      <div v-if="draft.state === 'open'" class="dv-acts">
        <button v-for="a in draft.actions" :key="a.id" type="button" :class="['dv-pill', { primary: a.primary }]" :disabled="busy" :data-action="a.id" @click="run(a.id)">{{ a.label }}</button>
      </div>
    </template>
    <Transition name="dv-fade" mode="out-in">
      <p v-if="line" :key="line.text" :class="['dv-run', line.tone]" role="status">{{ line.text }}</p>
    </Transition>
  </div>
</template>

<style scoped>
.dv{display:grid;align-content:start;gap:12px;min-width:0}
.dv-none{margin:0;color:var(--muted);font-size:13px}
.dv-acts{display:flex;gap:8px;flex-wrap:wrap}
.dv-pill{min-height:36px;padding:0 14px;border:1px solid var(--line);border-radius:999px;background:transparent;color:var(--ink);font:600 13px var(--body);cursor:pointer}
.dv-pill.primary{background:var(--sel);border-color:transparent;color:#07172b}
.dv-pill:disabled{opacity:.45;cursor:default}
.dv-run{margin:0;padding:8px 12px;border-radius:10px;font-size:13px;background:var(--track);color:var(--ink)}
.dv-run.ok{background:color-mix(in srgb,var(--on) 14%,transparent)}
.dv-run.bad{background:color-mix(in srgb,var(--bad) 14%,transparent)}
.dv-fade-enter-active,.dv-fade-leave-active{transition:opacity .16s ease}
.dv-fade-enter-from,.dv-fade-leave-to{opacity:0}
</style>
