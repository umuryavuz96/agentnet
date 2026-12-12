// Times and lengths as the Schedules tab writes them. A job's times are read on the clock of its own zone.
export const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);
/** "45s", "5m", "2h 5m", "3d 4h": how long until a run, or since a start. */
export const dur = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); if (s < 60) return s + "s"; const m = Math.floor(s / 60); if (m < 60) return m + "m"; const h = Math.floor(m / 60); return h < 48 ? `${h}h ${m % 60}m` : `${Math.floor(h / 24)}d ${h % 24}h`; };
/** How long a run took: "48s", "1m 12s", "1h 5m". */
export const took = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60); return m < 1 ? `${s}s` : m < 60 ? `${m}m${s % 60 ? ` ${s % 60}s` : ""}` : `${Math.floor(m / 60)}h ${m % 60}m`; };

const formats = new Map<string, Intl.DateTimeFormat>();
function parts(t: number, tz?: string): Record<string, string> {
  let f = formats.get(tz ?? "");
  if (!f) formats.set(tz ?? "", f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
  return Object.fromEntries(f.formatToParts(t).map((p) => [p.type, p.value]));
}
const date = (p: Record<string, string>) => `${p.day} ${p.month} ${p.year}`;
/** "Today at 13:00", "Tomorrow at 09:00", "Mon 14 Dec at 09:00", "Sun 12 Dec 2027 at 09:00" in another year. No `tz`: the clock of this computer. */
export function day(t: number, now: number, tz?: string): string {
  const p = parts(t, tz), d = date(p), n0 = parts(now, tz), off = (n: number) => date(parts(Date.parse(`${date(n0)} 12:00 UTC`) + n * 86_400_000, "UTC")); // noon: a clock change never moves the date
  const w = d === off(0) ? "Today" : d === off(1) ? "Tomorrow" : d === off(-1) ? "Yesterday" : `${p.weekday} ${p.day} ${p.month}${p.year === n0.year ? "" : ` ${p.year}`}`;
  return `${w} at ${p.hour}:${p.minute}`;
}
/** The same inside a sentence: "today at 02:30", but "Tue 8 Dec at 14:00". */
export const dayIn = (t: number, now: number, tz?: string) => day(t, now, tz).replace(/^(Today|Tomorrow|Yesterday)/, (w) => w.toLowerCase());
