// Watch, take over and stop (AGENT-1113 job 6, design.md section 2): the owner sees an agent's tab live, can take it over and give it
// back, and can stop an agent. The gate (gate.ts) makes one TabWatch per agent's tab on the gate's own session of that tab, so the agent
// never sees the owner's pictures or input. Pictures come from the browser itself (Chrome's screencast), only while somebody watches,
// and are never written to disk or to a log. Last steps come from the agent's calls only: never what it typed, never the page's text.
import { chmodSync, readFileSync, renameSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { logEvent } from "../../core/logger";
import { browsersDir } from "./store";
import { ACK_LIMIT_MS, castParams, Pace, sizeFor, type Size } from "./pace";
import type { Cdp } from "./types";

export type Did = "opened" | "clicked" | "typed" | "pressed" | "scrolled";
export interface Step { at: number; did: Did; address: string }
/** One agent's tab as the owner's routes and the `tab` frame answer it. */
export interface TabView { id: string; agent: string; address: string; held: "agent" | "owner"; watchers: number; steps: Step[]; closed?: true }
/** The owner's input while the owner holds a tab: `x` and `y` from 0 to 1 of the picture. */
export type OwnerEvent =
  | { kind: "mouse"; action: "down" | "up" | "move" | "wheel"; x: number; y: number; button?: "left" | "middle" | "right"; clicks?: number; dx?: number; dy?: number }
  | { kind: "key"; action: "down" | "up"; key: string; code?: string; text?: string; modifiers?: number }
  | { kind: "text"; text: string };

const STEPS_KEPT = 50, TYPED_JOIN_MS = 3000, QUIET_MS = 1000, QUIET_FAST_MS = 100, CAST_WAIT_MS = 200;
/** A viewer. `paced`: it calls `sent` when the frame left its queue, and Chrome gets the next frame only then. `size`: its picture box. */
interface Viewer { frame: (jpeg: Uint8Array, sent?: () => void) => void; end: () => void; paced: boolean; size: Size | null }
export interface WatchOptions { paced?: boolean; size?: Size | null }

// ---- the owner's keys, as Chrome's own keyboard sends them ----
// A key event needs its Windows key code, or Chrome does not do Backspace, Delete, Tab or the arrows; Enter needs the text "\r" to
// submit a form. On a Mac, Chrome edits a field through the system's editing commands, so a key from the protocol also names its command
// (deleteBackward, moveLeft, selectAll). Playwright's keyboard does the same (macEditingCommands). The owner's own computer may differ
// from the one Chrome runs on: on Linux or Windows, the Mac's Cmd is taken as Control.
const ALT = 1, CONTROL = 2, META = 4, SHIFT = 8;
const CODES: Record<string, number> = { Backspace: 8, Tab: 9, Enter: 13, NumpadEnter: 13, ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17, AltLeft: 18, AltRight: 18,
  Escape: 27, Space: 32, PageUp: 33, PageDown: 34, End: 35, Home: 36, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46, MetaLeft: 91, MetaRight: 92,
  Semicolon: 186, Equal: 187, Comma: 188, Minus: 189, Period: 190, Slash: 191, Backquote: 192, BracketLeft: 219, Backslash: 220, BracketRight: 221, Quote: 222, IntlBackslash: 226 };
const MAC_COMMANDS: Record<string, string[]> = {
  Backspace: ["deleteBackward"], "Shift+Backspace": ["deleteBackward"], Delete: ["deleteForward"], "Shift+Delete": ["deleteForward"],
  ArrowUp: ["moveUp"], ArrowDown: ["moveDown"], ArrowLeft: ["moveLeft"], ArrowRight: ["moveRight"],
  "Shift+ArrowUp": ["moveUpAndModifySelection"], "Shift+ArrowDown": ["moveDownAndModifySelection"], "Shift+ArrowLeft": ["moveLeftAndModifySelection"], "Shift+ArrowRight": ["moveRightAndModifySelection"],
  Home: ["scrollToBeginningOfDocument"], End: ["scrollToEndOfDocument"], PageUp: ["scrollPageUp"], PageDown: ["scrollPageDown"],
  "Shift+Home": ["moveToBeginningOfDocumentAndModifySelection"], "Shift+End": ["moveToEndOfDocumentAndModifySelection"],
  "Alt+Backspace": ["deleteWordBackward"], "Alt+Delete": ["deleteWordForward"], "Alt+ArrowLeft": ["moveWordLeft"], "Alt+ArrowRight": ["moveWordRight"],
  "Shift+Alt+ArrowLeft": ["moveWordLeftAndModifySelection"], "Shift+Alt+ArrowRight": ["moveWordRightAndModifySelection"],
  "Meta+Backspace": ["deleteToBeginningOfLine"], "Meta+ArrowUp": ["moveToBeginningOfDocument"], "Meta+ArrowDown": ["moveToEndOfDocument"],
  "Meta+ArrowLeft": ["moveToLeftEndOfLine"], "Meta+ArrowRight": ["moveToRightEndOfLine"],
  "Shift+Meta+ArrowLeft": ["moveToLeftEndOfLineAndModifySelection"], "Shift+Meta+ArrowRight": ["moveToRightEndOfLineAndModifySelection"],
  "Meta+KeyA": ["selectAll"], "Meta+KeyZ": ["undo"], "Shift+Meta+KeyZ": ["redo"], "Meta+KeyX": ["cut"], "Meta+KeyC": ["copy"],
};
/** The Windows key code of a key, from its place on the keyboard, else from its sign. 0 when none is known. */
export function keyCodeOf(code: string | undefined, key: string): number {
  if (code && CODES[code]) return CODES[code]!;
  const m = code && (/^Key([A-Z])$/.exec(code) ?? /^Digit(\d)$/.exec(code));
  if (m) return m[1]!.charCodeAt(0);
  const n = code && /^Numpad(\d)$/.exec(code); if (n) return 96 + Number(n[1]);
  const f = code && /^F(\d{1,2})$/.exec(code); if (f) return 111 + Number(f[1]);
  return /^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : CODES[key] ?? 0;
}
/** The parameters of Input.dispatchKeyEvent for one of the owner's keys. `mac`: Chrome runs on a Mac. */
export function keyParams(e: Extract<OwnerEvent, { kind: "key" }>, mac: boolean): Record<string, unknown> {
  let mods = e.modifiers ?? 0;
  if (!mac && mods & META) mods = (mods & ~META) | CONTROL;
  const code = e.code ?? "", enter = e.key === "Enter", shortcut = (mods & (CONTROL | META)) !== 0;
  const text = e.action === "down" && !shortcut ? (enter ? "\r" : e.text) : undefined;
  const name = [mods & SHIFT && "Shift", mods & CONTROL && "Control", mods & ALT && "Alt", mods & META && "Meta", code || e.key].filter(Boolean).join("+");
  const commands = mac && e.action === "down" ? MAC_COMMANDS[name] : undefined;
  return { type: e.action === "up" ? "keyUp" : text ? "keyDown" : "rawKeyDown", key: e.key, ...(code ? { code } : {}), windowsVirtualKeyCode: keyCodeOf(code, e.key), modifiers: mods,
    ...(text ? { text, unmodifiedText: text } : {}), ...(commands ? { commands } : {}) };
}
/** A call of the agent waits this long while the owner holds its tab. The owner's page gone (no picture open) this long: the tab goes back. */
const limits = { takeWaitMs: 60_000, handBackMs: 2 * 60_000 };
/** Tests: shorter times. */
export function configureWatch(o: Partial<typeof limits>): void { Object.assign(limits, o); }
export const HELD_SENTENCE = "the owner has control of this tab now. Try again later.";

/** Scheme, host and path of an address: never a query or a fragment, which can hold what somebody typed. "" for no web address. */
export function shortAddress(url: unknown): string {
  try { const u = new URL(String(url ?? "")); return /^https?:$/.test(u.protocol) ? `${u.protocol}//${u.host}${u.pathname}` : ""; } catch { return ""; }
}

/** What one call of the agent did, as a step, or null. Only the kind of the call: never its text. */
export function stepOf(method: string, p: Record<string, unknown>): { did: Did; address?: string } | null {
  switch (method) {
    case "Page.navigate": return { did: "opened", address: shortAddress(p.url) };
    case "Input.dispatchMouseEvent":
      if (p.type === "mousePressed" && Number(p.clickCount ?? 1) <= 1) return { did: "clicked" };
      return p.type === "mouseWheel" ? { did: "scrolled" } : null;
    case "Input.dispatchTouchEvent": return p.type === "touchStart" ? { did: "clicked" } : null;
    case "Input.insertText": case "Input.imeSetComposition": return { did: "typed" };
    case "Input.dispatchKeyEvent": {
      if (p.type !== "keyDown" && p.type !== "rawKeyDown" && p.type !== "char") return null;
      const t = typeof p.text === "string" ? p.text : "";
      if (p.type === "char") return null; // the keyDown before it is the step
      return t.length > 0 && !/^[\x00-\x1f\x7f]+$/.test(t) ? { did: "typed" } : { did: "pressed" };
    }
    default: return null;
  }
}

// ---- tab changes, for the panel stream ----
const tabFns = new Set<(browser: string, tab: TabView) => void>();
/** Every change of a tab: opened, landed, a step, a change of hands, closed. Returns the function that stops it. */
export function onTab(fn: (browser: string, tab: TabView) => void): () => void { tabFns.add(fn); return () => { tabFns.delete(fn); }; }
const tell = (browser: string, t: TabView) => { for (const f of tabFns) try { f(browser, t); } catch { /* one listener never stops the others */ } };

const tabs = new Map<string, Map<string, TabWatch>>();
/** The agents' tabs of a browser that runs now. */
export const tabsOf = (browser: string): TabWatch[] => [...(tabs.get(browser)?.values() ?? [])];
export const tabOf = (browser: string, id: string): TabWatch | null => tabs.get(browser)?.get(id) ?? null;

/** The owner's events on a page's session: keys, text, and mouse at places from 0 to 1 of the page. Stops when `alive` says no. */
export async function dispatchOwnerEvents(cdp: Cdp, session: string, events: OwnerEvent[], mac: boolean, alive: () => boolean): Promise<void> {
  let box: { w: number; h: number } | null = null;
  for (const e of events) {
    if (!alive()) return;
    if (e.kind === "text") { await cdp.send("Input.insertText", { text: e.text }, session); continue; }
    if (e.kind === "key") { await cdp.send("Input.dispatchKeyEvent", keyParams(e, mac), session); continue; }
    if (!box) { const m = await cdp.send("Page.getLayoutMetrics", {}, session); const v = (m.cssVisualViewport ?? m.layoutViewport) as { clientWidth: number; clientHeight: number }; box = { w: v.clientWidth, h: v.clientHeight }; }
    const x = e.x * box.w, y = e.y * box.h;
    const type = { down: "mousePressed", up: "mouseReleased", move: "mouseMoved", wheel: "mouseWheel" }[e.action];
    await cdp.send("Input.dispatchMouseEvent", { type, x, y, button: e.action === "move" || e.action === "wheel" ? "none" : (e.button ?? "left"),
      clickCount: e.action === "down" || e.action === "up" ? (e.clicks ?? 1) : 0, ...(e.action === "wheel" ? { deltaX: e.dx ?? 0, deltaY: e.dy ?? 0 } : {}) }, session);
  }
}

/** One agent's tab, on the gate's own session of it (`session`): pictures, last steps, the owner's hold. */
export class TabWatch {
  address = "";
  held: "agent" | "owner" = "agent";
  closed = false;
  private steps: Step[] = [];
  private viewers = new Set<Viewer>();
  private pace = new Pace();
  private castSize = "";
  private pending: { acks: Array<() => void>; timer: ReturnType<typeof setTimeout>; gen: number } | null = null;
  private casting: Promise<unknown> | null = null;
  /** A minimised window paints nothing, so the screencast is still: then a picture each second, sent only when it changed. */
  private quiet: ReturnType<typeof setInterval> | null = null;
  private lastFrame = 0;
  private lastSent = "";
  private lastStill = "";
  /** When the screencast last gave a frame, and whether the last capture brought none (then Chrome does not paint: no wait for a frame). */
  private castAt = 0;
  private castSilent = false;
  private shooting = false;
  private fastStills = 0;
  private back: { done: Promise<void>; go: () => void } | null = null;
  private handBackTimer: ReturnType<typeof setTimeout> | null = null;
  constructor(readonly browser: string, readonly id: string, readonly agent: string, private cdp: Cdp, private session: string) {
    let m = tabs.get(browser); if (!m) tabs.set(browser, (m = new Map()));
    m.set(id, this); this.changed();
  }

  view(): TabView { return { id: this.id, agent: this.agent, address: this.address, held: this.held, watchers: this.viewers.size, steps: this.steps.map((s) => ({ ...s })), ...(this.closed ? { closed: true as const } : {}) }; }
  private changed() { tell(this.browser, this.view()); }

  // ---- what the agent's calls and its tab say (gate.ts) ----
  /** One call of the agent: a step when it is one. The text of the call stays out. */
  step(method: string, p: Record<string, unknown>): void {
    const s = stepOf(method, p); if (!s) return;
    const at = Date.now(), last = this.steps.at(-1), address = s.address ?? this.address;
    if (last && last.did === s.did && (s.did === "typed" || s.did === "scrolled") && last.address === address && at - last.at < TYPED_JOIN_MS) { last.at = at; return; }
    this.steps.push({ at, did: s.did, address });
    if (this.steps.length > STEPS_KEPT) this.steps.shift();
    this.changed();
  }
  /** The tab's main frame landed on an address. */
  landed(url: unknown): void { const a = shortAddress(url); if (a === this.address) return; this.address = a; this.changed(); }

  // ---- pictures ----
  /** A frame of Chrome's screencast on the gate's session: acknowledged at once, given to each viewer, kept nowhere. */
  frame(p: Record<string, unknown>): void {
    this.castAt = Date.now(); this.castSilent = false;
    const sid = p.sessionId, ack = () => void this.cdp.send("Page.screencastFrameAck", { sessionId: sid }, this.session).catch(() => {});
    if (!(typeof p.data === "string" && this.send(p.data, ack))) ack();
  }
  /** Ack every frame that waits for its viewers. */
  private release() {
    const w = this.pending; if (!w) return;
    this.pending = null; clearTimeout(w.timer); for (const a of w.acks) a();
  }
  /** Gives the frame to each viewer. True when paced viewers hold the ack: Chrome makes the next frame when they took this one.
   *  Chrome has a few frames out at once. A frame that comes while an older one waits takes its place at the viewer, and the acks of
   *  both go together when the newest left: so Chrome makes frames at the rate the viewers take them, and each one is fresh. */
  private send(b64: string, ack: () => void): boolean {
    this.lastFrame = Date.now();
    if (!this.viewers.size || b64 === this.lastSent) return false;
    this.lastSent = b64;
    const jpeg = Buffer.from(b64, "base64"), t0 = Date.now(), paced = [...this.viewers].filter((v) => v.paced).length;
    if (!paced) { for (const v of this.viewers) v.frame(jpeg); return false; }
    let w = this.pending;
    if (!w) { w = this.pending = { acks: [], timer: setTimeout(() => this.release(), ACK_LIMIT_MS), gen: 0 }; (w.timer as { unref?: () => void }).unref?.(); }
    w.acks.push(ack); const gen = ++w.gen; let left = paced;
    const sent = () => {
      if (--left > 0) return;
      if (this.pace.drained(Date.now() - t0, Date.now()) !== null) this.recast(); // the time this frame needed to leave, kept or not
      if (this.pending === w && w.gen === gen) this.release(); // else a newer frame took its place: that one releases
    };
    for (const v of this.viewers) { if (v.paced) v.frame(jpeg, sent); else v.frame(jpeg); }
    return true;
  }
  private async still() {
    if (this.shooting || !this.viewers.size || Date.now() - this.lastFrame < QUIET_MS) return;
    this.shooting = true;
    const from = Date.now();
    try {
      const r = await this.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: this.pace.quality }, this.session);
      // A capture makes Chrome paint, so the screencast gives the same page too, in another size. That frame is the picture then: both
      // in turn looked like a change each time, and the picture shook between the two sizes.
      if (!this.castSilent) { const end = Date.now() + CAST_WAIT_MS; while (this.castAt < from && Date.now() < end) await Bun.sleep(10); this.castSilent = this.castAt < from; }
      if (typeof r.data === "string") {
        const moved = this.castSilent && r.data !== this.lastStill; this.lastStill = r.data;
        if (moved) this.send(r.data, () => {});
        this.fastStills = moved ? 30 : this.castSilent ? Math.max(0, this.fastStills - 1) : 0;
      }
    } catch { /* the tab ends; its close ends the viewers */ } finally { this.shooting = false; }
    this.again();
  }
  /** A page that moves with no screencast (a window Chrome does not paint): pictures follow each other fast while they change, slow when they do not. */
  private again() {
    if (!this.quiet || !this.fastStills) return;
    this.lastFrame = 0; // the next one is due now
    setTimeout(() => void this.still(), QUIET_FAST_MS).unref?.();
  }
  /** A viewer. The first starts the screencast, the last stops it: nobody watches, no pictures are made. Returns the end of this viewer. */
  watch(frame: (jpeg: Uint8Array, sent?: () => void) => void, end: () => void, o: WatchOptions = {}): () => void {
    if (this.closed) { end(); return () => {}; }
    const v: Viewer = { frame, end, paced: !!o.paced, size: o.size ?? null };
    this.viewers.add(v); this.noHandBack();
    if (this.viewers.size === 1) this.cast(true);
    else { if (this.lastSent) frame(Buffer.from(this.lastSent, "base64")); this.recast(); } // a still page sends no new frame: the new viewer gets the one the others see
    this.changed();
    return () => {
      if (!this.viewers.delete(v)) return;
      if (!this.viewers.size) { this.cast(false); this.release(); if (this.held === "owner") this.handBackLater(); } else this.recast();
      this.changed();
    };
  }
  private cast(on: boolean) {
    if (on && !this.quiet) { this.lastFrame = 0; this.lastSent = ""; this.lastStill = ""; this.castAt = 0; this.castSilent = false; this.fastStills = 0; this.pace.reset(); this.castSize = ""; this.quiet = setInterval(() => void this.still(), QUIET_MS); (this.quiet as { unref?: () => void }).unref?.(); }
    if (!on && this.quiet) { clearInterval(this.quiet); this.quiet = null; }
    const size = sizeFor([...this.viewers].map((v) => v.size)), key = on ? `${this.pace.quality} ${size.w} ${size.h}` : "";
    this.castSize = key;
    const prev = this.casting ?? Promise.resolve();
    // Focus emulation: a window that is minimised, or in a hidden app, is "hidden" to its page and paints about twice a second (measured: 2.2 fps).
    // With it on, the page paints as for a window in front. Only while somebody watches: the agent's page sees no change otherwise.
    this.casting = prev.then(async () => {
      if (on) { await this.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, this.session).catch(() => {}); await this.cdp.send("Page.startScreencast", castParams(this.pace.quality, size), this.session); }
      else { await this.cdp.send("Page.stopScreencast", {}, this.session); await this.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false }, this.session).catch(() => {}); }
    }).catch((e) => logEvent("warn", "browser picture not " + (on ? "started" : "stopped"), { browser: this.browser, error: (e as Error).name }));
  }
  /** The quality or the viewers' size changed: Chrome gets the new parameters (Chrome keeps the first parameters of a started screencast: stop, then start; measured). */
  private recast() {
    if (!this.quiet || this.closed) return;
    const size = sizeFor([...this.viewers].map((v) => v.size));
    if (`${this.pace.quality} ${size.w} ${size.h}` === this.castSize) return;
    this.castSize = `${this.pace.quality} ${size.w} ${size.h}`;
    const prev = this.casting ?? Promise.resolve();
    this.casting = prev.then(async () => { await this.cdp.send("Page.stopScreencast", {}, this.session); await this.cdp.send("Page.startScreencast", castParams(this.pace.quality, size), this.session); }).catch(() => {});
  }

  // ---- take over ----
  take(): void {
    if (this.closed || this.held === "owner") return;
    let go = () => {}; const done = new Promise<void>((r) => { go = r; });
    this.back = { done, go }; this.held = "owner";
    if (!this.viewers.size) this.handBackLater();
    logEvent("info", "browser tab taken over", { browser: this.browser, agent: this.agent });
    this.changed();
  }
  handBack(): void {
    if (this.held === "agent") return;
    this.noHandBack();
    this.held = "agent"; const b = this.back; this.back = null; b?.go();
    logEvent("info", "browser tab handed back", { browser: this.browser, agent: this.agent });
    if (!this.closed) this.changed();
  }
  /** With no picture open, the owner's page is gone: the tab goes back by itself, so the agent never waits for ever. */
  private handBackLater() {
    this.noHandBack();
    this.handBackTimer = setTimeout(() => { this.handBackTimer = null; if (!this.viewers.size) this.handBack(); }, limits.handBackMs);
    (this.handBackTimer as { unref?: () => void }).unref?.();
  }
  private noHandBack() { if (this.handBackTimer) clearTimeout(this.handBackTimer); this.handBackTimer = null; }
  /** null while the agent holds the tab. Else the wait of one call: it ends at hand back, or fails with a plain sentence after the time. */
  wait(): Promise<void> | null {
    const b = this.back; if (!b) return null;
    return new Promise<void>((ok, no) => {
      const t = setTimeout(() => no(new Error(HELD_SENTENCE)), limits.takeWaitMs);
      void b.done.then(() => { clearTimeout(t); ok(); });
    });
  }
  /** The owner's clicks and keys, sent on the gate's session: they reach the page only. Nothing of them is kept or logged. */
  async input(events: OwnerEvent[]): Promise<void> {
    await dispatchOwnerEvents(this.cdp, this.session, events, process.platform === "darwin", () => this.held === "owner" && !this.closed);
  }

  /** The tab closed, or its agent was stopped: pictures end, waiting calls go on (and fail at Chrome), the owner's routes forget it. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const v of [...this.viewers]) { this.viewers.delete(v); try { v.end(); } catch { /* gone */ } }
    if (this.quiet) { clearInterval(this.quiet); this.quiet = null; }
    this.release();
    this.handBack();
    tabs.get(this.browser)?.delete(this.id);
    this.changed();
  }
}

