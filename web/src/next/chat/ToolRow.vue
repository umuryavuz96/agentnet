<script setup lang="ts">
// One call in the open card (ToolRow.swift): its mark or icon, a verb, what it worked on, one figure, a chevron. A
// failed row is red and opens by itself. A row opens into one details panel under it.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import AgentChip from "./AgentChip.vue";
import ConnectorLogo from "./Logos/ConnectorLogo.vue";
import RowShell from "./RowShell.vue";
import ToolDetails from "./ToolDetails.vue";
import { connectorOf, figure, filePath, hasDetails, rowName, toolIcon, type ToolIcon, type ToolItem } from "./toolText";

const props = defineProps<{ item: ToolItem; open: boolean; /** where a picture the call read is served */ image?: string | null; /** the pending row: its icon, and the seconds it has run */ icon?: ToolIcon | "brain"; time?: string }>();
const emit = defineEmits<{ toggle: [box: HTMLElement]; file: [path: string, at: MouseEvent]; picture: [e: MouseEvent] }>();
const n = computed(() => rowName(props.item));
const connector = computed(() => connectorOf(props.item));
const failed = computed(() => props.item.status === "error");
const running = computed(() => props.item.status === "running");
const detail = computed(() => hasDetails(props.item));
const label = computed(() => [n.value.verb, n.value.object, n.value.agent, failed.value ? "failed" : props.item.status ?? "ok"].filter(Boolean).join(" "));
const toggle = (e: Event) => { if (detail.value) emit("toggle", (e.currentTarget as HTMLElement).parentElement!); };
</script>

<template>
  <RowShell class="tr" :class="{ failed, open }" :row="item.id">
    <div class="line" :class="{ can: detail }" :role="detail ? 'button' : undefined" :tabindex="detail ? 0 : undefined" :aria-expanded="detail ? open : undefined" :aria-label="detail ? label : undefined" @click="toggle" @keydown.enter.self.prevent="toggle" @keydown.space.self.prevent="toggle">
      <ConnectorLogo v-if="connector" :server="connector" :size="16" />
      <Icon v-else :name="icon ?? toolIcon(item)" :size="15" class="ic" />
      <b :title="n.verb">{{ n.verb }}</b>
      <span class="obj"><span :title="n.object">{{ n.object }}</span><AgentChip v-if="n.agent" :name="n.agent" /></span>
      <i v-if="running" class="spin" role="img" aria-label="running" />
      <span class="fig">{{ time ?? figure(item) }}</span>
      <Icon v-if="detail" name="chevron-down" :size="14" class="cv" />
      <span v-else class="cv" />
    </div>
    <a v-if="image" class="pic" :href="image" :data-pic="item.img ?? filePath(item)" :data-src="image" target="_blank" rel="noopener" @click="emit('picture', $event)"><img :src="image" alt="Picture the agent read" loading="lazy" /></a>
    <div v-if="open && detail" class="det"><ToolDetails :item="item" @file="(p, e) => emit('file', p, e)" /></div>
  </RowShell>
</template>

<style scoped>
.tr{display:flex;flex-direction:column;min-width:0}
.line{display:flex;align-items:center;gap:10px;min-height:36px;padding:0 10px;border-radius:var(--an-r-in,var(--an-radius-tool));font:var(--an-font-tool)}
.line.can{cursor:pointer}
.line.can:hover,.open > .line{background:var(--an-ink-6)}
.failed > .line{background:color-mix(in srgb,var(--an-bad) 8%,transparent)}
.failed.open > .line{background:color-mix(in srgb,var(--an-bad) 11%,transparent)}
.ic{color:var(--an-muted)}
.failed .ic,.failed b,.failed .fig{color:var(--an-bad)}
b{flex:none;max-width:50%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.obj{display:flex;align-items:center;gap:6px;flex:1;min-width:0;color:var(--an-muted)}
/* one line: the whole text is in the title and in the details panel */
.obj > span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fig{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.cv{flex:none;width:14px;color:var(--an-muted);transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.tr.open .cv{transform:none}
.spin{flex:none;width:11px;height:11px;border-radius:50%;border:1.6px solid var(--an-ink-18);border-top-color:var(--an-sel);animation:turn .8s linear infinite}
@keyframes turn{to{transform:rotate(360deg)}}
.det{min-width:0;padding:var(--an-space-tool-gap) 8px var(--an-space-tool-pad) 34px;animation:rise var(--an-dur-fold) var(--an-ease-fold)}
@keyframes rise{from{opacity:0;transform:translateY(4px)}}
.pic{display:block;width:fit-content;margin:4px 0 4px 34px}
.pic img{display:block;max-width:260px;max-height:180px;border-radius:var(--an-radius-field)}
@media (prefers-reduced-motion:reduce){.spin{animation:none}.det{animation:none}}
</style>
