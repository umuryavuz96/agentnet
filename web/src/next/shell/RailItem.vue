<script setup lang="ts">
// One round icon of the folded sidebar (Sidebar.swift RailIcon, AccountMenuButton). Wide window: on hover the glass
// circle grows into a capsule and the title comes out of it; the usage ring follows the shape. Compact window: the
// title is a separate glass pill beside the icon. Only transforms and opacity move: the capsule is a full-width shape
// that starts pushed left behind a clip, so nothing changes size.
import { onBeforeUnmount, onMounted, ref } from "vue";
import { capsulePath, ringColor } from "../../sidebar";

defineProps<{
  title: string; note?: string; href?: string; current?: boolean; compact?: boolean;
  /** an ink circle (the account) instead of glass */ solid?: boolean;
  /** an amber count on the circle's corner */ badge?: string;
  /** the usage ring, 0 to 100 */ ring?: number | null;
}>();

// the capsule's full width, for the ring drawn around it
const cap = ref<HTMLElement | null>(null);
const width = ref(0), size = ref(0);
let watcher: ResizeObserver | undefined;
onMounted(() => {
  watcher = new ResizeObserver(() => { width.value = cap.value?.offsetWidth ?? 0; size.value = cap.value?.offsetHeight ?? 0; });
  if (cap.value) watcher.observe(cap.value);
});
onBeforeUnmount(() => watcher?.disconnect());
const stroke = (pct: number) => ringColor(pct).replace("var(--", "var(--an-"); // the same three steps, new tokens
</script>

<template>
  <component :is="href ? 'a' : 'button'" class="ci" :class="{ on: current, compact, solid }" :href="href" :type="href ? undefined : 'button'" :aria-label="title" :aria-current="current ? 'page' : undefined">
    <span ref="cap" class="cap">
      <span class="shape" aria-hidden="true"><span class="bg" /></span>
      <span class="arc" aria-hidden="true" />
      <span class="glyph"><slot /></span>
      <span v-if="!compact" class="lbl" aria-hidden="true">{{ title }}<small v-if="note" class="an-num">{{ note }}</small></span>
    </span>
    <template v-if="ring != null && size">
      <svg v-for="(w, k) in compact ? [size] : [size, width]" :key="k" class="ring" :class="k ? 'long' : 'round'" :width="w + 6" :height="size + 6" aria-hidden="true">
        <path class="track" :d="capsulePath(w + 6, size + 6)" />
        <path v-if="ring > 0" :d="capsulePath(w + 6, size + 6)" pathLength="100" :stroke-dasharray="`${Math.min(100, ring)} 100`" :style="{ stroke: stroke(ring) }" />
      </svg>
    </template>
    <b v-if="badge" class="bdg an-num">{{ badge }}</b>
    <span v-if="compact && !solid" class="tip an-glass an-glass-pill" aria-hidden="true">{{ title }}<small v-if="note" class="an-num">{{ note }}</small></span>
  </component>
</template>

