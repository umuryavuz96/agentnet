// When each part of a map draw starts. One rule for every draw: the first open, a card that joins later, a tray that forms
// beside its card. A thing draws after what it hangs from: its line grows out of its boss once the boss is mostly in, and
// the thing itself comes in as its line arrives. Things under one boss follow each other by a short step. However deep the
// tree and however many things, the whole draw ends inside `cap`: past it every time shrinks by the same factor.
// A line takes time by its length: every line grows at one speed, so a short one is there sooner than a long one, and the
// thing at its end comes in when its own line arrives.
// Pure, so it is unit tested; the map components only play the times.

export const DRAW = {
  /** the longest a whole draw may take, ms */
  cap: 700,
  /** how fast a line grows from its boss to its card, px of the map a ms; the least and the most one line takes, ms */
  speed: 3, lineMin: 140, lineMax: 360,
  /** a line whose length nobody gave, ms */
  line: 200,
  /** how far along its line's time a card starts to come in: the line eases out, so it looks arrived well before its end */
  arrive: 0.5,
  /** a card coming in, ms */
  card: 220,
  /** how far in a boss is when the lines to its reports start */
  boss: 0.4,
  /** the step between two things under one boss, and the most all those steps may add up to, ms */
  step: 18, spread: 80,
};

/** One thing to draw, in drawing order among those with the same `up`. `up` is what its line comes from; an `up` that is
 *  not in the list (or null) is already on screen, so the thing draws first. `line: false` is a thing with no line to it. */
export interface DrawItem { id: string; up: string | null; line: boolean; /** how long its line is, px of the map as laid out (before zoom); its time goes by it */ len?: number }
export interface DrawTimes { /** when its line starts, ms from the start; null with no line */ line: number | null; /** how long its line takes; 0 with no line */ lineMs: number; /** when it starts to come in */ card: number }
export interface DrawPlan { at: Map<string, DrawTimes>; /** how long a line of no given length takes */ lineMs: number; /** how long each thing takes to come in */ cardMs: number; /** when the last thing is in */ total: number }

/** How long a line through these points is. */
export const lineLen = (pts: [number, number][]) => pts.reduce((sum, q, i) => (i ? sum + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) : 0), 0);
/** How long a line of this length takes before the cap: one speed for every line, inside the least and the most. */
export const lineTime = (len?: number) => (len == null ? DRAW.line : Math.min(DRAW.lineMax, Math.max(DRAW.lineMin, len / DRAW.speed)));

export function drawPlan(items: DrawItem[], cardMs = DRAW.card, cap = DRAW.cap): DrawPlan {
  const ids = new Set(items.map((i) => i.id)), kids = new Map<string | null, DrawItem[]>();
  for (const i of items) { const up = i.up != null && ids.has(i.up) && i.up !== i.id ? i.up : null; const k = kids.get(up); if (k) k.push(i); else kids.set(up, [i]); }
  const at = new Map<string, DrawTimes>();
  let last = 0;
  // `from` is when the lines of this group may start
  const walk = (up: string | null, from: number) => {
    const list = kids.get(up) ?? [], gap = list.length > 1 ? Math.min(DRAW.step, DRAW.spread / (list.length - 1)) : 0;
    list.forEach((it, i) => {
      if (at.has(it.id)) return; // a loop in the data: drawn once
      const start = from + gap * i, lineMs = it.line ? lineTime(it.len) : 0, card = start + lineMs * DRAW.arrive;
      at.set(it.id, { line: it.line ? start : null, lineMs, card });
      last = Math.max(last, card);
      walk(it.id, card + cardMs * DRAW.boss);
    });
  };
  walk(null, 0);
  const k = last > 0 ? Math.min(1, Math.max(0, cap - cardMs) / last) : 1;
  // one factor for the whole draw: no single line is cut, so a longer line still takes longer
  if (k < 1) for (const t of at.values()) { t.card *= k; t.lineMs *= k; if (t.line != null) t.line *= k; }
  return { at, lineMs: DRAW.line * k, cardMs, total: last * k + cardMs };
}

/** Puts every animation of one draw on one clock, which starts once the frame that set them up has been shown, then calls
 *  `then` with the delay that is left of that. Left to themselves they do not start together: an opacity or transform
 *  animation waits for the compositor, a line's dash does not, so on a heavy first frame (every card of the map painted
 *  at once: 200 ms measured) the lines ran that much ahead of the cards they draw to. Until the clock starts each animation
 *  holds its first frame. */
export function playTogether(anims: Animation[], then?: () => void) {
  for (const a of anims) a.pause();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const t = document.timeline.currentTime;
    for (const a of anims) a.startTime = t;
    then?.();
  }));
}
