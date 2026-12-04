<script setup lang="ts">
// The background work of one card: a tray of small pills to its right on the same dot grid, one row per child, linked to
// the card by a spine one grid line out (design board MapWorkCard.dc.html). Folded, one chip says what runs. Motion is
// transform and opacity only; the node reserves the tray's width, so a child coming or going never resizes the card.
import { computed, inject } from "vue";
import Icon from "../ui/Icon.vue";
import { net, type BgRow } from "../net";
import { useNow } from "../next/chat/useNow";
import { CHILD_ICON, GRID, PILL_H, SPINE, childTime, childrenOf, foldOf, linkOf, marked, rowY, tipOf, toggleTray, toneWord, traySlots, trayOpen, type Child } from "../next/agents/children";
import { MAP } from "../mapCtx";

const p = defineProps<{ agent: string; id: string; bg: BgRow[] | undefined }>();
const map = inject(MAP)!;
const now = useNow(1000, () => true);
const clock = computed(() => Math.max(now.value, net.now));
const kids = computed(() => childrenOf(p.agent, p.bg, clock.value));
const cw = computed(() => map.cardW());
const open = computed(() => trayOpen(p.agent, map.zoom()));
const slots = computed(() => traySlots(kids.value));
const fold = computed(() => foldOf(kids.value, clock.value));
const spine = computed(() => rowY(Math.max(0, slots.value.rows.length + (slots.value.more ? 1 : 0) - 1)));
const tip = (c: Child) => { const t = tipOf(c); return [t.title, t.cmd].filter(Boolean).join("\n") + `\n${toneWord(c)} · ${childTime(c, clock.value)}`; };
const isMarked = (c: Child) => marked.child?.agent === p.agent && marked.child.id === c.row.id;
function go(c: Child) { marked.child = { agent: p.agent, id: c.row.id, to: c.link.to, owner: p.id }; map.child(p.id, c.link); }
</script>

<template>
  <div v-if="kids.length" class="tray" data-tray aria-label="Background work" :style="{ height: spine + PILL_H / 2 + 'px' }">
    <svg class="tl" aria-hidden="true">
      <template v-if="open">
        <path v-for="(c, i) in slots.rows" :key="c.row.id" :d="linkOf(i, cw)" class="fb" :class="{ lost: c.tone === 'lost', lit: isMarked(c) }" />
        <path v-if="slots.more" :d="linkOf(slots.rows.length, cw)" class="fb" />
      </template>
      <path v-else :d="linkOf(0, cw)" class="fb" />
    </svg>
    <button v-if="open && kids.length > 1" type="button" class="spine" aria-label="Fold background work" :style="{ left: cw + SPINE - 7 + 'px', top: rowY(0) + 'px', height: spine - rowY(0) + 'px' }" @click.stop="toggleTray(agent)" />
    <template v-if="open">
      <TransitionGroup name="kid">
        <div v-for="(c, i) in slots.rows" :key="c.row.id" class="slot" :style="{ transform: `translate(${cw + GRID}px, ${rowY(i) - PILL_H / 2}px)` }">
          <button type="button" class="kd" :class="['k-' + c.tone, { selc: isMarked(c) }]" :title="tip(c)" :aria-label="`${c.word} ${c.row.label}, ${toneWord(c)}`" @click.stop="go(c)">
            <Icon :name="CHILD_ICON[c.kind]" :size="13" class="i" />
            <span class="kl">{{ c.row.label }}</span>
            <span class="kt"><Icon v-if="c.tone === 'done'" name="check" :size="11" /><Icon v-else-if="c.tone === 'fail'" name="x" :size="11" /><Icon v-else-if="c.tone === 'stop'" name="square" :size="10" /><Icon v-else-if="c.tone === 'stale'" name="clock" :size="11" />{{ childTime(c, clock) }}</span>
          </button>
        </div>
        <div v-if="slots.more" key="more" class="slot" :style="{ transform: `translate(${cw + GRID}px, ${rowY(slots.rows.length) - PILL_H / 2}px)` }">
          <button type="button" class="kd more" :aria-label="`${slots.more} more background items`" @click.stop="toggleTray(agent)">+{{ slots.more }} more</button>
        </div>
      </TransitionGroup>
    </template>
    <div v-else class="slot" :style="{ transform: `translate(${cw + GRID}px, ${rowY(0) - PILL_H / 2}px)` }">
      <button type="button" class="kd fold" :aria-label="`Show background work, ${fold.kinds.reduce((n, k) => n + k.n, 0)} running`" @click.stop="toggleTray(agent)">
        <span v-for="k in fold.kinds" :key="k.kind" class="kn"><Icon :name="CHILD_ICON[k.kind]" :size="13" class="i" />{{ k.n }}</span>
        <template v-if="fold.failed"><span v-if="fold.kinds.length" class="ks" /><span class="kn bad"><Icon name="x" :size="12" class="i" />{{ fold.failed }}</span></template>
        <span v-if="fold.longest" class="kt run">{{ fold.longest }}</span>
        <span v-if="!fold.kinds.length && !fold.failed" class="kt">{{ kids.length }} done</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.tray{position:absolute;left:0;top:0;width:0;pointer-events:none}