/** The owner's input from a request body, checked; null when it is not one. The values are never echoed back or logged. */
export function ownerEvents(body: unknown): OwnerEvent[] | null {
  const list = (body as { events?: unknown } | null)?.events;
  if (!Array.isArray(list) || list.length === 0 || list.length > 100) return null;
  const str = (v: unknown, max: number) => typeof v === "string" && v.length > 0 && v.length <= max;
  const unit = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
  const num = (v: unknown) => v === undefined || (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 10_000);
  const out: OwnerEvent[] = [];
  for (const e of list as Record<string, unknown>[]) {
    if (!e || typeof e !== "object") return null;
    if (e.kind === "text" && str(e.text, 2000)) out.push({ kind: "text", text: e.text as string });
    else if (e.kind === "key" && (e.action === "down" || e.action === "up") && str(e.key, 32) && (e.code === undefined || str(e.code, 32)) && (e.text === undefined || str(e.text, 4))
      && (e.modifiers === undefined || (Number.isInteger(e.modifiers) && (e.modifiers as number) >= 0 && (e.modifiers as number) <= 15)))
      out.push({ kind: "key", action: e.action, key: e.key as string, ...(e.code ? { code: e.code as string } : {}), ...(e.text ? { text: e.text as string } : {}), ...(e.modifiers !== undefined ? { modifiers: e.modifiers as number } : {}) });
    else if (e.kind === "mouse" && ["down", "up", "move", "wheel"].includes(e.action as string) && unit(e.x) && unit(e.y) && num(e.dx) && num(e.dy)
      && (e.button === undefined || ["left", "middle", "right"].includes(e.button as string)) && (e.clicks === undefined || (Number.isInteger(e.clicks) && (e.clicks as number) >= 1 && (e.clicks as number) <= 3)))
      out.push({ kind: "mouse", action: e.action as "down", x: e.x as number, y: e.y as number, ...(e.button ? { button: e.button as "left" } : {}), ...(e.clicks ? { clicks: e.clicks as number } : {}), ...(e.dx !== undefined ? { dx: e.dx as number } : {}), ...(e.dy !== undefined ? { dy: e.dy as number } : {}) });
    else return null;
  }
  return out;
}

