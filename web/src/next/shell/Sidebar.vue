<script setup lang="ts">
// The grown sidebar (agentnet-mac Sources/Shell/Sidebar.swift Sidebar): one floating glass panel, w296 r20, 8 from the
// window's edges; top pad 50 (window buttons), sides 10. Account header (opens the account list), Find field, page
// groups (scroll inside only when the window is low), Settings and the service line at the foot; the collapse button
// top right. It slides out to the left when the sidebar folds.
import { ref } from "vue";
import { ChevronsUpDown } from "lucide-vue-next";
import Icon from "../../ui/Icon.vue";
import CountBadge from "../ui/CountBadge.vue";
import AccountMenu from "./AccountMenu.vue";
import { writeRefused } from "../../ui/api";
import type { Page } from "../../router";
import { pageHash } from "../router";
import { GROUPS, ICON, TITLE, navCount, type Figures } from "./nav";
import type { AccountView } from "./account";

defineProps<{ page: Page | null; figures: Figures; up: boolean | null; account: AccountView }>();
defineEmits<{ collapse: []; find: [] }>();
const head = ref<HTMLElement | null>(null);
const picking = ref(false);
</script>

<template>
  <aside class="side an-glass" aria-label="agentnet">
    <button type="button" class="fold" title="Collapse the sidebar (⌃⌘S)" aria-label="Collapse sidebar" @click="$emit('collapse')"><Icon name="panel-left" :size="16" /></button>
    <button ref="head" type="button" class="acct" :class="{ open: picking }" title="Switch account" aria-haspopup="dialog" :aria-expanded="picking" :aria-label="`Account ${account.name}, ${account.line}`" @click="picking = !picking">
      <span class="tile">{{ account.initial }}</span>
      <span class="who"><b>{{ account.name }}</b><small><i :class="account.link" />{{ account.line }}</small></span>
      <CountBadge v-if="figures.asks" :text="String(figures.asks)" hot />
      <ChevronsUpDown class="chev" :size="13" aria-hidden="true" />
    </button>
    <AccountMenu :open="picking" :anchor="head" :account="account" :asks="figures.asks" @close="picking = false" />
    <button type="button" class="find" aria-label="Find or run, Command K" @click="$emit('find')"><Icon name="search" :size="14" /><span>Find or run</span><kbd>⌘K</kbd></button>
    <nav class="groups" aria-label="Pages">
      <template v-for="g in GROUPS" :key="g.title">
        <h6>{{ g.title }}</h6>
        <a v-for="p in g.pages" :key="p" :href="pageHash(p)" class="row" :class="{ on: page === p }" :aria-current="page === p ? 'page' : undefined" :data-page="p">
          <Icon :name="ICON[p]" :size="16" /><span>{{ TITLE[p] }}</span>
          <CountBadge v-if="navCount(p, figures)" :text="navCount(p, figures)!.text" :hot="navCount(p, figures)!.hot" />
        </a>
      </template>
    </nav>
    <a :href="pageHash('settings')" class="row" :class="{ on: page === 'settings' }" :aria-current="page === 'settings' ? 'page' : undefined" data-page="settings"><Icon :name="ICON.settings" :size="16" /><span>Settings</span></a>
    <div class="foot" role="status">
      <i :class="up ? 'up' : up === false ? 'down' : 'connecting'" /><span>{{ up ? "Service up" : up === false ? "Not answering" : "Connecting" }}</span>
      <span v-if="writeRefused && up" class="ro" title="The server refused a change from this browser. Sign in again to act."><Icon name="lock" :size="13" />Read only</span>
      <span v-else-if="figures.version" class="ver an-num">{{ figures.version }}</span>
    </div>
  </aside>
</template>

