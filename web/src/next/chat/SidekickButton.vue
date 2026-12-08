<script setup lang="ts">
// The one Sidekick button of the shell (components/Sidebar.vue, and the phone's top bar): it opens the Sidekick home, or closes
// Sidekick when it is open. The badge counts every agent's live works and drafts and the questions that wait on the owner. A new
// work an agent opened while the owner read another adds a dot.
import { computed } from "vue";
import "../tokens.css";
import HeaderRound from "./HeaderRound.vue";
import CountBadge from "../ui/CountBadge.vue";
import { pendingChecks } from "../../net";
import { panels } from "./questions";
import { ended, works } from "../../works/store";
import { shownKey, toggleHome } from "../../works/panel";
import { sidekickBadge } from "../../works/home";

const live = computed(() => Object.values(works.byId).filter((h) => !ended(h)).length);
const questions = computed(() => Object.values(panels).reduce((n, p) => n + p.count, 0) + pendingChecks.value.length);
const badge = computed(() => sidekickBadge(live.value, questions.value));
const name = computed(() => `Sidekick${badge.value ? `, ${badge.value} open` : ""} (⌘⇧K)`);
</script>

<template>
  <span class="skb">
    <HeaderRound icon="clipboard-list" :name="name" small :current="shownKey !== null" data-sidekick-button @click="toggleHome()" />
    <CountBadge v-if="badge" class="skb-n" :text="String(badge)"  />
    <i v-if="works.fresh.length" class="skb-new" aria-hidden="true" />
  </span>
</template>

<style scoped>
.skb{position:relative;display:inline-grid;flex:none}
/* page 10 "Button and pick-up": a round at 8 % ink, 22 % when Sidekick is open; no glass */
.skb :deep(.round.an-glass){padding:0;background:color-mix(in srgb,var(--ink) 8%,transparent);box-shadow:none;color:var(--ink);transition:background .14s}
.skb :deep(.round.an-glass::after){content:"";position:absolute;inset:-6px}
.skb :deep(.round.an-glass:hover){background:color-mix(in srgb,var(--ink) 14%,transparent)}
.skb :deep(.round.an-glass[aria-pressed="true"]){background:color-mix(in srgb,var(--ink) 22%,transparent)}
.skb :deep(.round.an-glass span){background:none}
.skb-n{position:absolute;top:-3px;right:-4px;pointer-events:none}
/* the frame's badge: blue, 18 px, ringed in the pane colour (.rb .bd) */
.skb-n.an-cnt{background:var(--an-sel,var(--sel));color:var(--an-on-accent);font-weight:700;box-shadow:0 0 0 2px var(--bg)}
.skb-new{position:absolute;top:1px;right:1px;width:9px;height:9px;border-radius:50%;background:var(--pend);box-shadow:0 0 0 2px var(--bg);pointer-events:none}
</style>
