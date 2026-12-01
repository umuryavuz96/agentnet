// Page to component, one file per page so parallel builders never touch the same file. Loaded on first visit.
import { defineAsyncComponent, type Component } from "vue";
import type { Page } from "../../router";
export const PAGE_VIEWS: Record<Page, Component> = {
  agents: defineAsyncComponent(() => import("./AgentsPage.vue")),
  asks: defineAsyncComponent(() => import("./AsksPage.vue")),
  usage: defineAsyncComponent(() => import("./UsagePage.vue")),
  scores: defineAsyncComponent(() => import("./ScoresPage.vue")),
  trails: defineAsyncComponent(() => import("./TrailsPage.vue")),
  lines: defineAsyncComponent(() => import("./LinesPage.vue")),
  search: defineAsyncComponent(() => import("./SearchPage.vue")),
  activity: defineAsyncComponent(() => import("./ActivityPage.vue")),
  hooks: defineAsyncComponent(() => import("./HooksPage.vue")),
  routing: defineAsyncComponent(() => import("./RoutingPage.vue")),
  brains: defineAsyncComponent(() => import("./BrainsPage.vue")),
  evals: defineAsyncComponent(() => import("./EvalsPage.vue")),
  settings: defineAsyncComponent(() => import("./SettingsPage.vue")),
};
