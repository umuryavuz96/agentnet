// The reading pane's width beside a list (agentnet-mac: AsksScreen.swift:103 and the other pages' `.frame(width:)`):
// a share k of the page, never under min or over max.
export interface PaneSpec { max: number; min: number; share: number }
export const PANE = {
  asks: { max: 560, min: 300, share: 0.36 },
  activity: { max: 520, min: 340, share: 0.32 },
  search: { max: 560, min: 360, share: 0.36 },
  lines: { max: 560, min: 380, share: 0.38 },
  brains: { max: 420, min: 340, share: 0.32 },
} as const satisfies Record<string, PaneSpec>;
export const paneWidth = (width: number, s: PaneSpec) => Math.round(Math.min(s.max, Math.max(s.min, width * s.share)));
