<script setup lang="ts">
// One list of the setup modal (skills, programs, browser accounts): what the agent gets with where each comes from,
// a switch for what a lower level gives (an agent only) and a remove button for this level's own. The search at the
// top adds from the library.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import Switch from "../ui/Switch.vue";
import AddFrom from "./AddFrom.vue";
import { fromWord, type Level, type LibItem, type Row } from "../pagekit/standing";

const p = defineProps<{
  title: string; level: Level; rows: readonly Row[]; lib: readonly LibItem[];
  /** the word for one item, in "Add a skill from the library" */ noun: string;
  /** an agent may switch off what a lower level gives */ canOff: boolean;
  readonly?: boolean; empty: string; err?: string; sub?: string;
  /** also takes a typed name the library does not have, with this placeholder */ free?: RegExp; place?: string;
}>();
const emit = defineEmits<{ add: [name: string]; remove: [name: string]; on: [name: string, on: boolean] }>();
const have = computed(() => p.rows.map((r) => r.name));
</script>

<template>
  <section class="as-card" :aria-label="title">
    <h3 class="as-h">{{ title }} <span class="n">{{ rows.filter((r) => r.on).length }}</span></h3>
    <p v-if="sub" class="as-sub">{{ sub }}</p>
    <AddFrom v-if="!readonly" :lib="lib" :have="have" :placeholder="place ?? `Add a ${noun} from the library`" :label="`Add a ${noun}`" :free="free" :free-note="`Add this ${noun}`" @add="emit('add', $event)" />
    <p v-if="err" class="as-bad" role="alert">{{ err }}</p>
    <div v-if="rows.length" class="as-rows">
      <div v-for="r in rows" :key="r.name" class="as-row" :class="{ off: !r.on }">
        <span class="tx"><span class="nm" :title="r.name">{{ r.label }}</span><span v-if="r.about" class="ab" :title="r.about">{{ r.about }}</span></span>
        <span v-if="r.added" class="as-tag new">New</span>
        <span class="as-tag" :class="{ own: r.mine }">{{ fromWord(r.from, level) }}</span>
        <button v-if="r.mine && !readonly" type="button" class="as-x" :aria-label="`Remove ${r.label}`" @click="emit('remove', r.name)"><Icon name="x" :size="14" /></button>
        <Switch v-else-if="canOff && !readonly" :model-value="r.on" :label="`${r.label}: ${r.on ? 'on' : 'off'}`" @update:model-value="emit('on', r.name, $event)" />
      </div>
    </div>
    <p v-else class="as-none">{{ empty }}</p>
  </section>
</template>
