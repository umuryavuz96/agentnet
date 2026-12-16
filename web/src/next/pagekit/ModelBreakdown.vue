<script setup lang="ts">
// Cost breakdown by model (design board UsageBreakdown, notes board UsageBreakdownNotes, 6 Dec): the period total with
// its change, a Cost / Tokens / Requests switch, one bar per model in three parts, its share under it, a hover per part.
// The card keeps its size in every measure and window: only bar heights and labels move (transform and opacity, 180 ms).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import Seg from "../ui/Seg.vue";
import { axisText, breakdown, change, changeText, foldTip, MEASURES, partTip, valueText, type Measure } from "./breakdown";
import type { ModelWindow } from "../../net";
import type { Win } from "./usage";
import { loadRuntimes, priceDates } from "../agents/runtimes";

const p = defineProps<{ data: ModelWindow | null; win: Win; loading: boolean }>();
const measure = ref<Measure>("cost");
// "List prices, not the bill" says when each provider's prices were read (the server takes the date from each provider's price file)
const dates = ref("");
onMounted(() => { loadRuntimes().then((l) => { dates.value = priceDates(l); }).catch(() => { /* no dates: the line stays as it was */ }); });
const PH = 186; // plot height, px
const GAP = 2;

const b = computed(() => breakdown(p.data, measure.value));
const period = computed(() => (p.win === "weekly" ? "the week" : "the 5 hours"));
const heading = computed(() => `${MEASURES.find(([m]) => m === measure.value)![1]}, ${p.win === "weekly" ? "this week" : "last 5 hours"}${measure.value === "cost" ? " (estimate)" : ""}`);
const ch = computed(() => change(p.data, b.value.total, measure.value));
const noPrev = computed(() => (p.win === "weekly" ? "No last week yet" : "No 5 hours before yet"));
const since = computed(() => (p.win === "weekly" ? "since last week" : "since the 5 hours before"));
const top = computed(() => b.value.axis[2]!);
const px = (v: number) => (v / top.value) * PH;

/** Each part as drawn: its bottom and height in px, the gap taken off the top of all but the topmost part. */
const geo = computed(() => b.value.cols.map((c) => {
  let y = 0;
  const last = c.parts.reduce((n, x, i) => (x.value > 0 ? i : n), -1);
  const parts = c.parts.map((x, i) => {
    const h = px(x.value), draw = x.value > 0 ? Math.max(1, h - (i < last ? GAP : 0)) : 0, s = { b: y, h: draw, hit: draw < 12 ? (12 - draw) / 2 : 0, top: i === last };
    y += h;
    return s;
  });
  return { parts, height: y };
}));
const FOOT: Record<Measure, string> = {
  cost: "List prices, not the bill. Cache is read plus written. Bars keep the model order.",
  tokens: "Cache written only; cache reads are in the hover. Bars keep the model order.",
  requests: "A request is one agent turn. Bars keep the model order.",
};

const hv = ref<{ c: number; i: number } | null>(null);
const tip = computed(() => {
  const h = hv.value, c = h ? b.value.cols[h.c] : null;
  if (!h || !c || !c.parts[h.i]) return null;
  const t = c.fold ? foldTip(c, b.value, measure.value, period.value) : partTip(c, h.i, b.value, measure.value, period.value);
  const g = geo.value[h.c]!.parts[h.i]!, mid = PH - (g.b + g.h / 2);
  return { ...t, c: h.c, tone: c.parts[h.i]!.tone, hue: c.hue, old: c.old, side: h.c >= b.value.cols.length - 2 && b.value.cols.length > 2 ? "l" : "r", top: Math.max(-64, Math.min(PH - 96, mid - 48)) };
});
watch([measure, () => p.win], () => (hv.value = null));

