<script setup lang="ts">
import { themePref } from "./theme";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from "vue";
import Icon from "./ui/Icon.vue";
import OfflineBar from "./ui/OfflineBar.vue";
import BannerStack from "./ui/BannerStack.vue";
import type { IconName } from "./ui/icons";
import { api } from "./ui/api";
import Toast from "./ui/Toast.vue";
import { isAgentnetHealth } from "./next/states/connection";
import { PAGES, route, toHash, type Page } from "./router";
import { noteHostHash, noteRoute, postRoute, readEmbed } from "./embed";
import Home from "./pages/Home.vue";
import Works from "./pages/Works.vue";
import Reviews from "./pages/Reviews.vue";
import { openCount, startReviews } from "./reviews/store";
import { loadWorks } from "./works/store";
import { pageOn } from "./pageGates";
import { useAgentnet, useUsage, usage } from "./net";
import PairSheet from "./next/pagekit/PairSheet.vue";
import NeedConnect from "./next/pagekit/NeedConnect.vue";
import Usage from "./pages/Usage.vue";
import Scores from "./pages/Scores.vue";
import Trails from "./pages/Trails.vue";
import Lines from "./pages/Lines.vue";
import Search from "./pages/Search.vue";
import Activity from "./pages/Activity.vue";
import Hooks from "./pages/Hooks.vue";
import Routing from "./pages/Routing.vue";
import Agents from "./pages/Agents.vue";
import Library from "./pages/Library.vue";
import Connections from "./pages/Connections.vue";
import Settings from "./pages/Settings.vue";
import Sidebar from "./components/Sidebar.vue";
import { foldTransition, isFoldKey, readCollapsed, writeCollapsed } from "./sidebar";
import Evals from "./pages/Evals.vue";
import Commit from "./pages/Commit.vue";
import UpdatePill from "./components/UpdatePill.vue";
import CommandPalette from "./components/CommandPalette.vue";
import { useOldDesktop } from "./oldDesktop";
import SidekickPane from "./components/works/SidekickPane.vue";
import TrackAsks from "./components/works/TrackAsks.vue";
import SidekickButton from "./next/chat/SidekickButton.vue";
import { startMain } from "./works/detached";

const em = readEmbed(location.search);
const COMPONENTS: Record<Page, Component> = { home: Home, reviews: Reviews, works: Works, usage: Usage, scores: Scores, trails: Trails, lines: Lines, search: Search, activity: Activity, hooks: Hooks, routing: Routing, agents: Agents, library: Library, connections: Connections, evals: Evals, settings: Settings, commit: Commit };
const NAV: Record<Page, [string, IconName]> = {
  home: ["Home", "house"], reviews: ["Reviews", "git-pull-request"], works: ["Works", "clipboard-list"], usage: ["Usage", "chart-line"], scores: ["Scores", "gauge"], trails: ["Trails", "history"], lines: ["Lines", "layers"],
  search: ["Search", "search"], activity: ["Activity", "activity"], hooks: ["Hooks", "zap"], routing: ["Routing", "sliders"], agents: ["Agents", "bot"], library: ["Library", "library"], connections: ["Connections", "plug"], evals: ["Evals", "flask"], settings: ["Settings", "settings-2"], commit: ["Commit", "git-commit-horizontal"],
};
/** Sidebar groups, in the Mac app's order (Evals is web only). */
const ALL_GROUPS: { title: string; pages: Page[] }[] = [
  { title: "Network", pages: ["reviews", "home", "works", "activity", "search"] },
  { title: "Insights", pages: ["usage", "scores", "evals", "trails", "lines"] },
  { title: "Setup", pages: ["hooks", "routing", "agents", "library", "connections"] },
];
/** The menus show a gated page (pageGates.ts) only while its gate says yes. */
const GROUPS = computed(() => ALL_GROUPS.map((g) => ({ ...g, pages: g.pages.filter(pageOn) })));
const TABS: Page[] = ["home", "search", "activity", "usage"];
const MORE: Page[] = ["reviews", "works", "scores", "evals", "trails", "lines", "hooks", "routing", "agents", "library", "connections", "settings"];
const palette = ref(false);
let stopNet: (() => void) | null = null, stopUsage: (() => void) | null = null; // the rail counts need the live stream and the usage poll on every page
// Setup counts: hooks switched off or failing, and the routing mode when it is not normal. One light GET each, every 60 s.
const hookBad = ref(0), routeMode = ref("");
async function loadRail() {
  try {
    const r = await api<{ hooks: { name: string; script: string; enabled: boolean; failures: number }[] }>("v1/panel/hooks");
    const g = new Map<string, boolean>();
    for (const h of r.hooks) { const k = h.name + "\u0000" + h.script; g.set(k, (g.get(k) ?? false) || !h.enabled || h.failures > 0); }
    hookBad.value = [...g.values()].filter(Boolean).length;
  } catch { /* keep the last count */ }
  try { routeMode.value = (await api<{ mode: { mode: string } }>("v1/panel/routing")).mode.mode; } catch { /* keep */ }
}
let railTimer: ReturnType<typeof setInterval> | undefined;
let stopReviews: (() => void) | null = null;
onMounted(() => { stopNet = useAgentnet(); stopUsage = useUsage(); stopReviews = startReviews(); void loadRail(); void loadWorks(); startMain(); railTimer = setInterval(loadRail, 60_000); });
onBeforeUnmount(() => { stopNet?.(); stopUsage?.(); stopReviews?.(); clearInterval(railTimer); });
const weekPct = computed(() => usage.data?.windows.weekly.accountPct ?? null);
const count = (p: Page): string | number =>
  p === "usage" ? (weekPct.value != null ? Math.round(weekPct.value) + "%" : 0)
  : p === "hooks" ? hookBad.value
  : p === "reviews" ? openCount()
  : p === "routing" ? (routeMode.value && routeMode.value !== "normal" ? routeMode.value : 0)
  : 0;
