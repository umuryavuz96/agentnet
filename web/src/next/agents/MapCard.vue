<script setup lang="ts">
// One agent on the map (FiberMapView.swift:708-796): a 300 wide glass card, its id pill, then the director's plan and
// context, or the active step, the running background row and the plan segments.
import { computed } from "vue";
import { hookCard } from "../chat/hooks";
import { useNow } from "../chat/useNow";
import { useMapHooks } from "./hooksLive";
import { net, type AgentRow } from "../../net";
import { agentHue } from "../../components/chat/agentHue";
import Globe from "../pagekit/Globe.vue";
import { doingLine } from "../agentRow";
import HookAct from "./HookAct.vue";
import ModelChip from "./ModelChip.vue";
import BypassChip from "./BypassChip.vue";
import { activeStep, bgKind, contextLine, contextShare, elapsed, family, isGone, planOf, ROOT, runningBg, stateColor, stateWord } from "./agent";

const p = defineProps<{ agent: AgentRow; selected: boolean }>();
const director = computed(() => p.agent.name === ROOT);
const plan = computed(() => planOf(p.agent));
const step = computed(() => activeStep(p.agent));
const bg = computed(() => runningBg(p.agent));
const line = computed(() => step.value?.text ?? (doingLine(p.agent) || p.agent.job || ""));
const context = computed(() => contextLine(p.agent));
const share = computed(() => contextShare(p.agent) ?? 0);
const hue = computed(() => `hsl(${agentHue(p.agent.name)} var(--an-hue-s) var(--an-hue-l))`);
const hooks = useMapHooks();
const said = computed(() => (isGone(p.agent) ? undefined : hooks.value[p.agent.name]));
const clockNow = useNow(250, () => !!said.value?.live);
const hook = computed(() => hookCard(said.value, Math.max(clockNow.value, net.now)));
const TONE = { hook: "var(--an-hook)", slow: "var(--an-pend)", bad: "var(--an-bad)", dim: "var(--an-muted)" } as const;
const word = computed(() => hook.value?.word ?? stateWord(p.agent));
const wordColor = computed(() => (hook.value ? TONE[hook.value.tone] : stateColor(p.agent)));
const segments = computed(() => {
  const n = plan.value;
  if (!n) return [];
  return Array.from({ length: Math.min(n.total, 12) }, (_, i) => (i < n.done ? "done" : i === n.done && p.agent.state === "working" ? "cur" : ""));
});
</script>

<template>
  <button type="button" class="mc an-glass" :class="[agent.state, { selected, alert: hook?.alert }]" :style="{ '--h': hue }" :aria-pressed="selected" :aria-label="`${agent.name}, ${word}`">
    <span class="light" aria-hidden="true" />
    <span class="id">
      <Globe :name="agent.name" :size="22" />
      <b>{{ agent.name }}</b>
      <ModelChip v-if="director" text="Director" />
      <span class="state" :style="{ color: wordColor }">{{ word }}</span>
      <span class="ctx" aria-hidden="true"><i :style="{ transform: `scaleX(${share})` }" /></span>
    </span>
    <template v-if="director">
      <HookAct v-if="hook" :hook="hook" />
      <span v-else class="act muted">{{ plan ? `Plan ${plan.done} of ${plan.total}` : "No plan yet" }}</span>
      <span class="row"><ModelChip v-if="agent.model" :text="family(agent.model)" /><BypassChip :mode="agent.permissionMode" /><span v-if="context" class="meta">{{ context }}</span></span>
    </template>
    <template v-else>
      <span class="step"><span v-if="step" class="meta">{{ step.id }} </span>{{ line }}</span>
      <!-- one fixed line: a hook takes it, else the running background job; it keeps its height when empty -->
      <HookAct v-if="hook" :hook="hook" />
      <span v-else-if="bg" class="act bg"><i /><b>{{ bgKind(bg) }}</b><span class="label">{{ bg.label }}</span><span class="meta">{{ elapsed(bg.startedAt, net.now) }}</span></span>
      <span v-else class="act" aria-hidden="true" />
      <span class="row foot">
        <template v-if="plan">
          <span class="segs" role="img" :aria-label="`${plan.done} of ${plan.total} steps done`"><i v-for="(s, i) in segments" :key="i" :class="s" /></span>
          <span class="meta">{{ plan.done }}/{{ plan.total }}</span>
        </template>
        <span class="tags"><BypassChip :mode="agent.permissionMode" /><ModelChip v-if="agent.model" :text="family(agent.model)" /></span>
      </span>
    </template>
    <i v-if="hook?.bar !== undefined" class="foot-clip" aria-hidden="true"><i :class="hook.tone === 'dim' ? 'hook' : hook.tone"><b :style="{ transform: `scaleX(${hook.bar})` }" /></i></i>
  </button>
