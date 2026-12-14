// When a scheduled job runs: plain words or 5-field cron text in, both out, and the next time in the job's own time zone.
// Clock changes (docs of the rule: docs/schedules.md): a job with fixed hours follows the clock of its zone. A time that does not
// exist that day moves by the gap (02:30 becomes 03:30), a time that comes twice counts the first time only. A job for every hour
// of the day ("every 15 minutes") follows real time instead, so it never pauses or doubles at a change.
import { dayOk, field, parseCron, RANGES } from "./cron";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MINUTES = [5, 10, 15, 20, 30], HOURS = [2, 3, 4, 6, 8, 12]; // steps that divide the hour or the day, so the gaps are equal
const HELP = 'Write it like "every day at 08:00", "weekdays at 08:00", "every Monday at 09:30" or "every 2 hours", or as cron text with 5 fields.';
const FIELDS = ["minute", "hour", "day", "month", "weekday"]; // in the order of RANGES

const two = (n: number) => String(n).padStart(2, "0");
const list = (s: Set<number>) => [...s].sort((a, b) => a - b);
const same = (s: Set<number>, want: number[]) => s.size === want.length && want.every((x) => s.has(x));
const steps = (n: number, max: number) => Array.from({ length: max / n }, (_, i) => i * n);
const words = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

/** The longest name of a job: the service refuses a longer one, the form says it while you type. */
export const NAME_MAX = 80;

/** The plain form of a cron text, or null when it has none. */
export function plainOf(cron: string): string | null {
  const c = parseCron(cron); if (!c || c.mon.size < 12) return null;
  const allDom = c.dom.size === 31, allDow = c.dow.size === 7;
  if (allDom && allDow) {
    if (c.hour.size === 24) { if (same(c.min, [0])) return "every hour"; const n = MINUTES.find((x) => same(c.min, steps(x, 60))); return n ? `every ${n} minutes` : null; }
    const n = same(c.min, [0]) && HOURS.find((x) => same(c.hour, steps(x, 24)));
    if (n) return `every ${n} hours`;
  }
  if (c.min.size !== 1 || c.hour.size !== 1) return null;
  const at = `at ${two(list(c.hour)[0]!)}:${two(list(c.min)[0]!)}`;
  if (allDom) {
    if (allDow) return `every day ${at}`;
    if (same(c.dow, [1, 2, 3, 4, 5])) return `weekdays ${at}`;
    if (same(c.dow, [0, 6])) return `weekends ${at}`;
    return `every ${words(list(c.dow).sort((a, b) => (a || 7) - (b || 7)).map((d) => DAYS[d]!))} ${at}`;
  }
  return allDow && c.dom.size === 1 ? `every month on day ${list(c.dom)[0]} ${at}` : null;
}

/** Plain words as cron text, or null when they are not one of the forms. */
function cronOf(s: string): string | null {
  if (s === "every hour") return "0 * * * *";
  const n = /^every (\d+) (minutes|hours)$/.exec(s);
  if (n) return (n[2] === "hours" ? HOURS : MINUTES).includes(Number(n[1])) ? (n[2] === "hours" ? `0 */${n[1]} * * *` : `*/${n[1]} * * * *`) : null;
  const m = /^(.+) at (\d{1,2}):(\d\d)$/.exec(s); if (!m) return null;
  const at = `${Number(m[3])} ${Number(m[2])}`, day = m[1]!;
  if (day === "every day") return `${at} * * *`;
  if (day === "weekdays") return `${at} * * 1-5`;
  if (day === "weekends") return `${at} * * 0,6`;
  const dom = /^every month on day (\d{1,2})$/.exec(day); if (dom) return `${at} ${Number(dom[1])} * *`;
  const ds = day.startsWith("every ") ? day.slice(6).split(/, | and /).map((d) => DAYS.findIndex((x) => x.toLowerCase() === d)) : [-1];
  return ds.includes(-1) ? null : `${at} * * ${list(new Set(ds)).join(",")}`;
}

/** What is wrong with a text that is no valid cron text: the fault and the limit. */
function faultOf(s: string): string {
  if (!/^[\d*][\d*/,-]*( |$)/.test(s)) return "agentnet does not know this time. Start from an example, or write cron text.";
  const f = s.split(" ");
  if (f.length !== FIELDS.length) return `Cron text has 5 fields: ${FIELDS.join(", ")}. This one has ${f.length}.`;
  const i = f.findIndex((x, k) => !field(x, RANGES[k]!)), [lo, hi] = RANGES[i]!, name = FIELDS[i];
  const out = (f[i]!.replace(/\/\d+/g, "").match(/\d+/g) ?? []).find((x) => Number(x) < lo || Number(x) > hi); // the number after / is a step, not a time
  return out ? `The ${name} is ${Number(out)}. It must be ${lo} to ${hi}.` : `The ${name} "${f[i]!.slice(0, 20)}" is not clear. Use numbers from ${lo} to ${hi}, such as 3 or 1-5.`;
}

/** What the owner typed (plain words or cron text) as both forms, or one sentence that says what is wrong. */
export function parseWhen(when: string): { cron: string; text: string | null } | { error: string } {
  const s = when.trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return { error: `Say when the job runs. ${HELP}` };
  const n = /^every (\d+) (minutes|hours)$/.exec(s), cron = cronOf(s) ?? s;
  if (n && cron === s) return { error: `"Every ${n[1]} ${n[2]}" does not fit the clock. Use ${words((n[2] === "hours" ? HOURS : MINUTES).map(String)).replace(" and ", " or ")} ${n[2]}.` };
  if (!parseCron(cron)) return { error: faultOf(cron) };
  if (nextTime(cron, "UTC", Date.now()) === null) return { error: "This date never comes. Choose another day or month." };
  return { cron, text: plainOf(cron) };
}

export function zoneOk(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}
/** The zone of the machine the service runs on. */
export const serviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const formats = new Map<string, Intl.DateTimeFormat>();
/** The clock of the zone at this moment, written as if it were UTC. */
function wall(tz: string, t: number): number {
  let f = formats.get(tz);
  if (!f) formats.set(tz, f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }));
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(t)) p[x.type] = Number(x.value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}
const DAY = 86_400_000;

/** The first run strictly after `from` (ms) by the clock of `tz`; null when the text is wrong or the time does not come within 5 years. */
export function nextTime(cron: string, tz: string, from: number): number | null {
  const c = parseCron(cron); if (!c) return null;
  const offset = (t: number) => wall(tz, t) - Math.floor(t / 1000) * 1000;
  const first = Math.floor(wall(tz, from) / DAY) * DAY;
  for (let day = first; day <= first + 5 * 366 * DAY; day += DAY) {
    const d = new Date(day);
    if (!c.mon.has(d.getUTCMonth() + 1) || !dayOk(c, d.getUTCDate(), d.getUTCDay())) continue;
    const before = offset(day - DAY), after = offset(day + 2 * DAY);
    let best: number | null = null;
    for (const h of c.hour) for (const m of c.min) {
      const w = day + (h * 60 + m) * 60_000;
      // the moments at which the zone's clock shows this time: one, two when it is set back, none when it skips over it
      const real = before === after ? [w - before] : [w - before, w - after].filter((t) => wall(tz, t) === w).sort((a, b) => a - b);
      for (const t of c.hour.size === 24 ? real : [real[0] ?? w - before]) if (t > from && (best === null || t < best)) best = t;
    }
    if (best !== null) return best;
  }
  return null;
}