const counts = computed(() => Object.fromEntries(PAGES.map((p) => [p, count(p)])) as Record<Page, string | number>);
const page = computed(() => route.value.page);
/** The page on screen. The shell layout follows it when the new page enters, so the old page keeps its layout while it fades out (out-in). */
const shownPage = ref(page.value);
const current = computed(() => COMPONENTS[page.value]);

// Theme: the host's choice in embed mode, else the system setting.
const mq = matchMedia("(prefers-color-scheme: light)");
const applyTheme = () => { document.documentElement.dataset.theme = em.theme ?? (themePref.value !== "system" ? themePref.value : mq.matches ? "light" : "dark"); };
applyTheme(); mq.addEventListener("change", applyTheme); watch(themePref, applyTheme);

// The sidebar: grown or folded to icons. The owner's fold is remembered; under 1280 wide it is always folded.
const narrow = matchMedia("(max-width:1279px)");
const compact = ref(narrow.matches), collapsed = ref(readCollapsed());
const folded = computed(() => compact.value || collapsed.value);
function setSide(next: { compact?: boolean; collapsed?: boolean }) {
  const to = (next.compact ?? compact.value) || (next.collapsed ?? collapsed.value);
  const apply = async () => { compact.value = next.compact ?? compact.value; collapsed.value = next.collapsed ?? collapsed.value; await nextTick(); };
  if (to === folded.value) void apply(); else foldTransition(to, apply);
}
function toggleSide() { if (compact.value || em.embed) return; const v = !collapsed.value; writeCollapsed(v); setSide({ collapsed: v }); }
const onNarrow = () => setSide({ compact: narrow.matches });
narrow.addEventListener("change", onNarrow);
onBeforeUnmount(() => narrow.removeEventListener("change", onNarrow));
watch(folded, (f) => { document.documentElement.dataset.side = em.embed ? "none" : f ? "folded" : "grown"; }, { immediate: true });

// Embed: tell the host about route changes (the host may also set our hash; noteRoute stops the echo).
if (em.embed) {
  noteRoute(location.hash);
  noteHostHash(location.hash);
  window.addEventListener("hashchange", () => noteHostHash(location.hash));
  watch(route, (r) => postRoute(toHash(r)));
}

// Health dot
const health = ref<{ ok: boolean; title: string; ver?: string }>({ ok: false, title: "checking" });
async function checkHealth() {
  try { const h = await api<{ name?: string; version?: string }>("v1/health"); health.value = { ok: isAgentnetHealth(h), title: h.version ? `agentnet ${h.version}` : "agentnet", ver: h.version }; }
  catch (e) { health.value = { ok: false, title: (e as Error).message }; }
}
let timer: ReturnType<typeof setInterval>;
const menu = ref(false);
const onKey = (e: KeyboardEvent) => {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); palette.value = !palette.value; }
  if (isFoldKey(e) && !em.embed) { e.preventDefault(); toggleSide(); }
  if (e.key === "Escape") menu.value = false;
};
onMounted(() => { if (!em.embed) { void checkHealth(); timer = setInterval(checkHealth, 30_000); } addEventListener("keydown", onKey); });
onBeforeUnmount(() => { clearInterval(timer); removeEventListener("keydown", onKey); mq.removeEventListener("change", applyTheme); });
watch(page, () => { menu.value = false; });
// the desktop app's menus
useOldDesktop({ page: () => page.value, folded: () => folded.value, canFold: () => !compact.value, toggleSide, palette });
</script>

