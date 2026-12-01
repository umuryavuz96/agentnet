<script setup lang="ts">
// The steps of one job as a rail (AgentInspector.swift StepRow): a node per step, its text, note and proof lines.
import type { Job } from "../../net";
import Icon from "../../ui/Icon.vue";
defineProps<{ job: Job }>();
const WORD = { done: "Done", active: "In work", pending: "Not started", dropped: "Dropped" } as const;
</script>

<template>
  <ol class="rail">
    <li v-for="s in job.steps" :key="s.n" :class="s.status">
      <span class="node" role="img" :aria-label="WORD[s.status]"><Icon v-if="s.status === 'done'" name="check" :size="10" /><Icon v-else-if="s.status === 'dropped'" name="x" :size="10" /></span>
      <div class="txt">
        <span class="what">{{ s.text }}</span>
        <span v-if="s.note ?? s.reason" class="note">{{ s.note ?? s.reason }}</span>
        <span v-for="(e, i) in s.evidence" :key="i" class="proof" :class="{ no: e.ok === false }" :title="`${e.kind}: ${e.value}`">
          <Icon :name="e.ok === true ? 'circle-check' : e.ok === false ? 'x' : 'circle'" :size="11" /><span>{{ e.kind }}: {{ e.value }}</span>
        </span>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.rail{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
li{position:relative;display:flex;gap:10px;min-width:0}
li:not(:last-child)::before{content:"";position:absolute;left:7.25px;top:18px;bottom:2px;width:1.5px;background:var(--an-ink-12)}
.node{display:grid;place-items:center;flex:none;width:16px;height:16px;margin-top:1px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--an-ink-20);color:var(--an-bg)}
.done .node{background:var(--an-on);box-shadow:none}
.active .node{box-shadow:inset 0 0 0 4.5px var(--an-sel)}
.dropped .node{background:var(--an-ink-18);box-shadow:none;color:var(--an-ink)}
.txt{display:flex;flex-direction:column;gap:3px;min-width:0;padding-bottom:12px;overflow-wrap:anywhere}
.what{font:var(--an-font-small)}
.pending .what{color:var(--an-muted)}
.dropped .what{color:var(--an-muted);text-decoration:line-through}
.note{font:var(--an-font-note);color:var(--an-muted)}
.proof{display:flex;gap:5px;font:var(--an-font-meta);color:var(--an-muted)}
.proof :deep(svg){flex:none;margin-top:1px}
.proof span{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;min-width:0;overflow:hidden}
.proof.no{color:var(--an-pend)}
</style>
