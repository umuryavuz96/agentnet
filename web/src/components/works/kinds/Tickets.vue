<script setup lang="ts">
// Kind `tickets`: tickets to create in a tracker, one tile (design page 10, the tickets draft): "To create in" the tool and the count, a row
// per ticket with its title and, at the right, its type, points and parent. Every field edits in place; × leaves a ticket out;
// Alt+Up/Down moves it. The project, if the agent named one, shows on hover of the tile (page 10 draws no project key). An empty description folds until the row has focus.
import { computed } from "vue";
import Icon from "../../../ui/Icon.vue";
import Tile from "../Tile.vue";
import { connectorName } from "../../../next/chat/toolText";
import { changed, moveKey, revert, str, ticketTags as tags } from "./edit";
import { makeForRow } from "../../../works/refer";
import { vRefer } from "../../../works/referMenu";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const items = computed(() => props.content.items);
const project = computed(() => str(props.content.meta.project));
const tool = computed(() => { const t = str(props.content.meta.tool); return t ? connectorName(t) : null; });
const save = (key: string, field: string, stored: string, e: Event, allowEmpty = false) => {
  const v = changed(e, stored, allowEmpty);
  if (v !== null && !props.locked) emit("edit", key, { [field]: v });
};
const move = (key: string, at: number, e: KeyboardEvent) => { const to = moveKey(e, at, items.value.length); if (to !== null && !props.locked) emit("move", key, to); };
const count = (n: number) => `${n} ${n === 1 ? "ticket" : "tickets"}`;
</script>

<template>
  <Tile :label="`To create${tool ? ` in ${tool}` : ''}`" :count="items.length" class="kr" data-kind="tickets" :title="project ? `Project ${project}` : undefined">
    <TransitionGroup tag="ol" name="kr" class="sk-ls kr-list" :aria-label="count(items.length)">
      <li v-for="(t, i) in items" :key="t.id" class="kr-row" data-row v-refer="(q: string | null) => makeForRow(head.id, t.id, str(t.title), q)" @keydown="move(t.id, i, $event)">
        <div class="kr-main">
          <div class="kr-line">
            <input class="kr-in kr-strong" :value="str(t.title)" :readonly="locked" maxlength="200" :aria-label="`Ticket ${i + 1} title`" @change="save(t.id, 'title', str(t.title), $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown.esc="revert($event, str(t.title))" />
            <span v-if="tags(t)" class="sk-o">{{ tags(t) }}</span>
          </div>
          <textarea :class="['kr-in', 'kr-soft', { 'kr-fold': !str(t.description) }]" rows="1" :value="str(t.description)" :readonly="locked" :placeholder="locked ? '' : 'Add a description'" :aria-label="`Ticket ${i + 1} description`" @change="save(t.id, 'description', str(t.description), $event, true)" @keydown.esc="revert($event, str(t.description))" />
        </div>
        <button v-if="!locked" type="button" class="kr-x" :aria-label="`Leave out ticket ${i + 1}`" @click="emit('remove', t.id)"><Icon name="x" :size="14" /></button>
      </li>
    </TransitionGroup>
  </Tile>
</template>

<style src="./kinds.css"></style>
<style>
/* an empty description takes no room until the owner is in the row (a field of it has focus) */
.kr-row:not(:focus-within) .kr-fold{display:none}
</style>
