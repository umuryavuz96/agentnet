// The split view's rules as pure functions (agentnet-mac Sources/Chat/Header/ChatSplit.swift SplitLayout,
// Shell/AccountScreen.swift). A chat is either off the screen, beside the Agents page, or covering the page.
import { INSPECTOR, SIZE, SPLIT, canSplit, inspectorFits, splitWidth } from "../shell/layout";

export type SplitMode = "page" | "both" | "pane";

/** Keyboard step on the divider. */
export const STEP = 16;

/** The width the split may use: the content row without the part under the folded icons (ChatSplit.swift `room`). */
export function splitRoom(content: number, folded: boolean, compact: boolean): number {
  return content - (folded ? (compact ? SIZE.iconRail : SIZE.iconZone) : 0);
}

/** What the inspector takes from the split's room: its panel and the gap. */
export const INSPECTOR_ROOM = INSPECTOR.width + SIZE.gap;

/** The inspector stays beside a split when the content is roomy and the split still fits next to it
 *  (AccountScreen.swift:33 and `canSplit`); a window too narrow for both keeps the chat and no inspector. */
export const inspectorBesideSplit = (content: number, room: number) => inspectorFits(content) && canSplit(room - INSPECTOR_ROOM);

const INSPECTOR_DEFAULT = 440; // ui/panelResize.ts DEFAULT_W

/** What the Agents page's details panel takes from the split's room: its 440 and the gap to the window's edge. */
export const DETAILS_ROOM = 452;

/** The details panel opens as the split's pane where it fits: beside the page, or right of the chat where the page,
 *  the chat and the panel all keep their minimum. Else it floats over the page (a phone: a bottom sheet). */
export const detailsDock = (room: number, chat: boolean) =>
  chat ? canSplit(room - DETAILS_ROOM) : room - DETAILS_ROOM >= SPLIT.pageMin;

/** The widest a docked panel may be dragged: the page, and an open chat, keep their minimum beside it. */
export const detailsMax = (room: number, chat: boolean) =>
  room - (chat ? SPLIT.min + SPLIT.divider + SPLIT.pageMin : SPLIT.pageMin) - (DETAILS_ROOM - INSPECTOR_DEFAULT);

/** The Sidekick pane is the shell's right column where a chat's minimum stays beside it, else it floats over the right
 *  side. It takes its width first: the Agents page splits what is left (details floats, then the chat covers the page). */
export const SIDEKICK_MIN = SPLIT.min;
export const sidekickDocks = (room: number) => room - SIDEKICK_MIN >= SPLIT.min;
/** The widest it may be dragged: beside an open chat the page and the chat keep their minimum, else the page does. */
export const sidekickMax = (room: number, chat: boolean) => Math.max(SIDEKICK_MIN, room - (chat ? SPLIT.pageMin + SPLIT.divider + SPLIT.min : SPLIT.pageMin));

/** `page`: no chat. `both`: the chat beside the Agents page. `pane`: the chat covers the page. */
export function splitMode(chat: { beside: boolean } | null, onAgents: boolean, room: number): SplitMode {
  if (!chat) return "page";
  return chat.beside && onAgents && canSplit(room) ? "both" : "pane";
}

/** What a change sends away, from what is on screen (`shown`) to what is asked (`next`): the chat's pane, when it
 *  closes beside the page, and a docked details panel. Each stays as it is until its way out has run (split.css);
 *  what comes in is on screen at once and comes in by itself. Every other change is at once. */
export const leaves = (shown: { mode: SplitMode; details: string | null; docked: boolean }, next: { mode: SplitMode; details: string | null; docked: boolean }) =>
  ({ pane: shown.mode === "both" && next.mode === "page", panel: shown.docked && next.docked && !!shown.details && !next.details });

/** Full chat (true) or beside the page (false), where both are possible; else undefined and there is no switch. */
export const fullOf = (chat: { beside: boolean } | null, onAgents: boolean, room: number): boolean | undefined =>
  chat && onAgents && canSplit(room) ? !chat.beside : undefined;

/** A switch between full and beside slides; a window that got too narrow for both changes at once. */
export const fullSlides = (from: boolean | undefined, to: boolean | undefined) => from !== undefined && to !== undefined && from !== to;

/** ⌘⇧F switches between full and beside (⌃⌘F is macOS full screen); Esc leaves full. */
export function fullKey(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, full: boolean): boolean {
  if (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey) return e.code === "KeyF";
  return full && e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
}

/** The pane's width beside a page: layout.splitWidth in the room left after the divider (ChatSplit.swift pane). */
export const paneWidth = (want: number, room: number) => splitWidth(want, room - SPLIT.divider);

/** The pane's width while the divider is dragged: it grows as the pointer goes left. */
export const dragWidth = (startWidth: number, startX: number, x: number, room: number) => paneWidth(startWidth + startX - x, room);

/** The width after a key on the divider, or null for a key it does not use. */
export function keyWidth(key: string, width: number, room: number): number | null {
  if (key === "ArrowLeft") return paneWidth(width + STEP, room);
  if (key === "ArrowRight") return paneWidth(width - STEP, room);
  if (key === "Home") return SPLIT.pane;
  return null;
}