// FLIP: before the bars change, note where each part and label is; after, play them from there to their new place.
const root = ref<HTMLElement | null>(null);
const quiet = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
let before = new Map<string, DOMRect>();
const snap = () => { const m = new Map<string, DOMRect>(); root.value?.querySelectorAll<HTMLElement>("[data-k]").forEach((el) => m.set(el.dataset.k!, el.getBoundingClientRect())); return m; };
watch(geo, () => { before = snap(); }, { flush: "pre" });
watch(geo, async () => {
  if (quiet) return;
  await nextTick();
  root.value?.querySelectorAll<HTMLElement>("[data-k]").forEach((el) => {
    const o = before.get(el.dataset.k!), n = el.getBoundingClientRect();
    if (el.dataset.k!.startsWith("t:")) { if (o) el.animate([{ transform: `translateY(${o.bottom - n.bottom}px)`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 180, easing: "cubic-bezier(.2,.8,.2,1)" }); return; }
    if (!n.height) return;
    const from = o && o.height ? `translateY(${o.bottom - n.bottom}px) scaleY(${o.height / n.height})` : `translateY(${o ? o.bottom - n.bottom : 0}px) scaleY(0)`;
    el.animate([{ transform: from }, { transform: "none" }], { duration: 180, easing: "cubic-bezier(.2,.8,.2,1)" });
  });
}, { flush: "post" });
onBeforeUnmount(() => before.clear());
const label = (i: number) => { const c = b.value.cols[i]!; return `${c.title}: ${valueText(c.value, measure.value)}, ${c.share}% of ${period.value}. ` + c.parts.map((x) => `${x.name} ${valueText(x.value, measure.value)}`).join(", "); };
</script>

<template>
  <section class="sx-sec" :aria-label="`By model, ${win === 'weekly' ? 'this week' : 'last 5 hours'}`">
    <h2 class="sx-h" style="--th:262"><Icon name="chart-pie" :size="14" />By model, {{ win === "weekly" ? "this week" : "last 5 hours" }}</h2>
    <div ref="root" class="sx-card bd">
      <div class="bd-top">
        <div class="bd-sum">
          <span class="bd-k">{{ heading }}</span>
          <span v-if="loading" class="bd-n"><i class="skl big" /><i class="skl" /></span>
          <span v-else class="bd-n" :class="{ dim: !b.cols.length }">
            <b class="num">{{ valueText(b.total, measure) }}</b>
            <span v-if="ch" class="bd-chip" :title="`${valueText(b.total, measure)} ${since}`"><Icon v-if="ch.pct" :name="ch.pct > 0 ? 'arrow-up-right' : 'arrow-down-right'" :size="12" />{{ changeText(ch) }} {{ since }}</span>
            <span v-else class="bd-chip">{{ noPrev }}</span>
          </span>
        </div>
        <div class="bd-ctl">
          <Seg v-model="measure" :items="MEASURES" label="Measure" />
          <span class="bd-lg" aria-hidden="true">
            <span v-for="(n, i) in b.parts" :key="n"><i class="bd-sw" :class="b.parts.length === 1 ? 'one' : 'lg' + i" />{{ n }}</span>
          </span>
        </div>
      </div>

      <div class="bd-ch" :style="{ '--ph': PH + 'px', '--n': Math.max(b.cols.length, loading ? 4 : 1) }">
        <div class="bd-y" aria-hidden="true">
          <template v-if="b.cols.length && !loading"><span v-for="v in b.axis" :key="v" :style="{ bottom: px(v) + 'px' }">{{ axisText(v, measure) }}</span></template>
          <span v-else-if="!loading" style="bottom:0">{{ axisText(0, measure) }}</span>
        </div>
        <div class="bd-plot">
          <div class="bd-grid" aria-hidden="true">
            <template v-if="b.cols.length && !loading"><i v-for="v in b.axis" :key="v" :style="{ bottom: px(v) + 'px' }" /></template>
            <i v-else style="bottom:0" />
          </div>
          <div v-if="loading" class="bd-cols"><div v-for="k in 4" :key="k" class="bd-col"><div class="bd-bar sk" :style="{ height: [64, 44, 30, 18][k - 1] + '%' }" /></div></div>
          <div v-else-if="!b.cols.length" class="bd-msg"><b>No usage {{ win === "weekly" ? "this week" : "in the last 5 hours" }}</b><span>Bars show after the first agent turn.</span></div>
          <div v-else class="bd-cols">
            <div v-for="(c, ci) in b.cols" :key="c.key" class="bd-col" :class="[c.hue, { old: c.old }]" role="img" :aria-label="label(ci)">
              <div class="bd-tot mono" :data-k="'t:' + c.key" :style="{ bottom: geo[ci]!.height + 6 + 'px' }">{{ valueText(c.value, measure) }}</div>
              <div class="bd-bar">
                <div v-for="(x, i) in c.parts" :key="x.tone" class="bd-seg" :class="['s' + x.tone, { top: geo[ci]!.parts[i]!.top, hv: hv?.c === ci && hv?.i === i }]" :data-k="c.key + ':' + x.tone"
                  :style="{ bottom: geo[ci]!.parts[i]!.b + 'px', height: geo[ci]!.parts[i]!.h + 'px', '--hit': geo[ci]!.parts[i]!.hit + 'px' }"
                  @mouseenter="hv = { c: ci, i }" @mouseleave="hv = null" />
              </div>
              <div v-if="tip && tip.c === ci" class="bd-tip" :class="tip.side" :style="{ top: tip.top + 'px' }" role="tooltip">
                <span class="bd-th"><i :class="['s' + tip.tone, tip.hue, { old: tip.old }]" />{{ tip.head }}</span>
                <b class="mono">{{ tip.value }}</b>
                <span class="bd-ts">{{ tip.share }}</span>
                <span v-if="tip.foot" class="bd-tb">{{ tip.foot }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="bd-lab">
        <div class="bd-y0" />
        <div class="bd-cols" :style="{ '--n': Math.max(b.cols.length, loading ? 4 : 1) }">
          <template v-if="loading"><div v-for="k in 4" :key="k" class="bd-l"><i class="skl" /></div></template>
          <template v-else><div v-for="c in b.cols" :key="c.key" class="bd-l" :class="[c.hue, { old: c.old }]"><span class="chip mono"><i />{{ c.label }}</span><span class="bd-sh mono">{{ c.share }}%</span></div></template>
        </div>
      </div>
      <p class="bd-foot">{{ FOOT[measure] }}<template v-if="measure === 'cost' && dates"> Prices read: {{ dates }}.</template></p>
    </div>
  </section>
</template>

<style scoped>
/* model hues (board: one hue per family, three steps, lightest at the bottom in dark; light flips the steps) */
.bd{--bd-more0:color-mix(in srgb,var(--an-ink) 55%,transparent);--bd-more1:color-mix(in srgb,var(--an-ink) 40%,transparent);--bd-more2:color-mix(in srgb,var(--an-ink) 27%,transparent);
  --bd-lg0:color-mix(in srgb,var(--an-ink) 85%,transparent);--bd-lg1:color-mix(in srgb,var(--an-ink) 58%,transparent);--bd-lg2:color-mix(in srgb,var(--an-ink) 36%,transparent);
  padding:16px 18px 14px;position:relative}
.m0{--h0:var(--an-model-s0-0);--h1:var(--an-model-s0-1);--h2:var(--an-model-s0-2)}
.m1{--h0:var(--an-model-s1-0);--h1:var(--an-model-s1-1);--h2:var(--an-model-s1-2)}
.m2{--h0:var(--an-model-s2-0);--h1:var(--an-model-s2-1);--h2:var(--an-model-s2-2)}
.m3{--h0:var(--an-model-s3-0);--h1:var(--an-model-s3-1);--h2:var(--an-model-s3-2)}
.more{--h0:var(--bd-more0);--h1:var(--bd-more1);--h2:var(--bd-more2)}
.s0{background:var(--h0)}.s1{background:var(--h1)}.s2{background:var(--h2)}

.bd-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}
.bd-sum{display:flex;flex-direction:column;gap:6px;min-width:0}
.bd-k{font:var(--an-font-bd-label);font-family:inherit;color:var(--an-sx-soft)}
.bd-n{display:flex;align-items:center;gap:12px;height:32px;white-space:nowrap}
.bd-n b{font:var(--an-font-bd-total);letter-spacing:-.4px;font-variant-numeric:tabular-nums}
.bd-n.dim b{color:var(--an-sx-soft)}
.bd-chip{display:inline-flex;align-items:center;gap:4px;height:22px;padding:0 9px 0 6px;border-radius:999px;font:var(--an-font-bd-chip);font-family:inherit;color:var(--an-ink);background:color-mix(in srgb,var(--an-ink) 10%,transparent)}
.bd-ctl{display:flex;flex-direction:column;align-items:flex-end;gap:10px;flex:none}
.bd-lg{display:flex;gap:12px;font:var(--an-font-bd-small);font-family:inherit;color:var(--an-sx-soft)}
.bd-lg>span{display:inline-flex;align-items:center;gap:6px}
.bd-sw{width:10px;height:10px;border-radius:3px;flex:none;display:inline-block}
.bd-sw.lg0{background:var(--bd-lg0)}.bd-sw.lg1{background:var(--bd-lg1)}.bd-sw.lg2{background:var(--bd-lg2)}.bd-sw.one{background:var(--an-sx-soft)}

.bd-ch{position:relative;display:flex;box-sizing:border-box;margin-top:6px;padding-top:26px;height:calc(var(--ph) + 26px)}
.bd-y{position:relative;width:44px;flex:none}
.bd-y span{position:absolute;right:10px;transform:translateY(50%);font:var(--an-font-bd-axis);color:var(--an-sx-soft)}
.bd-plot{position:relative;flex:1;min-width:0}
.bd-grid i{position:absolute;left:0;right:0;height:1px;background:var(--an-ink-9)}
.bd-grid i:first-child{background:color-mix(in srgb,var(--an-ink) 22%,transparent)}
.bd-cols{position:absolute;inset:0;display:grid;grid-template-columns:repeat(var(--n,4),minmax(0,1fr));align-items:end}
.bd-col{position:relative;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center}
.bd-bar{position:relative;width:min(76px,76%);height:100%}
.bd-seg{position:absolute;left:0;right:0;border-radius:2px;transform-origin:50% 100%;cursor:default}
.bd-seg.top{border-radius:7px 7px 2px 2px}
.bd-seg::before{content:"";position:absolute;left:0;right:0;top:calc(-1 * var(--hit));bottom:calc(-1 * var(--hit))}
.bd-seg.hv{box-shadow:0 0 0 2px var(--an-sx-card),0 0 0 4px var(--an-ink);z-index:2}
.old .bd-seg,.old .chip i,.bd-th i.old{opacity:.5}
.bd-tot{position:absolute;left:-20px;right:-20px;text-align:center;font:var(--an-font-bd-fig);font-family:inherit;color:var(--an-ink);white-space:nowrap}

.bd-lab{display:flex;margin-top:10px}
.bd-y0{width:44px;flex:none}
.bd-lab .bd-cols{position:static;flex:1;align-items:flex-start;min-height:48px}
.bd-l{display:flex;flex-direction:column;align-items:center;gap:6px;min-width:0}
.bd .chip{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 8px;border-radius:6px;font:var(--an-font-chip);font-family:inherit;color:var(--an-ink);background:var(--an-ink-8);white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.bd .chip i{width:8px;height:8px;border-radius:4px;flex:none;background:var(--h1)}
.bd-sh{font:var(--an-font-bd-small);font-family:inherit;color:var(--an-sx-soft)}
.bd-foot{margin:10px 0 0;font:var(--an-font-bd-small);font-family:inherit;color:var(--an-sx-soft)}

.bd-tip{position:absolute;z-index:5;width:248px;box-sizing:border-box;padding:10px 13px 11px;border-radius:14px;display:flex;flex-direction:column;gap:3px;background:var(--an-card);box-shadow:0 0 0 1px color-mix(in srgb,var(--an-ink) 16%,transparent),var(--an-shadow-pop);color:var(--an-ink);font:var(--an-font-note);font-family:inherit;pointer-events:none}
.bd-tip.r{left:calc(50% + min(38px,38%) + 14px)}.bd-tip.l{right:calc(50% + min(38px,38%) + 14px)}
.bd-th{display:flex;align-items:center;gap:7px;font-weight:600}
.bd-th i{width:10px;height:10px;border-radius:3px;flex:none}
.bd-tip b{font:var(--an-font-bd-tip);font-family:inherit;letter-spacing:-.2px}
.bd-ts{font:var(--an-font-bd-small);font-family:inherit}
.bd-tb{color:var(--an-sx-soft);font:var(--an-font-bd-note);font-family:inherit;margin-top:2px}
.bd-msg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center}
.bd-msg b{font:var(--an-font-bd-empty);font-family:inherit}.bd-msg span{font:var(--an-font-note);font-family:inherit;color:var(--an-sx-soft);max-width:300px}
.bd-bar.sk{height:auto;border-radius:7px 7px 2px 2px;background:var(--an-ink-9);animation:bdp 1.4s ease-in-out infinite}
.skl{display:block;width:70px;height:12px;border-radius:6px;background:var(--an-ink-9)}
.skl.big{width:120px;height:28px;border-radius:8px}
@keyframes bdp{50%{opacity:.5}}
@media (prefers-reduced-motion:reduce){.bd-bar.sk{animation:none}}
</style>
