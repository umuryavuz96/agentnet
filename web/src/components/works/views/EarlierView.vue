<script setup lang="ts">
// "All 23", tapped (design page 10, gap row A7): the chat's ended works and drafts by month, newest first, one tile a month.
// A month shows nine rows, then "12 more below" opens the rest in place.
import { computed, reactive } from "vue";
import Logo from "../../../next/chat/Logos/Logo.vue";
import Tile from "../Tile.vue";
import { works, ofChat, ended } from "../../../works/store";
import { openWork } from "../../../works/panel";
import { statusWord } from "../../../works/view";
import { byMonth, endWord } from "../../../works/home";
import { toolOf } from "../../../works/tool";

import AgentRef from "../../../next/pagekit/AgentRef.vue";
const props = defineProps<{ agent: string | null }>();
const ownerOf = (h: { agent: string | null; chats: { agent: string }[] }) => h.agent ?? h.chats[0]?.agent ?? null;
const CAP = 9;
const months = computed(() => byMonth(Object.values(works.byId).filter((h) => (!props.agent || ofChat(h, props.agent)) && ended(h))));
const open = reactive<Record<string, boolean>>({});
</script>

<template>
  <div class="sk-grid">
    <p v-if="!months.length" class="sk-nil">Nothing has ended yet.</p>
    <Tile v-for="m in months" :key="m.label" :label="m.label" :count="m.items.length">
      <div class="sk-rs">
        <button v-for="h in open[m.label] ? m.items : m.items.slice(0, CAP)" :key="h.id" type="button" class="sk-r" :data-work="h.id" @click="openWork(h.id)">
          <span v-if="toolOf(h)" class="sk-lg"><Logo :server="toolOf(h)!" :size="16" /></span>
          <b>{{ h.title }}</b><AgentRef v-if="!agent && ownerOf(h)" :name="ownerOf(h)!" flat /><span class="sk-o">{{ endWord(statusWord(h).label, h.statusAt) }}</span>
        </button>
      </div>
      <button v-if="!open[m.label] && m.items.length > CAP" type="button" class="sk-more" @click="open[m.label] = true">{{ m.items.length - CAP }} more below</button>
    </Tile>
  </div>
</template>
