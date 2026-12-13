<script setup lang="ts">
// The Skills tab: first the skills the agent has (from every agent, its identity, only this agent, its work folder), then
// the library to add from; under them its plugins, read only: a plugin comes with its own skills and programs.
import { computed } from "vue";
import SetupList from "./SetupList.vue";
import { addTo, plusHas, removeFrom, rowsOf, setOn, skillsSub, type Draft, type Level, type LibItem, type SetupView } from "../pagekit/standing";

const p = defineProps<{ level: Level; view: SetupView; draft: Draft; lib: readonly LibItem[]; err?: string }>();
const skills = computed(() => plusHas(p.level, rowsOf(p.level, p.view.effective.skills, p.draft, "skills", p.lib), p.view.has.skills, p.view.has.lost, "skills"));
const plugins = computed(() => p.view.has.plugins.map((i) => ({ name: i.name, label: i.name, about: "", from: i.from, on: true, mine: false, added: false, fixed: true })));
</script>

<template>
  <div class="sk">
    <SetupList title="Skills" :level="level" :rows="skills" :lib="lib" noun="skill" :can-off="level === 'agent'" :err="err"
      :sub="level === 'agent' ? skillsSub(skills) : undefined" empty="No skill yet." browse
      @add="addTo(draft, 'skills', $event)" @remove="removeFrom(draft, 'skills', $event)" @on="(n, on) => setOn(draft, 'skills', n, on)" />
    <SetupList title="Plugins" :level="level" :rows="plugins" :lib="[]" noun="plugin" :can-off="false" readonly
      sub="A plugin brings its own skills and programs. Its settings file names it." empty="No plugin." />
  </div>
</template>

<style scoped>
.sk{display:flex;flex-direction:column;gap:12px}
</style>
