<script setup lang="ts">
// One agent on the Cards view (AgentTiles.swift:96-150): mark, name, state with context, model chip, the active step,
// the running background row, plan segments and Open / Close; the context bar at the foot. `director` draws the wide
// director tile (:171-208).
import { computed } from "vue";
import { net, type AgentRow } from "../../net";
import { agentHue } from "../../components/chat/agentHue";
import Icon from "../../ui/Icon.vue";
import Globe from "../pagekit/Globe.vue";
import AnButton from "../ui/AnButton.vue";
import { doingLine } from "../agentRow";
import ModelChip from "./ModelChip.vue";
import BypassChip from "./BypassChip.vue";
import { activeStep, contextLine, contextShare, elapsed, family, isGone, planOf, runningBg, stateColor, stateWord } from "./agent";
import { directorSummary } from "./cards";

const p = defineProps<{ agent: AgentRow; selected: boolean; director?: boolean; compact?: boolean }>();
defineEmits<{ select: []; open: []; close: []; menu: [MouseEvent] }>();
const plan = computed(() => planOf(p.agent));
const step = computed(() => activeStep(p.agent));
const bg = computed(() => runningBg(p.agent));
const line = computed(() => step.value?.text ?? (doingLine(p.agent) || p.agent.job || ""));
const context = computed(() => contextLine(p.agent));
const share = computed(() => contextShare(p.agent));
const hue = computed(() => `hsl(${agentHue(p.agent.name)} var(--an-hue-s) var(--an-hue-l))`);
const segments = computed(() => Math.min(plan.value?.total ?? 0, 12));
</script>

<template>
  <article class="tile an-glass" :class="{ selected, director, compact, gone: isGone(agent) }" :style="{ '--h': hue }" tabindex="0" :data-agent="agent.name" :aria-label="`${agent.name}, ${stateWord(agent)}`" :aria-current="selected || undefined"
    @click="$emit('select')" @dblclick="$emit('open')" @contextmenu.prevent="$emit('menu', $event)" @keydown.enter.self="$emit('open')" @keydown.space.self.prevent="$emit('select')">
    <template v-if="director">
      <Globe :name="agent.name" :size="34" />
      <div class="who">
        <div class="line"><b class="name">{{ agent.name }}</b><ModelChip text="Director" /><BypassChip :mode="agent.permissionMode" /><span class="state" :style="{ color: agent.state === 'working' ? 'var(--an-on)' : 'var(--an-muted)' }">{{ stateWord(agent) }}</span></div>
        <p class="summary">{{ directorSummary(agent, net.now) }}<template v-if="context"> Context <span class="meta">{{ context }}</span>, the bar below.</template></p>
      </div>
      <ModelChip v-if="agent.model" :text="family(agent.model)" />
      <AnButton small kind="primary" @click.stop="$emit('open')" @dblclick.stop>Open</AnButton>
    </template>
    <template v-else>
      <div class="head">
        <Globe :name="agent.name" :size="34" />
        <div class="who">
          <b class="name">{{ agent.name }}</b>
          <div class="line"><span class="state" :style="{ color: stateColor(agent) }">{{ stateWord(agent) }}</span><BypassChip :mode="agent.permissionMode" /><span v-if="context" class="meta">{{ context }}</span></div>
        </div>
        <ModelChip v-if="agent.model" :text="family(agent.model)" />
      </div>
      <p class="step"><span v-if="step" class="meta">{{ step.id }} </span>{{ line }}</p>
      <div v-if="!compact && bg" class="bg"><span class="icon"><Icon name="terminal" :size="12" /></span><span class="label">{{ bg.label }}</span><span class="meta">{{ elapsed(bg.startedAt, net.now) }}</span></div>
      <div class="foot">
        <template v-if="plan">
          <span class="segs" role="img" :aria-label="`${plan.done} of ${plan.total} steps done`" :style="{ maxWidth: segments * 17 + 'px' }"><i v-for="i in segments" :key="i" :class="{ done: i <= plan.done }" /></span>
          <span class="meta">{{ plan.done }}/{{ plan.total }}</span>
        </template>
        <span class="acts" @dblclick.stop>
          <AnButton small @click.stop="$emit('open')">Open</AnButton>
          <AnButton small :disabled="isGone(agent)" title="Close its terminal window; the agent keeps running" @click.stop="$emit('close')">Close</AnButton>
        </span>
      </div>
    </template>
    <span v-if="share != null" class="ctx" aria-hidden="true"><i :style="{ transform: `scaleX(${share})` }" /></span>
  </article>
</template>

<style scoped>
.tile{display:flex;flex-direction:column;gap:10px;min-width:0;padding:14px 16px 17px;border-radius:var(--an-radius-card);overflow:hidden;cursor:pointer;outline-offset:-2px;--an-glass-sheen:radial-gradient(90% 120% at 0 100%,color-mix(in srgb,var(--h) 26%,transparent),transparent 70%)} /* AgentTiles.swift:20-30: hue wash .26 dark, .16 light */
:root[data-theme="light"] .tile{--an-glass-sheen:radial-gradient(90% 120% at 0 100%,color-mix(in srgb,var(--h) 16%,transparent),transparent 70%)}
.tile::after{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:inset 0 0 0 1.5px var(--an-sel);opacity:0;pointer-events:none;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.tile.selected::after{opacity:1}
.tile.gone{opacity:.55}
.tile.director{flex-direction:row;align-items:center;gap:12px;flex:none}
.head{display:flex;align-items:center;gap:10px;min-width:0}
.who{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.line{display:flex;align-items:center;gap:4px;min-width:0;white-space:nowrap;overflow:hidden}
.director .line{gap:8px}
.name{font:var(--an-font-card-title-lg);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.director .name{font:var(--an-font-reading-title)}
.state{font:var(--an-font-button-sm)}
.director .state{font:var(--an-font-mode)}
.meta{font:var(--an-font-meta);color:var(--an-muted);white-space:nowrap}
.summary{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-small);color:var(--an-muted)}
.step .meta{margin-right:7px}
.step{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;margin:0;overflow:hidden;overflow-wrap:anywhere;flex:none;font:var(--an-font-cell)}
.compact .step{-webkit-line-clamp:3}
.bg{display:flex;align-items:center;gap:8px;min-width:0;padding:7px 9px;border-radius:var(--an-radius-field);background:var(--an-ink-5);font:var(--an-font-tool);flex:none}
.icon{display:grid;place-items:center;width:22px;height:22px;border-radius:7px;background:color-mix(in srgb,hsl(188 var(--an-hue-s) var(--an-hue-l)) 14%,transparent);color:hsl(188 var(--an-hue-s) var(--an-hue-l));flex:none}
.label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.foot{display:flex;align-items:center;gap:8px;min-width:0;margin-top:auto}
.segs{display:flex;gap:3px;flex:1;min-width:0}
.segs i{flex:1;min-width:4px;max-width:14px;height:4px;border-radius:2px;background:var(--an-ink-12)}
.segs i.done{background:var(--h)}
.acts{display:flex;gap:8px;margin-left:auto;flex:none}
.ctx{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--an-ink-8)}
.ctx i{display:block;height:100%;background:var(--h);transform-origin:left;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
@media (prefers-reduced-motion:reduce){.tile::after,.ctx i{transition:none}}
</style>
