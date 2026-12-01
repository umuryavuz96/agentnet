<script setup lang="ts">
// The folded sidebar (Sidebar.swift IconRail): round glass icons with no panel behind them, 34 (32 compact), 6 apart,
// 8 more between groups; left 13 in the 64 zone (centred in 76 when compact); top 52. A window lower than 712 closes
// the gaps. It stays in place under the grown panel, hidden; folding slides the icons in from 30 left, top first,
// 35 ms apart, and growing takes them out 12 ms apart. Compact (<= 1100): no expand or find button, Settings and the
// status dot at the foot.
import { ref, watch } from "vue";
import Icon from "../../ui/Icon.vue";
import AccountMenu from "./AccountMenu.vue";
import RailItem from "./RailItem.vue";
import type { Page } from "../../router";
import { pageHash } from "../router";
import { GROUPS, ICON, TITLE, navCount, type Figures } from "./nav";
import type { AccountView } from "./account";

const p = defineProps<{ page: Page | null; figures: Figures; compact: boolean; shown: boolean; account: AccountView }>();
defineEmits<{ expand: []; find: [] }>();
const firsts = new Set(GROUPS.map((g) => g.pages[0]));
const pages = GROUPS.flatMap((g) => g.pages);
const circle = ref<HTMLElement | null>(null);
const picking = ref(false);
const beside = ref<{ x: number; y: number } | null>(null);
function pick() {
  const r = circle.value!.getBoundingClientRect();
  beside.value = { x: r.right + 10, y: r.top - 4 }; // AccountPicker.swift:285
  picking.value = !picking.value;
}
watch(() => p.shown, () => (picking.value = false)); // a fold or unfold closes the list
</script>

<template>
  <nav class="rail" :class="{ compact, shown }" :inert="!shown || undefined" aria-label="Pages">
    <RailItem v-if="!compact" class="slide" style="--i:0" title="Expand sidebar" data-rail="expand" @click="$emit('expand')"><Icon name="panel-left" :size="15" /></RailItem>
    <span ref="circle" class="slide account" style="--i:1">
      <RailItem solid :compact="compact" :title="compact ? `${account.name}: accounts` : `Account ${account.initial}`" data-rail="account" aria-haspopup="dialog" :aria-expanded="picking" @click="pick">{{ account.initial }}</RailItem>
      <i v-if="compact" class="marker" aria-hidden="true" />
    </span>
    <AccountMenu :open="picking" :anchor="circle" :at="beside" :account="account" :asks="figures.asks" @close="picking = false" />
    <i class="slide rule" style="--i:1.7" aria-hidden="true" />
    <RailItem v-if="!compact" class="slide" style="--i:2" title="Find or run" note="⌘K" data-rail="find" @click="$emit('find')"><Icon name="search" :size="15" /></RailItem>
    <RailItem v-for="(x, k) in pages" :key="x" class="slide" :class="{ gap: firsts.has(x) }" :style="{ '--i': 3 + k }" :compact="compact"
      :title="TITLE[x]" :note="navCount(x, figures)?.text" :badge="navCount(x, figures)?.hot ? navCount(x, figures)!.text : undefined"
      :ring="x === 'usage' ? figures.usagePct : null" :href="pageHash(x)" :current="page === x" :data-page="x"><Icon :name="ICON[x]" :size="compact ? 14 : 15" /></RailItem>
    <RailItem class="slide gap settings" style="--i:14" :compact="compact" :title="TITLE.settings" :href="pageHash('settings')" :current="page === 'settings'" data-page="settings"><Icon :name="ICON.settings" :size="compact ? 14 : 15" /></RailItem>
    <span v-if="compact" class="slide dot" style="--i:15" :title="account.link === 'up' ? 'Service up' : account.link === 'down' ? 'Not answering' : 'Connecting'" role="status"><i :class="account.link" /></span>
  </nav>
</template>

<style scoped>
.rail{--d:34px;position:absolute;left:0;top:0;bottom:0;width:var(--an-size-icon-zone);display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:52px 0 0 13px;z-index:10;pointer-events:none}
.rail.compact{--d:32px;width:var(--an-size-icon-rail);padding-left:22px;gap:4px}
/* out: together, 12 ms apart; in: top first, one stagger apart (Sidebar.swift:250-257) */
.slide{opacity:0;transform:translateX(-30px);transition:opacity var(--an-dur-slide) var(--an-ease-slide),transform var(--an-dur-slide) var(--an-ease-slide);transition-delay:calc(var(--i) * 12ms)}
.shown .slide{opacity:1;transform:none;transition-delay:calc(var(--i) * var(--an-stagger))}
.gap{margin-top:8px}
.compact .gap{margin-top:4px}
.account{position:relative;flex:none;width:var(--d);height:var(--d);pointer-events:auto}
.account:hover,.account:focus-within{z-index:5}
.marker{position:absolute;left:-22px;top:calc((var(--d) - 18px) / 2);width:2px;height:18px;border-radius:1px;background:var(--an-ink)} /* Sidebar.swift:376 */
.rule{width:18px;height:1.5px;margin:10px calc((var(--d) - 18px) / 2);border-radius:1px;background:var(--an-ink-20);flex:none}
.compact .rule{margin-top:2px;margin-bottom:2px}
.compact .settings{margin-top:auto;margin-bottom:4px}
.dot{display:grid;place-items:center;width:var(--d);height:7px;margin-bottom:6px;flex:none;pointer-events:auto}
.dot i{width:7px;height:7px;border-radius:50%;background:var(--an-pend)}
.dot i.up{background:var(--an-on)} .dot i.down{background:var(--an-bad)}
/* lower than the wide column (Sidebar.swift fullHeight 712): closer icons */
@media (max-height:711.98px){.rail:not(.compact){gap:2px}.rail:not(.compact) .gap{margin-top:4px}.rail:not(.compact) .rule{margin-top:4px;margin-bottom:4px}}
@media (prefers-reduced-motion:reduce){
  /* a short cross-fade, no travel (Sidebar.swift:251) */
  .slide,.shown .slide{transform:none;transition:opacity .2s ease-in-out;transition-delay:0s}
}
</style>
