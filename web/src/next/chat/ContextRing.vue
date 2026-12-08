<script setup lang="ts">
// The context ring in the composer bar and its popover: used of window, free, and the parts map. Parts come from the
// engine's own breakdown (plugin/hooks/ctxparts.ts) and add up to the measured figure. Before / After of a compaction
// is not drawn: agentnet does not read that data yet.
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import Popover from "../ui/Popover.vue";
import Icon from "../../ui/Icon.vue";
import { ctxView } from "../../ctx";
import { band, blockPad, blockText, countText, fmtTokens, lerpNums, pctText, popoverModel } from "./ctxMap";
import type { ChatData } from "./useChat";

const props = defineProps<{ chat: ChatData }>();
const MAP_W = 528, MAP_H = 212, TIP_W = 248, TIP_H = 132;
const view = computed(() => ctxView(props.chat.agent.value as never));
const open = ref(false), btn = ref<HTMLElement | null>(null), hov = ref<string | null>(null), hovKind = ref<string | null>(null);
const shown = computed(() => { const v = view.value; return v ? Math.max(0, Math.min(100, v.pct)) : null; });
const bandOf = computed(() => band(view.value?.pct ?? 0));
const model = computed(() => { const v = view.value; return v && v.parts.length ? popoverModel(v.parts, v.tokens, v.window, MAP_W, MAP_H) : null; });
const R = 5.5, C = 2 * Math.PI * R;
const dash = computed(() => `${((shown.value ?? 0) / 100) * C} ${C}`);
const hot = computed(() => (model.value?.blocks ?? []).find((b) => b.key === hov.value) ?? null);
const tip = computed(() => {
  const b = hot.value, v = view.value;
  if (!b || !v) return null;
  // beside the block (right, else left, else over it), kept inside the map
  const left = b.x + b.w + 8 <= MAP_W - TIP_W ? b.x + b.w + 8 : b.x - 8 - TIP_W >= 0 ? b.x - 8 - TIP_W : Math.max(0, Math.min(b.x, MAP_W - TIP_W));
  return { b, left, top: Math.max(0, Math.min(b.y, MAP_H - TIP_H)), ofUsed: b.kind === "free" ? null : (b.tokens / Math.max(1, v.tokens)) * 100, ofWindow: (b.tokens / Math.max(1, v.window)) * 100 };
});
const label = computed(() => (view.value ? `Context ${Math.round(view.value.pct)}% of ${fmtTokens(view.value.window)}` : "Context not measured yet"));
// Motion (AGENT-1000). Figures count from what they show to the new value; they start at 0 on each open.
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const targets = computed(() => {
  const v = view.value; if (!open.value || !v) return {} as Record<string, number>;
  const out: Record<string, number> = { used: v.tokens, free: Math.max(0, v.window - v.tokens), pct: v.pct };
  for (const b of model.value?.blocks ?? []) out["b:" + b.key] = b.tokens;
  for (const k of model.value?.legend ?? []) out["k:" + k.kind] = k.tokens;
  return out;
});
const nums = ref<Record<string, number>>({});
let raf = 0;
watch(() => JSON.stringify(targets.value), () => {
  cancelAnimationFrame(raf);
  const from = nums.value, to = targets.value;
  if (!open.value || still()) { nums.value = to; return; }
  nums.value = lerpNums(from, to, 0);
  let t0 = 0;
  const step = (now: number) => {
    t0 ||= now; const t = Math.min(1, (now - t0) / 480);
    nums.value = lerpNums(from, to, 1 - (1 - t) ** 3);
    if (t < 1) raf = requestAnimationFrame(step); else nums.value = to;
  };
  raf = requestAnimationFrame(step);
});
onBeforeUnmount(() => cancelAnimationFrame(raf));
const num = (key: string, target: number) => countText(nums.value[key] ?? target, target);
// A new layout moves each block from where it shows now: the block translates, its ground scales, its words keep their shape.
const map = ref<HTMLElement | null>(null);
const grounds = () => new Map([...(map.value?.querySelectorAll<HTMLElement>("[data-k]") ?? [])].map((el) => [el.dataset.k!, { el, r: el.querySelector(".bg")!.getBoundingClientRect() }]));
watch(() => (model.value?.blocks ?? []).map((b) => [b.key, b.x, b.y, b.w, b.h].join()).join(";"), async () => {
  if (!open.value || still()) return;
  const was = grounds(); // before the patch
  await nextTick();
  for (const { el } of was.values()) for (const n of [el, el.querySelector(".bg")!]) n.getAnimations().forEach((a) => { if (!(a as CSSAnimation).animationName) a.cancel(); });
  for (const [key, { el, r }] of grounds()) {
    const o = was.get(key)?.r; if (!o || !r.width || !r.height) continue;
    const how = { duration: 360, easing: "cubic-bezier(.2,.8,.2,1)" };
    el.animate([{ transform: `translate(${o.left - r.left}px,${o.top - r.top}px)` }, { transform: "none" }], how);
    el.querySelector(".bg")!.animate([{ transform: `scale(${o.width / r.width},${o.height / r.height})` }, { transform: "none" }], how);
  }
});
const dim = (key: string, kind: string) => (hov.value ? hov.value !== key : hovKind.value ? hovKind.value !== kind : false);
</script>

