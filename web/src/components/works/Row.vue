<script setup lang="ts">
// One row of the Works list (board ".sw-row"): the id, the title over its line, then the Built and Last columns. The open
// questions of a tracked work sit at the end of its line (the Open column was empty on every goal row: root's review, AGENT-1161). A click or
// Enter opens it in the Sidekick pane. `open` (a project or an epic) adds the fold chevron before the id. The line, the Open count
// and the Built ring are the caller's (slots), so a work, a goal, a ticket, a project and an epic share this one row.
import Icon from "../../ui/Icon.vue";
import "./rows.css";

withDefaults(defineProps<{ id: string; title: string; last: string; cur?: boolean; open?: boolean | null; nLabel?: string; pLabel?: string; pTitle?: string }>(), { open: null }); // a missing boolean prop is false in Vue: null keeps "no chevron"
const emit = defineEmits<{ pick: []; fold: [] }>();
</script>

<template>
  <div class="sx-r wk-r" :class="{ cur }" role="button" tabindex="0" :aria-current="cur || undefined" @click="emit('pick')" @keydown.enter.self.prevent="emit('pick')" @keydown.space.self.prevent="emit('pick')">
    <span class="wk-id"><button v-if="open != null" type="button" class="wk-tg" :class="{ on: open }" :aria-expanded="open" :aria-label="`${open ? 'Fold' : 'Unfold'} ${id}`" @click.stop="emit('fold')" @keydown.enter.stop @keydown.space.stop><Icon name="chevron-right" :size="13" /></button>{{ id }}</span>
    <div class="wk-m">
      <b>{{ title }}</b>
      <div class="wk-ln"><slot /><span class="wk-n" :aria-label="nLabel"><slot name="n" /></span></div>
    </div>
    <span class="wk-p" :aria-label="pLabel" :title="pTitle"><slot name="p" /></span>
    <span class="wk-t">{{ last }}</span>
  </div>
</template>
