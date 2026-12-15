// Pace of the live picture (AGENT-1238). Chrome makes a frame only after the one before it was acked, and its jpeg quality and size
// are set by the caller. So the stream follows the reader: a frame is acked when each viewer took the one before, the quality goes
// down when frames take too long to leave the server and up when they leave fast, and the size follows the viewer's picture box.
export const QUALITIES = [70, 55, 40, 30, 20] as const;
/** Largest picture Chrome makes, and the least one a viewer can ask for. */
export const MAX_SIZE = { w: 1600, h: 1000 }, MIN_SIZE = { w: 320, h: 200 };
/** A frame that leaves in more than SLOW_MS holds the rate under about 35 fps: the quality goes down. Under FAST_MS it goes up. */
export const SLOW_MS = 28, FAST_MS = 8, HOLD_MS = 2000;
/** After this the frame is acked anyway: one viewer that never reads (a dead socket) does not stall the others. */
export const ACK_LIMIT_MS = 250;

export interface Size { w: number; h: number }

/** A viewer's size from its query (pixels of its picture box), or null. Clamped to what Chrome may make; rounded up to 32 so a small resize does not restart the stream. */
export function sizeFrom(w: unknown, h: unknown): Size | null {
  const a = Number(w), b = Number(h);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return null;
  const up = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.ceil(v / 32) * 32));
  return { w: up(a, MIN_SIZE.w, MAX_SIZE.w), h: up(b, MIN_SIZE.h, MAX_SIZE.h) };
}
/** The one size for all viewers of a tab: the biggest asked; the full size when one asked nothing. */
export function sizeFor(viewers: Array<Size | null>): Size {
  if (!viewers.length || viewers.some((v) => !v)) return { ...MAX_SIZE };
  return { w: Math.max(...viewers.map((v) => v!.w)), h: Math.max(...viewers.map((v) => v!.h)) };
}
/** The parameters of Page.startScreencast. */
export function castParams(quality: number, size: Size): Record<string, unknown> {
  return { format: "jpeg", quality, maxWidth: size.w, maxHeight: size.h, everyNthFrame: 1 };
}

/** Quality from the time a frame needs to leave the server. */
export class Pace {
  private i = 0;
  private ms: number | null = null;
  private changedAt = -Infinity;
  get quality(): number { return QUALITIES[this.i]!; }
  /** One frame left the server `ms` after it was made. Returns the new quality when it changed, else null. */
  drained(ms: number, now: number): number | null {
    this.ms = this.ms === null ? ms : this.ms * 0.7 + ms * 0.3;
    if (now - this.changedAt < HOLD_MS) return null;
    let i = this.i;
    if (this.ms > SLOW_MS && i < QUALITIES.length - 1) i++;
    else if (this.ms < FAST_MS && i > 0) i--;
    if (i === this.i) return null;
    this.i = i; this.changedAt = now; this.ms = null; // measure again at the new quality
    return this.quality;
  }
  /** A new set of viewers: start again at the best quality. */
  reset(): void { this.i = 0; this.ms = null; this.changedAt = -Infinity; }
}
