<script setup lang="ts">
// The one Sidekick button of a chat's header (docs/plans/sidekick-architecture.md 15.10): it opens the chat's Sidekick home,
// or closes Sidekick when it is open. The badge counts the chat's live works and drafts and the questions that wait on the
// owner; the director's also counts every agent's owner checks (the Asks page's count moved here, 15.13). A new work an
// agent opened while the owner read another adds a dot.
import { computed } from "vue";
import HeaderRound from "./HeaderRound.vue";
import CountBadge from "../ui/CountBadge.vue";
import { pendingChecks } from "../../net";
import { isDirectorName } from "../../director";
import { panels } from "./questions";
import { headerChips, works } from "../../works/store";
import { turnStart } from "../../works/turn";
import { chatAgent, shownKey, toggleHome } from "../../works/panel";
import { sidekickBadge } from "../../works/home";

const props = defineProps<{ agent: string }>();
const chips = computed(() => headerChips(props.agent, turnStart(props.agent)));
const questions = computed(() => (panels[props.agent]?.count ?? 0) + pendingChecks.value.filter((c) => isDirectorName(props.agent) || c.agent === props.agent).length);
const badge = computed(() => sidekickBadge(chips.value.length, questions.value));
const fresh = computed(() => chips.value.some((c) => works.fresh.includes(c.id)));
const on = computed(() => shownKey.value !== null && chatAgent.value === props.agent);
const name = computed(() => `Sidekick${badge.value ? `, ${badge.value} open` : ""}`);
</script>

<template>
  <span class="skb">
    <HeaderRound icon="clipboard-list" :name="name" :current="on" data-sidekick-button @click="toggleHome()" />
    <CountBadge v-if="badge" class="skb-n" :text="String(badge)"  />
    <i v-if="fresh" class="skb-new" aria-hidden="true" />
  </span>
</template>

<style scoped>
.skb{position:relative;display:inline-grid;flex:none}
/* page 10 "Button and pick-up": a 36 px round at 8 % ink, 22 % when Sidekick is open; no glass */
.skb :deep(.round.an-glass){padding:0;background:color-mix(in srgb,var(--ink) 8%,transparent);box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none;transition:background .14s}
.skb :deep(.round.an-glass:hover){background:color-mix(in srgb,var(--ink) 14%,transparent)}
.skb :deep(.round.an-glass[aria-pressed="true"]){background:color-mix(in srgb,var(--ink) 22%,transparent)}
.skb :deep(.round.an-glass span){background:none}
.skb-n{position:absolute;top:-3px;right:-4px;pointer-events:none}
/* the frame's badge: blue, 18 px, ringed in the pane colour (.rb .bd) */
.skb-n.an-cnt{background:var(--an-sel,var(--sel));color:var(--an-on-accent);font-weight:700;box-shadow:0 0 0 2px var(--bg)}
.skb-new{position:absolute;top:1px;right:1px;width:9px;height:9px;border-radius:50%;background:var(--pend);box-shadow:0 0 0 2px var(--bg);pointer-events:none}
</style>