/** The live picture as one answer: `multipart/x-mixed-replace`, one JPEG part per frame, so an `<img src>` shows it. A slow reader
 *  skips frames instead of piling them up, but never the newest: a frame it has no room for waits in one place (a newer one takes it)
 *  and goes when the reader reads again, so a page that then stands still shows its last picture. It ends when the tab ends or the
 *  reader goes. Each part ends with the next boundary and the next part's headers at once: a browser shows a part only when the next
 *  part's headers are complete (measured in Chrome 159: the boundary alone shows nothing), and a still page
 *  sends no next frame. */
export function pictureResponse(tab: Pick<TabWatch, "watch">, signal: AbortSignal, size: Size | null = null): Response {
  // The reader's queue holds one part. `inflight` is the part the reader has not taken yet: when the reader asks for more (pull), the
  // part before has left, and that tells the tab (`sent`) so Chrome makes the next frame, not before.
  let stop = () => {}, waiting: { jpeg: Uint8Array; sent?: () => void } | null = null, inflight: (() => void) | undefined;
  const enc = new TextEncoder(), next = enc.encode("\r\n--frame\r\ncontent-type: image/jpeg\r\n\r\n"); // no content-length: not known ahead
  const part = (jpeg: Uint8Array) => { const out = new Uint8Array(jpeg.length + next.length); out.set(jpeg); out.set(next, jpeg.length); return out; };
  const body = new ReadableStream<Uint8Array>({
    start(ctl) {
      let open = true;
      ctl.enqueue(enc.encode("--frame\r\ncontent-type: image/jpeg\r\n\r\n"));
      const end = () => { if (!open) return; open = false; waiting = null; inflight = undefined; stop(); try { ctl.close(); } catch { /* closed */ } };
      stop = tab.watch((jpeg, sent) => {
        if (!open) return;
        if ((ctl.desiredSize ?? 1) <= 0) { waiting = { jpeg, sent }; return; }
        waiting = null; inflight = sent; ctl.enqueue(part(jpeg));
      }, end, { paced: true, size });
      signal.addEventListener("abort", end, { once: true });
    },
    pull(ctl) {
      const done = inflight; inflight = undefined; done?.();
      if (waiting) { const w = waiting; waiting = null; inflight = w.sent; ctl.enqueue(part(w.jpeg)); }
    },
    cancel() { waiting = null; inflight = undefined; stop(); },
  }, { highWaterMark: 1 });
  return new Response(body, { headers: { "content-type": "multipart/x-mixed-replace; boundary=frame", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}

// ---- stopped agents: kept in a file, so a stop holds after a restart of agentnet until the owner allows the agent again ----
const stoppedFile = () => join(browsersDir(), ".stopped.json");
/** Keys `<agent> <browser>`; `*` for every browser. */
export function loadStopped(): Set<string> {
  try { const j: unknown = JSON.parse(readFileSync(stoppedFile(), "utf8")); return new Set(Array.isArray(j) ? j.filter((x): x is string => typeof x === "string") : []); } catch { return new Set(); }
}
export function saveStopped(keys: Set<string>): void {
  mkdirSync(browsersDir(), { recursive: true, mode: 0o700 });
  const f = stoppedFile(), tmp = f + ".tmp";
  writeFileSync(tmp, JSON.stringify([...keys].sort()) + "\n", { mode: 0o600 }); chmodSync(tmp, 0o600);
  renameSync(tmp, f);
}

/** What the owner's routes need of the gate (gate.ts gives it). The last gate made is the one that answers. */
export interface GateControl {
  stopAgent(agent: string, browser?: string): void;
  allowAgent(agent: string, browser?: string): void;
  stopped(browser: string): string[];
  forget(browser: string): void;
}
let control: GateControl | null = null;
export function useGateControl(c: GateControl | null, only?: GateControl): void { if (c || control === only) control = c; }
export const gateControl = (): GateControl | null => control;
