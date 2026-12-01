// Which agent ⌘. stops (App.swift:166-185): a chat window's own agent; in the main window the agent in the inspector,
// else the chat last shown. Pure, so it is unit tested.
export function stopTarget(t: { window: string | null; inspected: string | null; chat: string | null; last: string | null }): string | null {
  return t.window ?? t.inspected ?? t.chat ?? t.last;
}
export const isStopKey = (e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean }) =>
  e.key === "." && !!(e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !e.repeat;
