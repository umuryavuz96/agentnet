<script setup lang="ts">
// Kind `tickets`: tickets to create in a tracker. One row per ticket: title, type and points, the description under it. Every
// field edits in place; × leaves a ticket out; Alt+Up/Down moves it. The tracker project, if the agent named one, heads the list.
import { computed } from "vue";
import Icon from "../../../ui/Icon.vue";
import { changed, moveKey, refer, revert, str } from "./edit";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const items = computed(() => props.content.items);
const project = computed(() => str(props.content.meta.project));
const save = (key: string, field: string, stored: string, e: Event, allowEmpty = false) => {
  const v = changed(e, stored, allowEmpty);
  if (v !== null && !props.locked) emit("edit", key, { [field]: v });
};
const move = (key: string, at: number, e: KeyboardEvent) => { const to = moveKey(e, at, items.value.length); if (to !== null && !props.locked) emit("move", key, to); };
const count = (n: number) => `${n} ${n === 1 ? "ticket" : "tickets"}`;
</script>

<template>
  <div class="kr" data-kind="tickets">
    <p class="kr-meta"><b>{{ count(items.length) }}</b><template v-if="project"> · to {{ project }}</template></p>
    <TransitionGroup tag="ol" name="kr" class="kr-list" :aria-label="count(items.length)">
      <li v-for="(t, i) in items" :key="t.id" class="kr-row" data-row :data-refer="refer(str(t.title), str(t.description) || undefined)" @keydown="move(t.id, i, $event)">
        <span class="kr-n" aria-hidden="true">{{ i + 1 }}</span>
        <div class="kr-main">
          <div class="kr-line">
            <input class="kr-in kr-strong" :value="str(t.title)" :readonly="locked" maxlength="200" :aria-label="`Ticket ${i + 1} title`" @change="save(t.id, 'title', str(t.title), $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown.esc="revert($event, str(t.title))" />
            <span v-if="t.type" class="kr-tag">{{ str(t.type) }}</span>
            <span v-if="typeof t.points === 'number'" class="kr-tag">{{ t.points }} pt</span>
            <span v-if="t.parent" class="kr-tag">{{ str(t.parent) }}</span>
          </div>
          <textarea class="kr-in kr-soft" rows="1" :value="str(t.description)" :readonly="locked" :placeholder="locked ? '' : 'Add a description'" :aria-label="`Ticket ${i + 1} description`" @change="save(t.id, 'description', str(t.description), $event, true)" @keydown.esc="revert($event, str(t.description))" />
        </div>
        <button v-if="!locked" type="button" class="kr-x" :aria-label="`Leave out ticket ${i + 1}`" @click="emit('remove', t.id)"><Icon name="x" :size="14" /></button>
      </li>
    </TransitionGroup>
  </div>
</template>

<style src="./kinds.css"></style>