</template>

<style scoped>
.mc{display:flex;flex-direction:column;align-items:stretch;gap:9px;width:300px;padding:12px 14px 14px;border:0;border-radius:var(--an-radius-map-card);font:var(--an-font-small);text-align:left;cursor:pointer;opacity:.7;transition:opacity var(--an-dur-hover) var(--an-ease-hover)} /* FiberMapView.swift:780 */
.mc.working,.mc.selected{opacity:1}
/* the selected ring: 2, outset 3 (FiberMapView.swift:784-789) */
.mc::after{content:"";position:absolute;inset:-3px;border:2px solid var(--an-sel);border-radius:calc(var(--an-radius-map-card) + 3px);opacity:0;transform:scale(.985);pointer-events:none;transition:opacity var(--an-dur-spring) var(--an-ease-spring),transform var(--an-dur-spring) var(--an-ease-spring)}
.mc.selected::after{opacity:1;transform:none}
/* the card's light: a soft wash in the state's colour, breathing while the agent works */
.light{position:absolute;inset:0;border-radius:inherit;background:radial-gradient(120% 90% at 0 100%,color-mix(in srgb,var(--c,var(--h)) 22%,transparent),transparent 70%);opacity:0;pointer-events:none;transition:opacity var(--an-dur-bar) var(--an-ease-hover)}
.mc.working .light{opacity:1;animation:breathe 2.8s var(--an-ease-page) infinite alternate}
.mc.waiting .light{--c:var(--an-pend);opacity:1}
.mc.blocked .light{--c:var(--an-bad);opacity:1}
.mc.alert{opacity:1;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--an-bad) 60%,transparent)}
/* the action slot: 20 high whatever it holds, so nothing resizes when a hook starts or ends */
.act{display:flex;flex:none;align-items:center;gap:6px;min-width:0;height:20px;overflow:hidden;white-space:nowrap}
.foot-clip{position:absolute;inset:0;overflow:hidden;border-radius:inherit;pointer-events:none}
.foot-clip > i{position:absolute;left:0;right:0;bottom:0;height:4px;color:var(--an-hook);background:var(--an-ink-8)}
.foot-clip > i.slow{color:var(--an-pend)}.foot-clip > i.bad{color:var(--an-bad)}
.foot-clip b{display:block;height:100%;background:currentColor;transform-origin:left;transition:transform .25s linear}
@keyframes breathe{from{opacity:.45}to{opacity:1}}
.mc > span:not(.light){position:relative}
.id{display:flex;align-items:center;gap:8px;align-self:flex-start;max-width:100%;height:30px;padding:0 11px 0 4px;border-radius:999px;background:var(--an-ink-7);white-space:nowrap}
.id b{font-weight:600;font-size:13.5px;min-width:0;overflow:hidden;text-overflow:ellipsis} /* FiberMapView.swift:728 */
.state{font:var(--an-font-button-sm);flex:none}
.ctx{width:28px;height:3px;flex:none;border-radius:999px;background:var(--an-ink-12);overflow:hidden}
.ctx i{display:block;width:100%;height:100%;background:var(--h);transform-origin:left;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
.muted{color:var(--an-muted)}
.step .meta{margin-right:7px}
.meta{font:var(--an-font-meta);color:var(--an-muted);white-space:nowrap}
.row{display:flex;align-items:center;gap:8px;min-width:0;min-height:20px}
.step{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.bg{display:flex;align-items:center;gap:8px;min-width:0;font:var(--an-font-tool)}
.bg i{width:6px;height:6px;border-radius:50%;background:var(--an-on);flex:none}
.bg b{font-weight:600}
.label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted)}
.segs{display:flex;gap:3px;min-width:0}
.segs i{position:relative;width:14px;height:3px;border-radius:2px;background:var(--an-ink-12)}
.segs i.done{background:var(--h)}
.segs i.cur{background:var(--an-on);animation:breathe 1.4s var(--an-ease-page) infinite alternate}
.tags{display:flex;gap:6px;margin-left:auto}
@media (prefers-reduced-motion:reduce){.mc,.mc::after,.light,.ctx i,.foot-clip b{transition:none}.mc.working .light,.segs i.cur{animation:none}}
</style>
