// One line of chips: how many fit in the room of the line. The rest becomes one "+N" chip, so a row keeps one height.

/** How many chips of these widths fit in `room` px with `gap` between them: all when they fit, else as many as leave room for
 *  the "+N" chip of width `more`. */
export function chipsThatFit(widths: number[], room: number, gap: number, more: number): number {
  const all = widths.reduce((s, w) => s + w, 0) + gap * Math.max(0, widths.length - 1);
  if (all <= room + 0.5) return widths.length;
  let used = more, n = 0;
  for (const w of widths) { if (used + gap + w > room + 0.5) break; used += gap + w; n++; }
  return n;
}