<template>
  <button ref="btn" type="button" class="ind" :class="[bandOf, { on: open, unk: !view }]" :disabled="!view" :aria-label="label" :title="label" aria-haspopup="dialog" :aria-expanded="open" @click="open = !open">
    <svg viewBox="0 0 16 16" aria-hidden="true"><circle class="tk" cx="8" cy="8" :r="R" /><circle v-if="view" class="ar" cx="8" cy="8" :r="R" :stroke-dasharray="dash" /></svg>
    <span>{{ view ? Math.round(view.pct) + "%" : "–" }}</span>
  </button>
  <Popover look="ctx" :open="open && !!view" :anchor="btn" :width="MAP_W + 32 + 12" label="Context" @close="open = false">
    <div v-if="view" class="pop">
      <div class="h1"><h3>Context</h3><span class="chip">{{ chat.name }}</span><span class="grow" /><button type="button" class="x" aria-label="Close" @click="open = false"><Icon name="x" :size="13" /></button></div>
      <div class="fig">
        <span class="big">{{ num("used", view.tokens) }}</span><span class="of">of {{ fmtTokens(view.window) }} window</span><span class="grow" />
        <span class="pc"><b :class="bandOf">{{ Math.round(nums.pct ?? view.pct) }}%</b><span>{{ num("free", Math.max(0, view.window - view.tokens)) }} free{{ view.compact ? ` · compacts at ${fmtTokens(view.window)}` : "" }}</span></span>
      </div>
      <template v-if="model">
        <div ref="map" class="tm" :class="{ dimmed: hov || hovKind }" :style="{ width: MAP_W + 'px', height: MAP_H + 'px' }" @mouseleave="hov = null">
          <div v-for="(b, i) in model.blocks" :key="b.key" :data-k="b.key" class="b" :class="{ free: b.kind === 'free', hov: hov === b.key, dim: dim(b.key, b.kind) }" role="img" tabindex="0"
            :aria-label="`${b.name}, ${fmtTokens(b.tokens)} tokens`" :style="{ left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px', '--i': i, '--c': b.kind === 'free' ? 'var(--an-muted)' : `var(--an-k-${b.kind})` }"
            @mouseenter="hov = b.key" @focus="hov = b.key" @blur="hov = null">
            <i class="bg" />
            <span v-if="blockText(b, b.name, b.id).label" class="tx" :style="{ padding: `${blockPad(b, b.name, b.id).y}px ${blockPad(b, b.name, b.id).x}px` }"><b>{{ blockText(b, b.name, b.id).label }}</b><span v-if="blockText(b, b.name, b.id).tokens" class="mono">{{ num("b:" + b.key, b.tokens) }}</span></span>
          </div>
          <div v-if="tip" class="tip" role="status" :style="{ left: tip.left + 'px', top: tip.top + 'px' }">
            <span class="th"><i :style="{ '--c': tip.b.kind === 'free' ? 'var(--an-muted)' : `var(--an-k-${tip.b.kind})` }" />{{ tip.b.name }}</span>
            <b class="mono">{{ fmtTokens(tip.b.tokens) }}</b>
            <span class="ts">{{ tip.ofUsed == null ? "" : `${pctText(tip.ofUsed)} of used · ` }}{{ pctText(tip.ofWindow) }} of window</span>
            <span class="tb">{{ tip.b.kind === "free" ? "Left before the window is full" : "About: an estimate from Claude Code, scaled to the measured total" }}</span>
          </div>
        </div>
        <div class="lg">
          <span v-for="k in model.legend" :key="k.kind" class="li" :style="{ '--c': `var(--an-k-${k.kind})` }" @mouseenter="hovKind = k.kind" @mouseleave="hovKind = null"><i />{{ k.label }}<span class="v mono">{{ num("k:" + k.kind, k.tokens) }}</span></span>
        </div>
        <div class="ft"><span>Parts add up to the {{ fmtTokens(view.tokens) }} used. Sizes are estimates from Claude Code.</span></div>
      </template>
      <p v-else class="none">No breakdown yet. It comes with the next reply of {{ chat.name }}.</p>
    </div>
  </Popover>
</template>

