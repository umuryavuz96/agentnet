// The composer's rules without any view (agentnet-mac Sources/Chat/Composer/ComposerKeys.swift and ComposerView.swift):
// what a key does, when a send stops the turn first, and the words in the box and on Send. Pure.
import type { ChatPrefs } from "../../chatPrefs";

export type Mode = "you" | "message";
export const KINDS = ["info", "task", "question"] as const;
export type Kind = (typeof KINDS)[number];

export interface Turn { working: boolean; isRoot: boolean; mode: Mode }

/** Return, Up and Down in the box. `browsing`: the box shows an earlier prompt. "send-now" stops the turn first. */
export function keyAction(
  e: { key: string; shiftKey?: boolean; altKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; isComposing?: boolean },
  s: { sendKey: ChatPrefs["sendKey"]; caretAtStart: boolean; caretAtEnd: boolean; empty: boolean; browsing: boolean },
): "send" | "send-now" | "older" | "newer" | null {
  if (e.isComposing) return null;
  const command = !!(e.metaKey || e.ctrlKey), plain = !e.shiftKey && !e.altKey;
  if (e.key === "Enter") {
    if (command) return s.sendKey === "enter" ? "send-now" : "send";
    return s.sendKey === "enter" && plain ? "send" : null;
  }
  if (e.key === "ArrowUp") return plain && !command && s.caretAtStart && (s.browsing || s.empty) ? "older" : null;
  if (e.key === "ArrowDown") return plain && !command && s.caretAtEnd && s.browsing ? "newer" : null;
  return null;
}

/** Whether this send stops the running turn first: the owner's "Interrupt" setting, or ⌘Return while Return queues.
 *  Never for root, never for a message. */
export const cutsTurn = (t: Turn, busy: ChatPrefs["busy"], now: boolean): boolean =>
  t.working && !t.isRoot && t.mode === "you" && (busy === "interrupt" || now);

/** Walk the earlier prompts: `at` -1 is the draft. null: nothing further that way. */
export function recall(history: readonly string[], at: number, draft: string, older: boolean): { at: number; text: string } | null {
  const next = older ? at + 1 : at - 1;
  if (next >= history.length || next < -1 || (!older && at < 0)) return null;
  return { at: next, text: next < 0 ? draft : history[next]! };
}

export function placeholder(off: string | null, mode: Mode, agent: string, t: Turn, busy: ChatPrefs["busy"]): string {
  if (off) return off;
  if (mode === "message") return `Message ${agent} as root`;
  return cutsTurn(t, busy, false) ? `Message ${agent} (stops the turn first)` : `Message ${agent} as you`;
}

/** Why the box cannot send, or null (ComposerView.swift offLine). */
export const offLine = (agent: string, gone: boolean): string | null => (gone ? `${agent} is closed` : null);

export function sendTitle(mode: Mode, kind: Kind, sendKey: ChatPrefs["sendKey"], saving: boolean): string {
  if (saving) return "Saving the picture";
  const key = sendKey === "enter" ? "Return" : "⌘Return";
  return mode === "you" ? `Send it as you (${key})` : `Send as a ${kind} message from root (${key})`;
}

/** Whether the hint "Return queues, ⌘Return sends now" applies. */
export const showsQueueHint = (t: Turn, sendKey: ChatPrefs["sendKey"], busy: ChatPrefs["busy"]): boolean =>
  t.working && !t.isRoot && t.mode === "you" && sendKey === "enter" && busy !== "interrupt";

/** The route takes 8 kB of text. */
export const LIMIT = 8 * 1024;
/** The byte count, shown only near the limit; 0 hides it. */
export function byteCount(text: string): number {
  return text.length * 3 < LIMIT * 0.75 ? 0 : new TextEncoder().encode(text).length;
}
export const PIC_MAX = 10 * 1024 * 1024, PICS_MAX = 6;
