<script setup lang="ts">
// A run of hooks between two calls as one row of the run box: bolt, count and the slowest (or the one running), total time,
// chevron. Open, it lists the hooks as they are one by one. A hook that said no keeps the group open and tints the row.
import Icon from "../../ui/Icon.vue";
import HookBolt from "./HookBolt.vue";
import HookRow from "./HookRow.vue";
import RowShell from "./RowShell.vue";
import HookRunRow from "./HookRunRow.vue";
import { groupLine, tookText, type HookGroup } from "./hooks";

defineProps<{ group: HookGroup; open: boolean; opened: ReadonlySet<string> }>();
const emit = defineEmits<{ toggle: [box: HTMLElement]; row: [id: string, box: HTMLElement] }>();
</script>

<template>
  <RowShell class="hg" :class="{ held: group.held, live: !!group.running }" grow>
    <button type="button" class="br" :aria-expanded="open" :aria-label="`${groupLine(group)}${group.held ? ', one said no' : ''}`" @click="emit('toggle', ($event.currentTarget as HTMLElement).parentElement!)">
      <span class="bi"><HookBolt /></span>
      <b>{{ group.count }} hooks</b>
      <span class="w">{{ group.running ? `running ${group.running}` : group.slowest ? `slowest ${group.slowest}` : "" }}<template v-if="group.held">, one said no</template></span>
      <span class="grow" />
      <span v-if="group.ms" class="t">{{ tookText(group.ms) }}</span>
      <Icon name="chevron-down" :size="12" class="cv" />
    </button>
    <div v-if="open" class="in">
      <template v-for="e in group.entries" :key="e.key">
        <HookRow v-if="e.kind === 'hook'" :hook="e.hook" :open="opened.has(e.hook.id)" @toggle="(box) => emit('row', e.hook.id, box)" />
        <HookRunRow v-else :hook="e.live.hook" :since="e.live.since" />
      </template>
    </div>
  </RowShell>
</template>

<style scoped>
.hg{min-width:0}
.br{display:flex;align-items:center;gap:8px;width:100%;height:34px;margin:0;padding:0 10px;border:0;border-radius:10px;background:none;color:inherit;font:var(--an-font-small);text-align:left;cursor:pointer}
.br:hover,.br[aria-expanded="true"]{background:var(--an-ink-6)}
.held .br{background:color-mix(in srgb,var(--an-bad) 9%,transparent)}
.bi{display:grid;place-items:center;width:15px;color:var(--an-hook)}
.held .bi{color:var(--an-bad)}
.live .bi{animation:beat 1.4s ease-in-out infinite}
.br b{flex:none;font:var(--an-font-button)}
.w{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted)}
.grow{flex:1}
.t{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.cv{flex:none;color:var(--an-muted);transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.br[aria-expanded="true"] .cv{transform:none}
.in{margin-left:12px;border-left:1px solid var(--an-ink-8)}
@keyframes beat{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.cv{transition:none}.live .bi{animation:none}}
</style>