<template>
  <div class="shell" :class="{ embed: em.embed, folded: folded && !em.embed, fixed: PAGES.includes(shownPage) }">
    <Sidebar v-if="!em.embed" :page="page" :folded="folded" :compact="compact" :nav="NAV" :groups="GROUPS" :counts="counts" :usage-pct="weekPct" :health="health" @find="palette = true" @toggle="toggleSide" />
    <header v-if="!em.embed" class="bar" data-titlebar="drag narrow">
      <h1 class="ptitle">{{ NAV[page][0] }}</h1>
      <UpdatePill />
      <SidekickButton class="skbar" />
      <button type="button" class="sbtn" aria-label="Search" @click="palette = true"><Icon name="search" :size="20" /></button>
      <span class="dot" :class="health.ok ? 'ok' : 'bad'" :title="health.title" role="status" :aria-label="health.ok ? 'agentnet is up' : 'agentnet is not answering'" />
    </header>
    <BannerStack v-if="!em.embed" />
    <div class="body">
      <OfflineBar v-if="!em.embed && page !== 'home'" />
      <Transition name="pg" mode="out-in" @before-enter="shownPage = page"><component :is="current" :key="page" /></Transition>
    </div>
    <SidekickPane :side="em.embed ? 0 : folded ? 80 : 320" />
    <TrackAsks />
    <Transition name="sh">
      <div v-if="menu && !em.embed" class="more" role="dialog" aria-label="More pages">
        <div class="grab" aria-hidden="true" />
        <template v-for="g in GROUPS.slice(1)" :key="g.title">
          <h6>{{ g.title }}</h6>
          <a v-for="p in g.pages.filter((x) => !TABS.includes(x))" :key="p" :href="'#/' + p" :class="{ on: page === p }" @click="menu = false"><Icon :name="NAV[p][1]" :size="20" /> {{ NAV[p][0] }}</a>
          <a v-if="g.title === 'Setup'" href="#/settings" :class="{ on: page === 'settings' }" @click="menu = false"><Icon name="settings" :size="20" /> Settings</a>
        </template>
      </div>
    </Transition>
    <nav v-if="!em.embed" class="tabs" aria-label="Pages">
      <a v-for="p in TABS" :key="p" :href="'#/' + p" :class="{ on: page === p }" :aria-current="page === p ? 'page' : undefined" @click="menu = false"><Icon :name="NAV[p][1]" :size="20" /><span>{{ NAV[p][0] }}</span><i v-if="count(p)" class="cnt num">{{ count(p) }}</i></a>
      <button type="button" :class="{ on: menu || MORE.includes(page) }" :aria-expanded="menu" @click="menu = !menu"><Icon name="ellipsis" :size="20" /><span>More</span></button>
    </nav>
    <PairSheet />
    <NeedConnect />
    <CommandPalette v-if="!em.embed" :open="palette" :nav="NAV" @close="palette = false" />
    <Toast />
  </div>
</template>

