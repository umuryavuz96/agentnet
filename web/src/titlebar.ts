// Marks a page of the Mac app: ui/titlebar.css then keeps room for the window buttons, also without the Window Controls
// Overlay (an installed app older than titleBarOverlay serves this same web build). The entry reads the preload's flag
// itself: next/desktop.ts would pull the whole app into the entry chunk.
type Flag = { platform: string };

export function markWindowButtons(
  root: HTMLElement = document.documentElement,
  app: Flag | undefined = (globalThis as { agentnetDesktop?: Flag }).agentnetDesktop,
) {
  if (app?.platform === "darwin") root.classList.add("mac-app");
}
