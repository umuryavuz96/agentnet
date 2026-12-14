<script setup lang="ts">
// One list of the setup modal (skills, programs, browser accounts): first what the agent has, with where each comes from,
// a switch for what a lower level gives (an agent only) and a remove button for this level's own. A row of its work folder
// is fixed (the setup does not change it); one that loses to another of the same name says which one counts. Below the
// list, the search adds from the library; with `browse` the library's items also stand below, each with its one line.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import Switch from "../ui/Switch.vue";
import AddFrom from "./AddFrom.vue";
import AnButton from "../ui/AnButton.vue";
import RowLogo from "../pagekit/RowLogo.vue";
import { vFit } from "../pagekit/fitText";
import { fromWord, picksOf, type Level, type LibItem, type Row } from "../pagekit/standing";

const p = defineProps<{
  title: string; level: Level; rows: readonly Row[]; lib: readonly LibItem[];
  /** the word for one item, in "Add a skill from the library" */ noun: string;
  /** an agent may switch off what a lower level gives */ canOff: boolean;
  readonly?: boolean; empty: string; err?: string; sub?: string;
  /** also takes a typed name the library does not have, with this placeholder */ free?: RegExp; place?: string;
  /** list the library's items under the list, to pick without a search */ browse?: boolean;
  /** each row starts with the logo of its service, or the neutral mark (programs) */ logos?: boolean;
}>();
const emit = defineEmits<{ add: [name: string]; remove: [name: string]; on: [name: string, on: boolean] }>();
const have = computed(() => p.rows.map((r) => r.name));
/** What it uses: on, and not lost to one of the same name. */
const count = computed(() => p.rows.filter((r) => r.on && !r.lost).length);
const picks = computed(() => (p.browse && !p.readonly ? picksOf(p.lib, have.value) : []));
</script>

<template>
  <section class="as-card" :aria-label="title">
    <h3 class="as-h">{{ title }} <span class="n">{{ count }}</span></h3>
    <p v-if="sub" class="as-sub">{{ sub }}</p>
    <div v-if="rows.length" class="as-rows">
      <div v-for="r in rows" :key="`${r.from}:${r.name}`" class="as-row" :class="{ off: !r.on, lost: !!r.lost }">
        <RowLogo v-if="logos" :name="r.name" :label="r.label" />
        <span class="tx"><span class="nm" :title="r.path ?? r.name">{{ r.label }}</span><span v-if="r.lost || r.about" v-fit="{ text: r.lost || r.about, on: true }" class="ab" :title="r.lost || r.about" /></span>
        <span v-if="r.added" class="as-tag new">New</span>
        <span class="as-tag" :class="{ own: r.mine }">{{ fromWord(r.from, level) }}</span>
        <button v-if="r.mine && !readonly" type="button" class="as-x" :aria-label="`Remove ${r.label}`" @click="emit('remove', r.name)"><Icon name="x" :size="14" /></button>
        <Switch v-else-if="canOff && !readonly && !r.fixed" :model-value="r.on" :label="`${r.label}: ${r.on ? 'on' : 'off'}`" @update:model-value="emit('on', r.name, $event)" />
      </div>
    </div>
    <p v-else class="as-none">{{ empty }}</p>
    <AddFrom v-if="!readonly" :lib="lib" :have="have" :placeholder="place ?? `Add a ${noun} from the library`" :label="`Add a ${noun}`" :free="free" :free-note="`Add this ${noun}`" :logos="logos" @add="emit('add', $event)" />
    <p v-if="err" class="as-bad" role="alert">{{ err }}</p>
    <template v-if="picks.length">
      <h4 class="as-h lib">In the library <span class="n">{{ picks.length }}</span></h4>
      <div class="as-rows">
        <div v-for="i in picks" :key="i.name" class="as-row">
          <RowLogo v-if="logos" :name="i.name" :label="i.label" />
          <span class="tx"><span class="nm">{{ i.label ?? i.name }}</span><span v-if="i.about" v-fit="{ text: i.about, on: true }" class="ab" :title="i.about" /></span>
          <AnButton small icon="plus" :aria-label="`Add ${i.label ?? i.name}`" @click="emit('add', i.name)">Add</AnButton>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.lib{margin-top:6px;padding-top:12px;border-top:1px solid var(--an-sx-edge)}
</style>