<style scoped>
.shell{min-height:100dvh;display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto 1fr}
/* the Sidekick pane is the right column, top to bottom (components/works/SidekickPane.vue) */
.shell > :deep(.sk-col){grid-column:2;grid-row:1 / -1;min-height:0;height:100%}
.shell.fixed{height:100dvh;overflow:hidden}
.cnt{margin-left:auto;min-width:20px;padding:2px 6px;border-radius:999px;background:var(--ink);color:var(--bg);font:600 11px/16px var(--mono);font-style:normal;text-align:center}
.sbtn:focus-visible,.tabs a:focus-visible,.tabs button:focus-visible,.more a:focus-visible{outline:2px solid var(--on);outline-offset:1px}
.dot{width:10px;height:10px;border-radius:50%;flex:none;background:var(--bad)}
.dot.ok{background:var(--on)}
.bar,.tabs,.more{display:none}
.body{grid-column:1;grid-row:2;min-width:0;min-height:0;display:flex;flex-direction:column;width:100%;padding:16px 20px 16px 16px}
.embed .body{grid-row:1;padding:12px}
.body > :deep(*){min-height:0}
/* clip, not hidden: a hidden box still scrolls when focus lands on something past its edge (a split pane on its way in) */
.fixed .body{overflow:clip}
.fixed .body > :deep(.cd),.fixed .body > :deep(.wk),.fixed .body > :deep(.anv),.fixed .body > :deep(.wt),.fixed .body > :deep(.fp),.fixed .body > :deep(.hk),.fixed .body > :deep(.rp),.fixed .body > :deep(.st){flex:1}
.pg-enter-active,.pg-leave-active{transition:opacity .14s var(--ease)}
.pg-enter-from,.pg-leave-to{opacity:0}
.sh-enter-active,.sh-leave-active{transition:transform .3s cubic-bezier(.2,.8,.2,1),opacity .2s var(--ease)}
.sh-enter-from,.sh-leave-to{transform:translateY(100%);opacity:0}
/* The page box spans the whole window in both states and only its left inset makes room for the fixed sidebar, so the
   fold transition slides the old and new picture from the same origin. Folded, the Agents map also runs to the window's
   left edge under the floating icons, so nothing is cut beside them; its own fit and bottom strip keep clear (--bleed). */
@media (min-width:761px){
  .shell:not(.embed) > .body{padding-left:320px}
  .shell.folded:not(.embed) > .body{padding-left:80px}
  .shell.folded .body :deep(.fm),.shell.folded .body :deep(.o3){--bleed:80px;margin-left:-80px;border-color:transparent;border-left:0;border-top-left-radius:0;border-bottom-left-radius:0}
  /* the 2D canvas takes the page's own colour there: no edge runs under or beside the icons */
  .shell.folded .body :deep(.fm){--cv:var(--bg);background:var(--bg)}
  .folded .body :deep(.anv){overflow-clip-margin:80px !important}
}
/* phone: top bar + four bottom tabs, More is a half sheet with no backdrop */
@media (max-width:760px){
  .shell{grid-template-columns:minmax(0,1fr);grid-template-rows:auto 1fr auto}
  .shell.embed{grid-template-rows:1fr}
  .bar{display:flex;align-items:center;gap:12px;grid-column:1;grid-row:1;height:var(--bar-h);padding:0 16px;border-bottom:1px solid var(--line);background:var(--panel-2);position:sticky;top:0;z-index:50}
  .bar .skbar{margin-left:auto}
  .bar .sbtn{all:unset;box-sizing:border-box;cursor:pointer;display:grid;place-items:center;width:44px;height:44px;border-radius:10px;color:var(--ink)}
  .ptitle{margin:0;font:700 20px/1 var(--head,var(--body));color:var(--ink)}
  .body :deep(h1){display:none}
  .body{grid-column:1;grid-row:2;padding:12px}
  .tabs{display:grid;grid-template-columns:repeat(5,1fr);grid-column:1;grid-row:3;position:sticky;bottom:0;z-index:50;background:var(--panel-2);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom)}
  .tabs a,.tabs button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:56px;border:0;background:transparent;color:var(--muted);font:600 11px var(--body);text-decoration:none;cursor:pointer}
  .tabs .on{color:var(--ink)}
  .tabs a{position:relative}.tabs .cnt{position:absolute;top:6px;left:calc(50% + 6px);margin:0;min-width:16px;padding:0 4px;font-size:10px;line-height:16px}
  .more{display:flex;flex-direction:column;gap:2px;position:fixed;left:0;right:0;bottom:calc(56px + env(safe-area-inset-bottom));z-index:49;padding:8px 12px 12px;background:var(--panel);border:1px solid var(--line);border-radius:16px 16px 0 0;max-height:60dvh;overflow-y:auto}
  .more .grab{align-self:center;width:40px;height:5px;border-radius:3px;background:color-mix(in srgb,var(--ink) 28%,transparent);margin:4px 0 6px}
  .more h6{margin:12px 8px 4px;font:600 12px/1 var(--body);color:var(--muted)}
  .more a{display:flex;align-items:center;gap:12px;min-height:48px;padding:0 10px;border-radius:10px;color:var(--ink);font:500 15px var(--body);text-decoration:none}
  .more a.on{background:var(--track)}
}
@media (prefers-reduced-motion:reduce){.sh-enter-active,.sh-leave-active{transition:opacity .15s}.sh-enter-from,.sh-leave-to{transform:none}}
</style>
