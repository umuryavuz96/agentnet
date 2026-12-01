// The shell's layout rules as pure functions (agentnet-mac Sources/Shell/Views.swift ShellLayout, AccountScreen.swift,
// Header/ChatSplit.swift SplitLayout). Sizes come from AN.Size and AN.Space; tests hold them to the Swift values.
export const SIZE = { side: 296, iconRail: 76, iconZone: 64, compact: 1100, windowInset: 8, pageLead: 16, pageSides: 20, pageBottom: 16, toolbar: 60, gap: 16 } as const;
export const INSPECTOR = { width: 340, pageKeeps: 560 } as const;
export const SPLIT = { pane: 640, min: 440, max: 1200, pageMin: 360, divider: 1 } as const;

/** Under or at 1100 wide the sidebar is always the icon rail, with no way to grow it (Views.swift:26). */
export const isCompact = (windowWidth: number) => windowWidth <= SIZE.compact;
export const isFolded = (compact: boolean, collapsed: boolean) => compact || collapsed;

/** Where page content starts from the window's left edge: after the icon zone (64, or 76 compact), or after the panel. */
export function pageStart(folded: boolean, compact: boolean): number {
  return folded ? (compact ? SIZE.iconRail : SIZE.iconZone) + SIZE.pageLead : SIZE.side + SIZE.windowInset + SIZE.pageLead;
}

/** The inspector shows only when the page keeps 560 beside the 340 panel and the gap (AccountScreen.swift roomy). */
export const inspectorFits = (contentWidth: number) => contentWidth >= INSPECTOR.pageKeeps + INSPECTOR.width + SIZE.gap;

/** The chat pane's width beside a page: the owner's width kept between 440 and 1200, and the page keeps 360. */
export function splitWidth(want: number, contentWidth: number): number {
  const most = Math.min(SPLIT.max, contentWidth - SPLIT.pageMin);
  return Math.max(SPLIT.min, Math.min(most, Math.round(want)));
}
/** The split needs room for both minimums; else the chat covers the page. */
export const canSplit = (contentWidth: number) => contentWidth >= SPLIT.min + SPLIT.divider + SPLIT.pageMin; // ChatSplit.swift:13 minWidth
