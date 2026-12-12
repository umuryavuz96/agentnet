// The pure parts of the Browser tab (AGENT-1113 job 4 part B): which tabs are the agent's, the words of a step, the owner's input queue.
import type { OwnerEvent, Step, TabView } from "../../../../src/net/browser/watch";

type KeyLike = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "isComposing">;

export interface AgentTab extends TabView { browser: string }

/** The agent's open tabs, in every browser. An agent row's name is `name`; a tab names its agent the same way. */
export function tabsOf(agent: string, tabs: Readonly<Record<string, readonly TabView[]>>): AgentTab[] {
  return Object.entries(tabs).flatMap(([browser, list]) => list.filter((t) => t.agent === agent && !t.closed).map((t) => ({ ...t, browser })));
}
/** The browsers in which the agent is stopped. */
export function stoppedIn(agent: string, stopped: Readonly<Record<string, readonly string[]>>): string[] {
  return Object.entries(stopped).filter(([, list]) => list.includes(agent)).map(([b]) => b);
}

export const hostOf = (address: string) => { try { return new URL(address).host || address; } catch { return address; } };
/** An address without its scheme: what the address line shows. */
export const bare = (address: string) => address.replace(/^[a-z]+:\/\//, "");
const DID: Record<Step["did"], string> = { opened: "Opened", clicked: "Clicked", typed: "Typed", pressed: "Pressed a key", scrolled: "Scrolled" };
export const stepText = (s: Step) => DID[s.did] ?? s.did;

/** The owner's input on the picture, sent in batches (the route takes at most 100 events). Moves are kept only as the last one. */
export function inputQueue(send: (events: OwnerEvent[]) => Promise<unknown>, everyMs = 50) {
  let q: OwnerEvent[] = [], timer: ReturnType<typeof setTimeout> | undefined, busy = false;
  const flush = async () => {
    timer = undefined; if (busy || !q.length) return;
    busy = true; const batch = q.splice(0, 100);
    try { await send(batch); } catch { /* the hold ended: the sheet shows it from the tab's state */ } finally { busy = false; if (q.length) timer = setTimeout(() => void flush(), everyMs); }
  };
  return {
    push(e: OwnerEvent) {
      const last = q[q.length - 1];
      if (e.kind === "mouse" && e.action === "move" && last?.kind === "mouse" && last.action === "move") q[q.length - 1] = e; else q.push(e);
      timer ??= setTimeout(() => void flush(), everyMs);
    },
    pending: () => q.length,
  };
}

/** The place of a pointer on a page's picture drawn with `object-fit: contain` in `box`: x and y from 0 to 1, or null in the letterbox
 *  around it, or before the first picture came. `hold`: a mouse button is down, so a point outside the picture is held at its nearest
 *  edge (the release must reach the page). */
export function pointOn(box: { left: number; top: number; width: number; height: number }, natural: { width: number; height: number }, clientX: number, clientY: number, hold = false): { x: number; y: number } | null {
  if (!natural.width || !natural.height || !box.width || !box.height) return null;
  const s = Math.min(box.width / natural.width, box.height / natural.height), w = natural.width * s, h = natural.height * s;
  const x = (clientX - box.left - (box.width - w) / 2) / w, y = (clientY - box.top - (box.height - h) / 2) / h;
  if (hold) return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) }; // a held button: its move and release land at the edge
  return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x, y };
}

/** Cmd keys that edit the page: they go to it. Other Cmd shortcuts stay the app's (and the Mac's). */
const EDIT = new Set(["KeyA", "KeyZ", "KeyX", "KeyC", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]);
/** The owner's key as an input event, or null when the page gets none: Esc (it closes the sheet), a composition (its text comes when it
 *  ends), a paste (its text comes with the paste), an app shortcut, Cmd itself (its key comes with the key it holds). Modifiers: Alt 1, Control 2, Meta 4, Shift 8. The text only for a
 *  printed sign with no Control or Cmd; Enter needs none (the server gives Chrome its "\r"). */
export function keyEvent(e: KeyLike, action: "down" | "up"): OwnerEvent | null {
  if (e.isComposing || e.key === "Dead" || e.key === "Process" || e.key === "Unidentified" || e.key === "Escape" || e.key === "Meta") return null;
  if ((e.metaKey || e.ctrlKey) && e.code === "KeyV") return null;
  if (e.metaKey && !EDIT.has(e.code)) return null;
  const modifiers = (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const sign = [...e.key].length === 1 && e.key.length <= 4;
  return { kind: "key", action, key: e.key, ...(e.code ? { code: e.code } : {}), modifiers, ...(action === "down" && sign && !e.ctrlKey && !e.metaKey ? { text: e.key } : {}) };
}
/** A pasted text in parts the input route takes (at most 2000 signs each), never cut inside a sign. */
export function textParts(text: string, size = 2000): string[] {
  const signs = [...text], out: string[] = [];
  for (let i = 0; i < signs.length;) { let part = ""; while (i < signs.length && part.length + signs[i]!.length <= size) part += signs[i++]; out.push(part); }
  return out;
}
/** Text that reached the hidden key field with no key of its own (dictation, an emoji picker, autocorrect, a typed sign that the keyboard
 *  map does not hold): it goes to the page as text. A key that went as a key never gets here (its default is stopped); a composition sends
 *  its text when it ends. */
export function inputText(e: Pick<InputEvent, "inputType" | "data" | "isComposing">): string | null {
  return !e.isComposing && e.inputType === "insertText" && e.data ? e.data : null;
}
