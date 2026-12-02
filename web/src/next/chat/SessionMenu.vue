<script setup lang="ts">
// The session menu in a chat header: reload plugins, restart. An agent that is not running shows nothing.
import { computed, ref } from "vue";
import { net } from "../../net";
import { directorName } from "../../director";
import Menu from "../ui/Menu.vue";
import HeaderRound from "./HeaderRound.vue";
import { restartItems } from "../agents/actions";

import { rowOf } from "./view";

const p = defineProps<{ agent: string; small?: boolean }>();
// a menu of its own: no separator above the first item
const items = computed(() => restartItems(rowOf(net.agents, p.agent)).map((i) => ({ ...i, sep: false })));
const label = computed(() => (p.agent === directorName() ? "Director actions" : "Agent actions"));
const at = ref<HTMLElement | null>(null), open = ref(false);
</script>

<template>
  <span v-if="items.length" ref="at" class="sm">
    <HeaderRound icon="ellipsis" :name="label" :small="small" aria-haspopup="menu" :aria-expanded="open" @click="open = !open" />
    <Menu :open="open" :anchor="at" :items="items" :label="label" @close="open = false" />
  </span>
</template>

<style scoped>
.sm{display:inline-flex;flex:none}
</style>
