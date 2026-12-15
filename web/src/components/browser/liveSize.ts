// When the live picture asks the server for a size (AGENT-1238). Pure rule, no DOM: LivePicture feeds it the box size on each
// ResizeObserver read. The first stream starts only when the box stops changing (SETTLE_MS without a new size). A later size that
// differs by more than THRESHOLD in width or height from the one sent restarts the stream after DEBOUNCE_MS without change.
export interface Box { w: number; h: number }
export const SETTLE_MS = 100, DEBOUNCE_MS = 300, THRESHOLD = 0.1;

/** The request size in device pixels for a box in CSS pixels; null when the box is empty. */
export function requestSize(w: number, h: number, dpr: number): Box | null {
  if (!(w > 0) || !(h > 0)) return null;
  const d = dpr > 0 ? dpr : 1;
  return { w: Math.round(w * d), h: Math.round(h * d) };
}
/** True when `now` is more than THRESHOLD away from `sent` in either side. */
export function farFrom(sent: Box, now: Box): boolean {
  return Math.abs(now.w - sent.w) > sent.w * THRESHOLD || Math.abs(now.h - sent.h) > sent.h * THRESHOLD;
}

export interface Timers { set(fn: () => void, ms: number): unknown; clear(t: unknown): void }
/** Returns `read(box)`: call it on each observer read; `send(box)` is called to start or restart the stream. */
export function sizeRule(send: (b: Box) => void, timers: Timers): { read(b: Box | null): void; stop(): void } {
  let sent: Box | null = null, last: Box | null = null, timer: unknown = null;
  const clear = () => { if (timer !== null) { timers.clear(timer); timer = null; } };
  return {
    read(b) {
      if (!b) { clear(); last = null; return; }
      if (last && last.w === b.w && last.h === b.h) return; // same read again: the timer already runs or fired
      last = b; clear();
      if (sent && !farFrom(sent, b)) return;
      timer = timers.set(() => { timer = null; sent = b; send(b); }, sent ? DEBOUNCE_MS : SETTLE_MS);
    },
    stop() { clear(); },
  };
}