.tl{position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible}
/* the card-to-card link's colour (MapLines .fb), one size smaller: 1.5 wide (board MapWorkCard) */
.fb{fill:none;stroke:var(--fiber);stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.fb.lost{stroke-dasharray:3 4;opacity:.6}
.fb.lit{stroke:var(--sel);stroke-width:2}
.spine{position:absolute;width:14px;padding:0;border:0;background:none;cursor:pointer;pointer-events:auto}
.slot{position:absolute;left:0;top:0;pointer-events:none;transition:transform .18s cubic-bezier(.42,0,.58,1)}
.slot > *{pointer-events:auto}
.kd{position:relative;box-sizing:border-box;display:flex;align-items:center;gap:6px;width:228px;height:18px;padding:0 8px 0 6px;border:0;border-radius:9px;font:400 12px/18px var(--body, system-ui, sans-serif);color:var(--ink);white-space:nowrap;cursor:pointer;background:color-mix(in srgb,var(--ink) 8%,var(--cd));box-shadow:0 0 0 .75px var(--cdl);transition:background .14s ease}
.kd:hover{background:color-mix(in srgb,var(--ink) 15%,var(--cd))}
.kd .i{flex:none;color:var(--muted)}
.kl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;text-align:left}
.kt{flex:none;display:inline-flex;align-items:center;gap:3px;font:500 11px/18px var(--mono, ui-monospace, monospace);font-variant-numeric:tabular-nums;color:var(--muted)}
.k-run .kt,.kt.run{color:var(--on)}
.k-done .kl,.k-stop .kl,.k-lost .kl{color:var(--muted)}
.k-fail .kt,.k-fail > .i{color:var(--bad)}
.k-stale .kt{color:var(--pend)}
.k-lost{background:var(--cd);box-shadow:none;border:1px dashed color-mix(in srgb,var(--ink) 26%,transparent);padding:0 7px 0 5px}
.kd.selc::after{content:"";position:absolute;inset:-3px;border-radius:12px;border:2px solid var(--sel);pointer-events:none}
.kd.more,.kd.fold{width:auto}
.kd.more{color:var(--muted);padding:0 9px}
.kd.fold{gap:8px;padding:0 9px 0 7px}
.kn{display:inline-flex;align-items:center;gap:3px;font:500 11px/18px var(--mono, ui-monospace, monospace);font-variant-numeric:tabular-nums}
.kn.bad,.kn.bad .i{color:var(--bad)}
.ks{width:1px;height:10px;background:color-mix(in srgb,var(--ink) 18%,transparent)}
/* a child comes and goes on opacity and a 6 px slide; rows below a leaving row move up by their own transform */
.kid-enter-active .kd,.kid-leave-active .kd{transition:opacity .18s cubic-bezier(.42,0,.58,1),transform .18s cubic-bezier(.42,0,.58,1)}
.kid-enter-from .kd,.kid-leave-to .kd{opacity:0;transform:translateX(-6px)}
.kid-leave-active{pointer-events:none}
@media (prefers-reduced-motion:reduce){.slot,.kid-enter-active .kd,.kid-leave-active .kd,.kd{transition:none}}
</style>