<style scoped>
.ci{position:relative;flex:none;display:block;width:var(--d);height:var(--d);margin:0;padding:0;border:0;border-radius:50%;background:none;color:var(--an-muted);cursor:pointer;pointer-events:auto;text-decoration:none}
.ci:hover,.ci:focus-visible{z-index:5}
.an-app .ci{color:var(--an-muted)}
.an-app .ci:hover,.an-app .ci:focus-visible,.an-app .ci.on{color:var(--an-ink)}
.an-app .ci.solid{color:var(--an-bg)}
.cap{position:absolute;left:0;top:0;display:flex;align-items:center;width:max-content;height:var(--d);pointer-events:none}
/* the clip: round at the left, 24 of spare room at the right for the spring's overshoot */
.shape{position:absolute;inset:0 -24px 0 0;overflow:hidden;border-radius:calc(var(--d) / 2) 0 0 calc(var(--d) / 2)}
.bg{position:absolute;top:0;bottom:0;left:-24px;right:24px;border-radius:999px;background:var(--an-glass-sheen),var(--an-glass-fill);-webkit-backdrop-filter:var(--an-glass-blur);backdrop-filter:var(--an-glass-blur);box-shadow:inset 0 0 0 .75px var(--an-ink-12);transform:translateX(calc(var(--d) + 24px - 100%))}
/* the circle's left edge stays put while the shape grows */
.arc{position:absolute;left:0;top:0;width:calc(var(--d) / 2);height:var(--d);overflow:hidden}
.arc::before{content:"";position:absolute;left:0;top:0;width:var(--d);height:var(--d);border-radius:50%;box-shadow:inset 0 0 0 .75px var(--an-ink-12)}
.ci.on .bg{background:linear-gradient(var(--an-ink-14),var(--an-ink-14)),var(--an-glass-fill)}
.ci.solid .bg{background:var(--an-ink)}
.ci.solid .arc{display:none}
.glyph{position:relative;display:grid;place-items:center;width:var(--d);height:var(--d);flex:none;font:700 13.5px/1 var(--an-sans)} /* Sidebar.swift:363 */
.lbl{position:relative;display:flex;align-items:center;gap:8px;height:var(--d);padding-right:14px;font:var(--an-font-button);color:var(--an-ink);white-space:nowrap;opacity:0}
.ci.solid .lbl{color:var(--an-bg)}
.lbl small,.tip small{font:500 11px/1 var(--an-mono);color:var(--an-muted)} /* Sidebar.swift:473, 565 */
.lbl small{transform:translateY(9px);opacity:0}
/* closing: the title fades first (70 ms), then the shape folds without overshoot, 120 ms later (Sidebar.swift:265-271) */
.bg{transition:transform var(--an-dur-grow) var(--an-ease-slide) .12s}
.lbl{transition:opacity .07s ease-out}
.lbl small{transition:opacity .07s ease-out,transform .07s ease-out}
/* opening: the shape springs at once, the title in 150 ms, the count rolls up 80 ms later (Sidebar.swift:261) */
.ci:not(.compact):hover .bg,.ci:not(.compact):focus-visible .bg{transform:none;transition:transform var(--an-dur-grow) var(--an-ease-grow)}
.ci:hover .lbl,.ci:focus-visible .lbl{opacity:1;transition:opacity .15s ease-out}
.ci:hover .lbl small,.ci:focus-visible .lbl small{opacity:1;transform:none;transition:transform .6s cubic-bezier(.34,1.5,.5,1) .08s,opacity .25s ease-out .08s}
/* wide: the keyboard focus ring follows the capsule, not the circle under it */
.ci:not(.compact):focus-visible{outline:0}
.ci:not(.compact):focus-visible .bg,.ci:not(.compact):focus-visible .arc::before{box-shadow:inset 0 0 0 2px var(--an-sel)}
.ci.solid:not(.compact):focus-visible .arc{display:block}
/* while its list is open the circle stays a circle, so no half title shows beside the list */
.ci[aria-expanded="true"]:not(.compact) .bg{transform:translateX(calc(var(--d) + 24px - 100%))}
.ci[aria-expanded="true"] .lbl{opacity:0}
.ring{position:absolute;left:-3px;top:-3px;overflow:visible;pointer-events:none}
.ring path{fill:none;stroke-width:2.5;stroke-linecap:round}
.ring .track{stroke:var(--an-ink-12)}
.ring.round{transition:opacity .15s ease-out .3s}
.ring.long{opacity:0;transition:opacity .07s ease-out}
.ci:not(.compact):hover .ring.round,.ci:not(.compact):focus-visible .ring.round{opacity:0;transition:opacity .15s ease-out}
.ci:not(.compact):hover .ring.long,.ci:not(.compact):focus-visible .ring.long{opacity:1;transition:opacity .15s ease-out .2s}
.bdg{position:absolute;top:-4px;left:calc(var(--d) + 5px);transform:translateX(-100%);min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--an-pend);box-shadow:0 0 0 2px var(--an-bg);color:var(--an-need-ink);font:700 10px/16px var(--an-mono);text-align:center} /* Sidebar.swift:546 */
.tip{position:absolute;left:calc(var(--d) + 8px);top:calc((var(--d) - 28px) / 2);display:flex;align-items:center;gap:8px;height:28px;padding:0 11px;font:var(--an-font-button-sm);color:var(--an-ink);white-space:nowrap;opacity:0;transform:translateX(-6px);pointer-events:none;transition:opacity var(--an-dur-hover) var(--an-ease-hover),transform var(--an-dur-hover) var(--an-ease-hover)}
.ci .tip{position:absolute}
.ci:hover .tip,.ci:focus-visible .tip{opacity:1;transform:none}
@media (prefers-reduced-motion:reduce){
  .ci .bg,.ci .lbl small{transition:none}
  .lbl small,.tip{transform:none}
  .ci .ring{transition-delay:0s}
}
</style>
