<script setup lang="ts">
// The Pages layout of the Design tab (the owner's Pages board, level 1): one group per page of the design file, its frame
// count and "<matching> of <elements>"; per frame the print with its boxes, the per cent and one count per state beside it,
// its number and name, and a note. A suggested frame is a dashed print with "+". A wide frame takes two columns, so its
// print stays readable. The groups scroll inside this box.
import { computed } from "vue";
import Icon from "../../../ui/Icon.vue";
import { url } from "../../../ui/api";
import FramePrint from "../FramePrint.vue";
import { elementsLine, elementsOf, groupFrames, holds, mixOf, noteOf, pageSum, two, type FrameSummary, type MixKey } from "../../../works/pictures";
import type { FlowArrow } from "../../../works/flowMap";

const props = defineProps<{ frames: FrameSummary[]; flows: FlowArrow[]; picking: boolean; picked: Set<number>; off: ReadonlySet<MixKey> }>();
const emit = defineEmits<{ open: [number]; track: [number]; pick: [number] }>();

const groups = computed(() => groupFrames(props.frames).map((g) => ({
  key: g.page?.id ?? "",
  name: g.page?.name ?? (g.frames.every((f) => f.boxOrigin !== "tree") ? "Screenshots" : "Frames"),
  sum: pageSum(g.frames),
  cells: g.frames.map((f) => {
    const sug = f.membership.state === "suggested", no = two(g.number.get(f.id)!), note = noteOf(f, props.flows, g.number);
    const parts = sug ? [] : mixOf(f.counts);
    const pct = f.percent === null ? "–" : `${f.percent} %`;
    const said = sug ? "suggested" : f.percent === null ? `not compared, ${elementsLine(elementsOf(f.counts))}` : `${f.counts.match} of ${elementsOf(f.counts)} elements built and matching, ${f.percent} percent`;
    return { f, sug, no, note, parts, pct, wide: f.size.w > f.size.h, label: `${no} ${f.name}: ${said}${note ? `, ${note.text}` : ""}` };
  }),
})));
const src = (f: FrameSummary) => url((f.size.w > f.size.h ? f.stripUrl : f.thumbUrl).replace(/^\//, ""));
const choose = (c: { f: FrameSummary; sug: boolean }) => (props.picking && c.sug ? emit("pick", c.f.id) : emit("open", c.f.id));
</script>

<template>
  <div class="pgm">
    <section v-for="g in groups" :key="g.key" :aria-label="g.name">
      <h3 class="pgm-h">{{ g.name }}<b>{{ g.cells.length }}</b><span :title="`${g.sum.match} of ${g.sum.all} elements match`">{{ g.sum.match }} of {{ g.sum.all }}</span></h3>
      <ul class="pgm-grid">
        <li v-for="c in g.cells" :key="c.f.id" :class="['pgm-cell', { wide: c.wide, sug: c.sug, hid: !c.sug && holds(c.f.counts, off) }]">
          <button type="button" class="pgm-open" :aria-label="c.label" :aria-pressed="picking && c.sug ? picked.has(c.f.id) : undefined" @click="choose(c)">
            <span class="pgm-slot">
              <FramePrint class="pgm-th" :style="{ '--a': c.f.size.w / c.f.size.h }" :src="src(c.f)" :size="c.f.size" :marks="c.sug ? [] : c.f.marks" />
              <i v-if="c.note?.warn" class="pgm-chg" aria-hidden="true"><Icon name="refresh-cw" :size="9" /></i>
              <i v-if="picking && c.sug" :class="['pgm-tick', { on: picked.has(c.f.id) }]" aria-hidden="true"><Icon v-if="picked.has(c.f.id)" name="check" :size="12" /></i>
            </span>
            <span class="pgm-tal">
              <template v-if="!c.sug">
                <b>{{ c.pct }}</b>
                <span v-for="p in c.parts" :key="p.key" :class="p.key" :title="`${p.n} ${p.label}`"><i aria-hidden="true" />{{ p.n }}</span>
              </template>
            </span>
            <span class="pgm-nm" :title="c.f.name"><i>{{ c.no }}</i>{{ c.f.name }}</span>
            <span :class="['pgm-why', { pend: c.note?.warn }]">{{ c.note?.text }}</span>
          </button>
          <button v-if="c.sug && !picking" type="button" class="pgm-add" :aria-label="`Track ${c.no} ${c.f.name} in this work`" title="Track in this work" @click="emit('track', c.f.id)"><Icon name="plus" :size="13" /></button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
/* values of the board's skf- classes; a cell is radius 7, the print inside it 4 */
.pgm{flex:1;min-height:240px;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;gap:10px;animation:pgm-in .18s var(--ease)}
@keyframes pgm-in{from{opacity:0}}
.pgm section{flex:none}
.pgm-h{display:flex;align-items:center;gap:7px;height:24px;margin:0;padding:0 8px;font:600 12px/16px var(--body);color:var(--muted);white-space:nowrap}
.pgm-h b{font:600 11px var(--mono);color:var(--ink)}
.pgm-h span{margin-left:auto;padding-right:4px;font:500 11.5px var(--mono)}
.pgm-grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0 8px}
.pgm-cell{position:relative;min-width:0;border-radius:7px;transition:background-color .14s,opacity .14s,visibility .14s}
/* the legend has a state of this frame off: it keeps its place and fades */
.pgm-cell.hid{opacity:0;visibility:hidden}
.pgm-cell:hover{background:color-mix(in srgb,var(--ink) 7%,transparent)}
.pgm-cell.wide{grid-column:span 2}
.pgm-open{display:grid;grid-template-columns:84px minmax(0,1fr);grid-template-rows:182px 18px 14px;align-content:start;gap:6px 8px;width:100%;margin:0;padding:6px 6px 4px;border:0;border-radius:7px;background:none;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.wide .pgm-open{grid-template-columns:minmax(0,1fr) 44px;grid-template-rows:auto 18px 14px}
.pgm-open:focus-visible,.pgm-add:focus-visible{outline:2px solid var(--sel);outline-offset:1px}
.pgm-slot{position:relative;display:block;align-self:start;width:100%;min-width:0}
.pgm-th{width:min(100%,calc(182px * var(--a)));aspect-ratio:var(--a)}
.sug .pgm-th{opacity:.5;box-shadow:none;outline:1px dashed color-mix(in srgb,var(--ink) 50%,transparent);outline-offset:1px}
.sug .pgm-th :deep(img){filter:grayscale(1)}
.pgm-chg{position:absolute;z-index:1;left:3px;top:3px;display:grid;place-items:center;width:14px;height:14px;border-radius:50%;background:var(--pend);color:var(--bg);box-shadow:0 0 0 1px rgb(0 0 0 / .3)}
.pgm-tick{position:absolute;left:4px;top:4px;display:grid;place-items:center;width:20px;height:20px;border-radius:4px;background:rgb(0 0 0 / .55);box-shadow:inset 0 0 0 1.5px #fff;color:#fff}
.pgm-tick.on{background:var(--accent);box-shadow:none}
.pgm-tal{display:flex;flex-direction:column;gap:5px;min-width:0;font:500 11.5px/14px var(--mono);color:var(--muted);white-space:nowrap}
.pgm-tal b{margin-bottom:2px;font-weight:600;line-height:16px;color:var(--ink)}
.pgm-tal span{display:flex;align-items:center;gap:5px}
.pgm-tal i{flex:none;box-sizing:border-box;width:12px;height:10px;border-radius:2px;border:1.5px solid var(--c);background:color-mix(in srgb,var(--c) 13%,transparent)}
.match{--c:var(--on)}
.differ{--c:var(--pend)}
.missing,.unchecked{--c:color-mix(in srgb,var(--ink) 46%,transparent)}
.pgm-tal .missing i{border-style:dashed}
.pgm-tal .unchecked i{border-width:1px;background:none}
.pgm-nm{grid-column:1 / -1;display:block;min-width:0;font:600 12.5px/18px var(--body);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pgm-nm i{margin-right:6px;font:500 11px var(--mono);color:var(--muted)}
.sug .pgm-nm{color:var(--muted)}
.pgm-why{grid-column:1 / -1;margin-top:-4px;font:400 11.5px/14px var(--body);color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pgm-why.pend{color:var(--pend)}
.pgm-add{position:absolute;left:98px;top:6px;display:grid;place-items:center;width:24px;height:24px;margin:0;padding:0;border:0;border-radius:50%;background:color-mix(in srgb,var(--ink) 11%,transparent);color:var(--ink);cursor:pointer;transition:background-color .14s}
.wide .pgm-add{left:auto;right:20px}
.pgm-add:hover{background:color-mix(in srgb,var(--ink) 18%,transparent)}
@media (prefers-reduced-motion:reduce){.pgm{animation:none}.pgm-cell,.pgm-add{transition:none}}
</style>