<style>
/* a solid card, not glass: the map reads over a flat ground; the hover card may reach past the edge */
.an-pop.an-glass.ctx{background:var(--an-card);overflow:visible}
</style>
<style scoped>
.ind{display:inline-flex;align-items:center;justify-content:center;gap:6px;flex:none;min-width:64px;height:26px;padding:0 8px 0 6px;margin-right:4px;border:0;border-radius:999px;background:none;color:var(--an-muted);font:var(--an-font-ctx-ring);font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer;transition:background var(--an-dur-hover) var(--an-ease-hover),color var(--an-dur-hover) var(--an-ease-hover)}
.ind svg{width:14px;height:14px;flex:none;transform:rotate(-90deg)}
.ind .tk{fill:none;stroke:var(--an-ink-18);stroke-width:2.6}
.ind .ar{fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round}
.ind.mid{color:color-mix(in srgb,var(--an-ink) 78%,var(--an-muted))}
.ind.near{color:var(--an-pend)}
.ind.full{color:var(--an-bad);background:color-mix(in srgb,var(--an-bad) 12%,transparent)}
.ind:hover:not(:disabled),.ind.on{background:var(--an-ink-9);color:var(--an-ink)}
.ind.full:hover:not(:disabled),.ind.full.on{background:color-mix(in srgb,var(--an-bad) 20%,transparent);color:var(--an-bad)}
.ind.unk{cursor:default}.ind.unk .tk{stroke-dasharray:2.2 2.4}
.ind:disabled{opacity:1}
.pop{display:flex;flex-direction:column;gap:12px;padding:8px 10px 6px;color:var(--an-ink)}
.h1{display:flex;align-items:center;gap:8px;height:28px}
.h1 h3{margin:0;font:var(--an-font-ctx-head)}
.chip{display:inline-flex;align-items:center;height:22px;padding:0 9px;border-radius:999px;background:var(--an-ink-9);color:var(--an-muted);font:var(--an-font-chip)}
.grow{flex:1}
.x{display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:none;color:var(--an-muted);cursor:pointer}
.x:hover{background:var(--an-ink-9);color:var(--an-ink)}
.fig{display:flex;align-items:flex-end;gap:8px;height:34px}
.big{font:var(--an-font-ctx-big);font-variant-numeric:tabular-nums;letter-spacing:-.5px}
.of{padding-bottom:3px;font-weight:600;font-size:var(--an-text-small);color:var(--an-muted)}
.pc{display:flex;flex-direction:column;align-items:flex-end;gap:2px;text-align:right}
.pc b{font:var(--an-font-ctx-pct)}
.pc b.near{color:var(--an-pend)}.pc b.full{color:var(--an-bad)}
.pc span{font-size:var(--an-text-aux);color:var(--an-muted)}
.tm{position:relative;flex:none}
.b{position:absolute;outline:none;transform-origin:0 0;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.bg{position:absolute;inset:0;border-radius:6px;transform-origin:0 0;background:color-mix(in srgb,var(--c) 20%,var(--an-card));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 42%,transparent);animation:grow 420ms cubic-bezier(.2,.8,.2,1) calc(var(--i) * 25ms) backwards}
.tx{position:absolute;inset:0;display:flex;flex-direction:column;gap:1px;overflow:hidden;white-space:nowrap;animation:show 300ms ease-out calc(var(--i) * 25ms + 120ms) backwards}
@keyframes grow{from{transform:scale(.3);opacity:0}}
@keyframes show{from{opacity:0}}
.tx b{font-weight:600;font-size:var(--an-text-aux);line-height:15px;color:color-mix(in srgb,var(--c) 70%,var(--an-ink));overflow:hidden;text-overflow:ellipsis}
.tx span{font-size:var(--an-text-fine);line-height:14px;color:var(--an-muted)}
.b.free .bg{background:repeating-linear-gradient(135deg,var(--an-ink-5) 0 1px,transparent 1px 7px);box-shadow:inset 0 0 0 1px var(--an-ink-14)}
.b.free b{color:var(--an-muted);font-weight:500}
.b.hov,.b:focus-visible{z-index:2}
.b.hov .bg,.b:focus-visible .bg{box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--c) 90%,var(--an-ink))}
.b.dim{opacity:.55}
.mono{font-family:ui-monospace,"SF Mono",Menlo,monospace;font-variant-numeric:tabular-nums}
.lg{display:grid;min-height:48px;align-content:start;grid-template-columns:repeat(4,minmax(0,1fr));column-gap:12px;row-gap:4px}
.li{display:flex;align-items:center;gap:7px;height:22px;font-size:var(--an-text-note);white-space:nowrap}
.li i{flex:none;width:10px;height:10px;border-radius:3px;background:color-mix(in srgb,var(--c) 55%,var(--an-card));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c) 70%,transparent)}
.li .v{margin-left:auto;font-size:var(--an-text-fine);color:var(--an-muted)}
.ft{display:flex;align-items:center;height:30px;padding-top:10px;border-top:1px solid var(--an-ink-9);font-size:var(--an-text-note);color:var(--an-muted);white-space:nowrap}
.tip{position:absolute;z-index:5;width:248px;display:flex;flex-direction:column;gap:3px;padding:10px 13px 11px;border-radius:14px;background:var(--an-card);box-shadow:0 0 0 1px var(--an-ink-14),0 14px 30px -10px color-mix(in srgb,var(--an-shade) 55%,transparent);font-size:var(--an-text-note);line-height:1.4;pointer-events:none}
.th{display:flex;align-items:center;gap:7px;font-weight:600}
.th i{width:10px;height:10px;border-radius:3px;background:var(--c)}
.tip b.mono{font-size:var(--an-text-tip-fig);font-weight:650}
.tip .tb{color:var(--an-muted)}
.none{margin:0;padding:4px 0 10px;font-size:var(--an-text-small);color:var(--an-muted)}
@media (prefers-reduced-motion:reduce){.ind,.b{transition:none}.bg,.tx{animation:none}}
</style>
