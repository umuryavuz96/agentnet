// The dotted globe behind every agent mark (canvas mac.css ".mark.g"): dots on eight rings in the agent's hue, drawn on a
// canvas. Motion is the state: stopped is grey and still, idle is dimmer and turns once in 30 s, running turns once in 8 s,
// breathes, rocks its axis and sweeps a band of light down the rings. No DOM here: a worker runs it (globe.worker.ts), so
// a map full of agents costs the page's main thread nothing per frame; without a canvas worker the page runs it itself.
export type GlobeState = "stopped" | "idle" | "running";
export interface GlobeLook { hue: number; state: GlobeState; light: boolean; seed: number }

// ring top (share of the mark), ring radius (share of the mark), dots on it; each ring starts .29 of a turn after the one above
export const RINGS = [[0.0586, 0.0878, 3], [0.1258, 0.25, 8], [0.25, 0.3742, 12], [0.4122, 0.4414, 14], [0.5878, 0.4414, 14], [0.75, 0.3742, 12], [0.8742, 0.25, 8], [0.9414, 0.0878, 3]] as const;
export const DOT = 0.09; // dot diameter (share of the mark)
const LOW = 5; // the first ring of the lower, deeper coloured three
export const TURN = { idle: 30, running: 8 }; // seconds per turn
// a spin's first half in steps of 5 %: width, height, opacity; the second half mirrors it
const SX = [1, 0.95, 0.812, 0.613, 0.39, 0.181, 0.308, 0.389, 0.431, 0.446, 0.45];
const SY = [1, 0.987, 0.947, 0.887, 0.81, 0.725, 0.64, 0.563, 0.503, 0.463, 0.45];
const OP = [1, 0.96, 0.86, 0.72, 0.55, 0.38, 0.25, 0.15, 0.1, 0.08, 0.08];

/** A dot at `f` of its turn (0..1): x in ring radii, width and height in dot sizes, opacity. */
export function dotAt(f: number): { x: number; sx: number; sy: number; o: number } {
  f -= Math.floor(f);
  const t = (f < 0.5 ? f : 1 - f) * 20, k = Math.min(9, Math.floor(t));
  const at = (a: number[]) => a[k]! + (a[k + 1]! - a[k]!) * (t - k);
  return { x: Math.sin(2 * Math.PI * f), sx: at(SX), sy: at(SY), o: at(OP) };
}

const ease = (t: number) => (1 - Math.cos(Math.PI * t)) / 2; // CSS ease-in-out, near enough
/** 0 at the ends of a cycle, 1 half way, eased: the rocking tilt and the breath. */
const swing = (t: number, period: number) => { const p = (((t / period) % 1) + 1) % 1; return ease(p < 0.5 ? p * 2 : 2 - p * 2); };
/** The band of light on ring `i`: 0..1, a pulse that reaches each ring .18 s after the one above, every 3.2 s. */
export function wave(t: number, i: number): number {
  const p = ((((t - i * 0.18) / 3.2) % 1) + 1) % 1;
  return p < 0.12 ? ease(p / 0.12) : p < 0.4 ? 1 - ease((p - 0.12) / 0.28) : 0;
}