<style scoped>
.side{position:absolute;left:var(--an-space-window-inset);top:var(--an-space-window-inset);bottom:var(--an-space-window-inset);width:var(--an-size-side);display:flex;flex-direction:column;gap:2px;padding:50px 10px 10px;border-radius:var(--an-radius-side);z-index:20}
/* the fold: the panel leaves past the window's edge, 296 + 8 + 24 (Views.swift:407), on the slide curve */
.an-side-enter-active,.an-side-leave-active{transition:transform var(--an-dur-slide) var(--an-ease-slide)}
.an-side-enter-from,.an-side-leave-to{transform:translateX(calc(-1 * (var(--an-size-side) + var(--an-space-window-inset) + 24px)))}
@media (prefers-reduced-motion:reduce){
  /* a short cross-fade, no travel (Sidebar.swift:251) */
  .an-side-enter-active,.an-side-leave-active{transition:opacity .2s ease-in-out}
  .an-side-enter-from,.an-side-leave-to{transform:none;opacity:0}
}
.fold{position:absolute;top:10px;right:10px;display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:8px;background:none;color:var(--an-muted);cursor:pointer}
.fold:hover{background:var(--an-ink-7);color:var(--an-ink)}
.acct{display:flex;align-items:center;gap:10px;flex:none;height:48px;padding:0 8px;margin-bottom:8px;border:0;border-radius:var(--an-radius-field);background:none;text-align:left;cursor:pointer;transition:background var(--an-dur-hover) var(--an-ease-hover)}
.acct:hover{background:var(--an-ink-5)}
.acct.open{background:var(--an-ink-9)}
.tile{display:grid;place-items:center;width:28px;height:28px;border-radius:var(--an-radius-small);background:var(--an-ink);color:var(--an-bg);font:700 13px/1 var(--an-sans);flex:none} /* AccountPicker.swift:42, 0.45 of the tile */
.who{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1}
.who b,.who small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.who b{font:var(--an-font-nav)}
.who small{display:flex;align-items:center;gap:5px;font:400 12px/1.3 var(--an-sans);color:var(--an-muted)} /* AccountPicker.swift:69 */
.chev{flex:none;color:var(--an-muted)}
i{width:7px;height:7px;border-radius:50%;flex:none;background:var(--an-pend)}
.who i{width:6px;height:6px}
i.up{background:var(--an-on)} i.down{background:var(--an-bad)}
.find{display:flex;align-items:center;gap:8px;flex:none;height:36px;padding:0 10px;margin-bottom:8px;border:0;border-radius:var(--an-radius-field);background:var(--an-ink-7);color:var(--an-muted);font:400 13.5px/1 var(--an-sans);cursor:pointer;text-align:left} /* Sidebar.swift:132 */
.an-app .find{color:var(--an-muted);font:400 13.5px/1 var(--an-sans)} /* Sidebar.swift:132 */
.find span{flex:1}
kbd{padding:3px 5px;border-radius:5px;box-shadow:inset 0 0 0 1px var(--an-ink-14);font:600 11px/1 var(--an-mono)} /* Sidebar.swift:128 */
.groups{flex:1;min-height:0;overflow-y:auto;scrollbar-width:none;display:flex;flex-direction:column;gap:2px}
h6{margin:0;padding:12px 10px 5px;font:var(--an-font-nav-head);color:var(--an-muted)}
.row{display:flex;align-items:center;gap:10px;height:36px;padding:0 10px;border-radius:var(--an-radius-button);color:var(--an-muted);font:var(--an-font-nav);text-decoration:none;flex:none;transition:background var(--an-dur-hover) var(--an-ease-hover)}
.row span:not(.an-cnt){flex:1;white-space:nowrap}
.row:hover{background:var(--an-ink-5)}
.row.on{background:var(--an-ink-11);color:var(--an-ink)}
.foot{display:flex;align-items:center;gap:8px;padding:8px 10px 2px;font:400 12.5px/1 var(--an-sans);color:var(--an-muted);white-space:nowrap} /* Sidebar.swift:220 */
.ver{margin-left:auto;font-size:11.5px} /* Sidebar.swift:217 */
.ro{display:flex;align-items:center;gap:5px;margin-left:auto;font-weight:600;color:var(--an-lock)}
</style>
