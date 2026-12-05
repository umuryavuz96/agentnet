<script setup lang="ts">
// Kind `checklist`: lines to agree on. The box ticks a line, the text edits in place, × removes it, Alt+Up/Down moves it.
import { computed } from "vue";
import Icon from "../../../ui/Icon.vue";
import { changed, moveKey, revert, str } from "./edit";
import { makeForRow } from "../../../works/refer";
import { vRefer } from "../../../works/referMenu";
import type { KindEmits, KindProps } from "./types";

const props = defineProps<KindProps>();
const emit = defineEmits<KindEmits>();
const items = computed(() => props.content.items);
const done = computed(() => items.value.filter((i) => i.done === true).length);
const save = (key: string, stored: string, e: Event) => { const v = changed(e, stored); if (v !== null && !props.locked) emit("edit", key, { text: v }); };
const tick = (key: string, was: boolean) => { if (!props.locked) emit("edit", key, { done: !was }); };
const move = (key: string, at: number, e: KeyboardEvent) => { const to = moveKey(e, at, items.value.length); if (to !== null && !props.locked) emit("move", key, to); };
</script>

<template>
  <div class="kr" data-kind="checklist">
    <p class="kr-meta"><b>{{ done }} of {{ items.length }}</b> done</p>
    <TransitionGroup tag="ul" name="kr" class="kr-list" :aria-label="`${done} of ${items.length} done`">
      <li v-for="(c, i) in items" :key="c.id" class="kr-row" data-row v-refer="(q: string | null) => makeForRow(head.id, c.id, str(c.text), q)" @keydown="move(c.id, i, $event)">
        <button type="button" class="kr-ck" role="checkbox" :aria-checked="c.done === true" :aria-label="`Line ${i + 1} done`" :disabled="locked" @click="tick(c.id, c.done === true)"><Icon v-if="c.done === true" name="check" :size="12" /></button>
        <div class="kr-main">
          <input class="kr-in" :value="str(c.text)" :readonly="locked" maxlength="500" :aria-label="`Line ${i + 1}`" @change="save(c.id, str(c.text), $event)" @keydown.enter="($event.target as HTMLInputElement).blur()" @keydown.esc="revert($event, str(c.text))" />
        </div>
        <button v-if="!locked" type="button" class="kr-x" :aria-label="`Remove line ${i + 1}`" @click="emit('remove', c.id)"><Icon name="x" :size="14" /></button>
      </li>
    </TransitionGroup>
  </div>
</template>

<style src="./kinds.css"></style>
