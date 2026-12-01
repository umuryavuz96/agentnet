// What the desktop app's menu events do on these screens (oldDesktop.ts wires them up).
import type { MenuEvent } from "./next/desktop";
import { PAGES, type Page } from "./router";

/** What a menu event touches. */
export interface OldMenuTarget {
  go(page: Page): void;
  toggleSide(): void;
  openPalette(): void;
  /** whom Stop Agent stops: the agent of the chat shown last */
  agent(): string | null;
  stop(agent: string): void;
  checkUpdates(): void;
  addServer(): void;
}

export function oldMenuEvent(e: MenuEvent, t: OldMenuTarget) {
  switch (e.type) {
    case "page": if (PAGES.includes(e.page)) t.go(e.page); break;
    case "settings": t.go("settings"); break;
    case "sidebar": t.toggleSide(); break;
    case "quick-open": t.openPalette(); break;
    case "check-updates": t.go("settings"); t.checkUpdates(); break;
    case "add-server": t.addServer(); break;
    case "stop-agent": { const agent = t.agent(); if (agent) t.stop(agent); break; }
  }
}
