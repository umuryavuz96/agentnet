/** A time in the events list: today shows the clock, an older day shows the date and the clock. */
export function timeLabel(at: number, now = Date.now()): string {
  const d = new Date(at), t = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return new Date(now).toDateString() === d.toDateString() ? t : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${t}`;
}