type RGB = [number, number, number];
function rgb(h: number, s: number, l: number): RGB {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); };
  return [f(0), f(8), f(4)];
}
/** The CSS filters grayscale/saturate and brightness, on one colour. */
function tone([r, g, b]: RGB, saturate: number, brightness: number): RGB {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const f = (c: number) => Math.max(0, Math.min(255, (y + (c - y) * saturate) * brightness));
  return [f(r), f(g), f(b)];
}
const css = (c: RGB, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

/** The colours of a look: the design's values, with the state's filter worked into them. */
export function palette({ hue, state, light }: GlobeLook) {
  const run = state === "running";
  const [sat, bright] = state === "stopped" ? [0, 0.75] : run ? [1, 1.22] : [0.9, 0.9];
  const t = (s: number, l: number) => tone(rgb(hue, s, l), sat, light && state !== "stopped" ? 1 : bright);
  const dot = t(0.95, light ? 0.45 : run ? 0.76 : 0.8);
  const lo = t(0.8, light ? 0.38 : 0.62); // the three lower rings are deeper in the hue
  return {
    dot, lo,
    hi: tone(dot, 1, 1.9), // the dot under the band of light
    hiLo: tone(lo, 1, 1.9),
    glow: css(t(run ? 1 : 0.95, run ? 0.68 : 0.65), run ? 0.8 : 0.45),
    blur: DOT * (run ? 1.4 : 0.9),
    bg: [css(t(0.8, 0.55), 0.22), css(t(0.8, 0.45), 0.07), css(t(0.8, 0.45), 0)] as const,
  };
}

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Sprite = { img: AnyCanvas; side: number };

const sprites = new Map<string, Sprite>();
/** One dot with its glow, drawn once per colour and size and then copied. */
function sprite(make: () => AnyCanvas, color: RGB, glow: string, d: number, blur: number): Sprite {
  const key = `${css(color)}|${glow}|${d.toFixed(2)}`;
  let s = sprites.get(key);
  if (!s) {
    const img = make(), side = Math.ceil(d + blur * 4);
    img.width = img.height = side;
    const c = img.getContext("2d") as Ctx;
    c.shadowColor = glow; c.shadowBlur = blur; c.fillStyle = css(color);
    c.beginPath(); c.arc(side / 2, side / 2, d / 2, 0, 2 * Math.PI); c.fill();
    sprites.set(key, (s = { img, side }));
  }
  return s;
}

/** Draws one globe of `size` pixels at time `t` (seconds). A stopped globe ignores `t`. */
export function drawGlobe(c: Ctx, make: () => AnyCanvas, size: number, look: GlobeLook, t: number) {
  const run = look.state === "running", still = look.state === "stopped";
  const at = still ? 0 : t + look.seed * 48; // each agent starts at its own place, so no two move as one
  const p = palette(look), d = DOT * size, mid = size / 2;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, size, size);
  c.save();
  const breath = run ? 1 - 0.07 * swing(at, 2.4) : 1;
  c.translate(mid, mid); c.scale(breath, breath); c.translate(-mid, -mid);
  c.beginPath(); c.arc(mid, mid, mid, 0, 2 * Math.PI); c.clip();
  const g = c.createRadialGradient(0.42 * size, 0.38 * size, 0, 0.42 * size, 0.38 * size, 0.849 * size);
  g.addColorStop(0, p.bg[0]); g.addColorStop(0.55, p.bg[1]); g.addColorStop(0.72, p.bg[2]);
  c.fillStyle = g; c.fillRect(0, 0, size, size);
  const tilt = run ? -28 + 20 * swing(at, 6) : -20;
  c.translate(mid, mid); c.rotate((tilt * Math.PI) / 180); c.translate(-mid, -mid);
  const turn = at / TURN[run ? "running" : "idle"];
  const dots = (c: RGB) => sprite(make, c, p.glow, d, p.blur * size);
  const upper = [dots(p.dot), run ? dots(p.hi) : null] as const, lower = [dots(p.lo), run ? dots(p.hiLo) : null] as const;
  RINGS.forEach(([top, r, n], i) => {
    const w = run ? wave(at, i) : 0, [base, lit] = i < LOW ? upper : lower;
    for (let j = 0; j < n; j++) {
      const q = dotAt(i * 0.29 + j / n + (still ? 0 : turn));
      const x = mid + r * size * q.x, y = top * size, wd = base.side * q.sx, ht = base.side * q.sy;
      c.globalAlpha = q.o; c.drawImage(base.img, x - wd / 2, y - ht / 2, wd, ht);
      if (lit && w > 0.02) { c.globalAlpha = q.o * w; c.drawImage(lit.img, x - wd / 2, y - ht / 2, wd, ht); }
    }
  });
  c.restore();
}

export type GlobeMsg =
  | { t: "add"; id: number; canvas: AnyCanvas; look: GlobeLook }
  | { t: "look"; id: number; look: GlobeLook }
  | { t: "show"; id: number; on: boolean }
  | { t: "drop"; id: number }
  | { t: "still"; on: boolean } // Reduce Motion
  | { t: "pause"; on: boolean }; // the window is hidden or not focused (ambient.ts): no frames until it is back

const EVERY = { running: 1000 / 30, idle: 1000 / 15 }; // ms between frames: the turn is slow, so these read as smooth

/** Keeps a set of globes drawn. It asks for frames only while one that is on screen moves. */
export function globeEngine(make: () => AnyCanvas, frame: (fn: (ms: number) => void) => void) {
  type G = { ctx: Ctx; size: number; look: GlobeLook; on: boolean; due: number };
  const all = new Map<number, G>();
  let still = false, paused = false, ticking = false;
  const moves = (g: G) => g.on && !still && !paused && g.look.state !== "stopped";
  const paint = (g: G, ms: number) => drawGlobe(g.ctx, make, g.size, g.look, still ? 0 : ms / 1000);
  const tick = (ms: number) => {
    ticking = false;
    for (const g of all.values()) {
      if (!moves(g) || ms < g.due) continue;
      g.due = ms + EVERY[g.look.state as "idle" | "running"] - 4; // 4 ms early: a frame that is a hair short still counts
      paint(g, ms);
    }
    wake();
  };
  const wake = () => { if (!ticking && [...all.values()].some(moves)) { ticking = true; frame(tick); } };
  return (m: GlobeMsg) => {
    if (m.t === "add") {
      const g: G = { ctx: m.canvas.getContext("2d") as Ctx, size: m.canvas.width, look: m.look, on: true, due: 0 };
      all.set(m.id, g); paint(g, performance.now());
    } else if (m.t === "still") { still = m.on; for (const g of all.values()) paint(g, performance.now()); }
    else if (m.t === "pause") paused = m.on;
    else if (m.t === "drop") all.delete(m.id);
    else {
      const g = all.get(m.id);
      if (!g) return;
      if (m.t === "look") { g.look = m.look; paint(g, performance.now()); } else g.on = m.on;
    }
    wake();
  };
}
