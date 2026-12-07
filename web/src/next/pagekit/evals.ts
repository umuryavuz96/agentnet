// Evals as data (agentnet-mac Sources/Screens/Stats/EvalsScreen.swift, old pages/Evals.vue): the fixed exam per brain.
// GET v1/panel/evals.
export interface Arm { version: string; lessons: string; arm: string; tasks: number; tries: number; passRate: number; reliability: number; costPerPassed: number | null; costTotal: number; medianWallMs: number; measured: number; finished: number; medianTimeMs: number | null; medianCost: number | null; meanQuality: number | null }
/** Paired difference over tasks and the same difference between base and base again. Time and cost are logs of a ratio. */
export interface Effect { mean: number; floor: number | null }
export interface Compared { verdict: string; time?: Effect | null; cost?: Effect | null; quality?: Effect | null }
export interface Paired { tasks: number; needed: number; ready: boolean; base: Arm | null; lessons: Arm | null; savedPerJob: number | null; effect?: Compared | null }
/** One lesson of a brain; verdict and why come from scripts/evals/decide.ts, a kept lesson has no verdict. */
export interface Lesson { id: string; text: string; theme: string; origin: string | null; status: string; verdict: string | null; why: string }
/** Spec 15.4: a batch is due at 5 new candidates since the last batch, or when the brain version changed. */
export interface Due { due: boolean; why: string }
export interface BrainEval { name: string; smoke: boolean; arms: Arm[]; noiseBand: number | null; paired: Paired; lessons?: Lesson[]; due?: Due }
export interface Exam { id: string; brain: string; kind: string; status: string; project: string; what: string; steps: string[]; checks: number; proof: boolean }
export interface Cell { brain: string; task: string; arm: string; tries: number; pass: number; costMean: number; costMedian: number | null; timeMs: number | null; quality: number | null }
export interface SysBrain { brain: string; pairedTasks: number; needed: number; ready: boolean; baseUsd: number | null; lessonsUsd: number | null; jobs: number; savedUsd: number | null }
export interface Evals { brains: BrainEval[]; exams?: Exam[]; grid?: Cell[]; system?: { brains: SysBrain[]; savedUsdEstimate: number | null; basis: string } }

/** Under a dollar: three decimals. */
export const money = (v: number | null | undefined) => (v == null ? "–" : v === 0 ? "$0" : v < 1 ? `$${v.toFixed(3)}` : `$${v.toFixed(2)}`);
export const signed = (v: number | null | undefined) => (v == null ? "–" : `${v < 0 ? "−" : "+"}${money(Math.abs(v))}`);
export const percent = (v: number) => `${Math.round(v * 100)}%`;
export const duration = (ms: number | null | undefined) => (ms == null ? "–" : ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${(ms / 60_000).toFixed(1)} min`);
export const score = (q: number | null | undefined) => (q == null ? "–" : percent(q));
const ratioFloor = (e: Effect | null | undefined) => (e?.floor == null ? "" : `±${Math.round(Math.expm1(e.floor) * 100)}%`);
const pointsFloor = (e: Effect | null | undefined) => (e?.floor == null ? "" : `±${Math.round(e.floor * 100)} points`);
/** Median time of an arm. "~" marks runs from before the cap: the agent's own figure, shown but not compared. */
export const armTime = (a: Arm) => (a.measured ? duration(a.medianTimeMs) : `~${duration(a.medianWallMs)}`);
export const ARM_TIME_HELP = "A run that did not finish counts as the full cap. ~ = runs from before the cap: the agent's own figure, not compared";
/** The A/A noise floor of the three numbers, empty before there is one. */
export function floors(c: Compared | null | undefined): string {
  const parts = ([["time", ratioFloor(c?.time)], ["cost", ratioFloor(c?.cost)], ["quality", pointsFloor(c?.quality)]] as const).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`);
  return parts.length ? `Noise floor: ${parts.join(" · ")}` : "";
}
/** One exam cell: cost, and quality · time; runs from before those two were measured have only the (mean) cost. */
export const cellMoney = (c: Cell) => money(c.timeMs == null ? c.costMean : c.costMedian);
export const cellMeasured = (c: Cell) => (c.timeMs == null ? "" : `${score(c.quality)} · ${duration(c.timeMs)}`);
export const cellNumbers = (c: Cell) => [cellMeasured(c), cellMoney(c)].filter(Boolean).join(" · ");
/** The picked brain, else the first one with a paired verdict, else the first. */
export const current = (d: Evals, picked: string | null) => d.brains.find((b) => b.name === picked) ?? d.brains.find((b) => b.paired.ready) ?? d.brains[0] ?? null;
export function state(b: BrainEval): string {
  if (b.smoke) return "Smoke only, no verdict";
  if (!b.paired.ready) return `${b.paired.tasks} of ${b.paired.needed} paired tasks`;
  const v = b.paired.effect?.verdict;
  return `${v ? v.charAt(0).toUpperCase() + v.slice(1) : "Paired"} · ${b.paired.tasks} paired tasks`;
}
export const pairArms = (b: BrainEval): Arm[] => (b.paired.ready && !b.smoke ? [b.paired.base, b.paired.lessons].filter((a): a is Arm => !!a) : []);
export const armLabel = (a: Arm) => `${a.version.replace(/^[^@]*@/, "")} ${a.arm.slice(0, 6)}${a.lessons !== "e3b0c442" ? " +L" : ""}`;
/** The label, with the start of the lesson hash when another arm in the list has the same label. */
export const armName = (a: Arm, all: Arm[]) => (all.filter((x) => armLabel(x) === armLabel(a)).length > 1 ? `${armLabel(a)} ${a.lessons.slice(0, 4)}` : armLabel(a));
export const examsOf = (d: Evals, brain: string) => (d.exams ?? []).filter((e) => e.brain === brain && e.status === "ready");
/** The exam table's arm columns: base first, then by name. */
export const gridArms = (d: Evals, brain: string) => [...new Set((d.grid ?? []).filter((c) => c.brain === brain).map((c) => c.arm))]
  .sort((a, b) => Number(/ base$/.test(b)) - Number(/ base$/.test(a)) || a.localeCompare(b));
export const cell = (d: Evals, brain: string, task: string, arm: string) => (d.grid ?? []).find((c) => c.brain === brain && c.task === task && c.arm === arm) ?? null;

export interface Plot { top: number; points: { x: number; y: number; text: string; label: string }[]; band: { y: number; h: number } | null }
/** One chart in a w x h box (0 at the bottom, `top` at the top); `noise` shades the A/A band around the first value. */
export function plot(values: (number | null)[], labels: string[], top: number, text: (v: number) => string, w: number, h: number, noise: number | null = null): Plot {
  const left = 48, right = 24, pad = 18, foot = 18;
  const y = (v: number) => h - foot - (Math.min(v, top) / top) * (h - foot - pad);
  const x = (i: number) => left + ((i + 0.5) * (w - left - right)) / Math.max(1, values.length);
  const first = values[0];
  return {
    top,
    points: values.flatMap((v, i) => (v == null ? [] : [{ x: x(i), y: y(v), text: text(v), label: labels[i] ?? "" }])),
    band: noise != null && first != null ? { y: y(first * (1 + noise)), h: Math.max(2, y(Math.max(0, first * (1 - noise))) - y(first * (1 + noise))) } : null,
  };
}

/** A decide.ts verdict in plain words: keep, remove, one more batch, none (the exam cannot judge yet). */
const LESSON_VERDICT: Record<string, string> = { keep: "Keep", remove: "Remove", "one more batch": "One more batch", none: "No verdict" };
export const lessonVerdict = (v: string | null) => (v == null ? "–" : LESSON_VERDICT[v] ?? v);

// ---------- the tiles and the exam columns (canvas "Evals") ----------
const VERDICT: Record<string, string> = { "no effect": "No clear effect", better: "Better with lessons", worse: "Worse with lessons", underpowered: "Too few runs", "no noise floor": "No noise floor" };
export const verdict = (v: string) => VERDICT[v] ?? v.charAt(0).toUpperCase() + v.slice(1);
export interface Tile { n: string; was: string; change: string; good: boolean | null; noise: string }
/** A change is coloured only when the paired effect is past the noise floor. */
function tile(n: string, was: string, diff: number | null, text: string, goodWhen: "up" | "down", e: Effect | null | undefined, noise: string): Tile {
  const past = e?.floor != null && Math.abs(e.mean) > e.floor + 1e-9;
  return { n, was: `was ${was}`, change: diff == null ? "" : diff === 0 ? "No change" : text, good: diff == null || diff === 0 || !past ? null : (diff > 0) === (goodWhen === "up"), noise: noise && `noise floor ${noise}` };
}
/** Median time, median cost and mean quality of the lessons arm against the base arm; null until both are paired and measured. */
export function compare(b: BrainEval): { time: Tile; cost: Tile; quality: Tile } | null {
  const [base, les] = pairArms(b);
  if (!base?.measured || !les?.measured) return null;
  const ratio = (x: number | null, y: number | null) => (x != null && y ? Math.round((x / y - 1) * 100) : null);
  const td = ratio(les.medianTimeMs, base.medianTimeMs), cd = ratio(les.medianCost, base.medianCost);
  const qd = les.meanQuality == null || base.meanQuality == null ? null : Math.round(les.meanQuality * 100) - Math.round(base.meanQuality * 100);
  const e = b.paired.effect;
  return {
    time: tile(duration(les.medianTimeMs), duration(base.medianTimeMs), td, `${Math.abs(td ?? 0)}% ${(td ?? 0) < 0 ? "faster" : "slower"}`, "down", e?.time, ratioFloor(e?.time)),
    cost: tile(money(les.medianCost), money(base.medianCost), cd, `${Math.abs(cd ?? 0)}% ${(cd ?? 0) < 0 ? "cheaper" : "dearer"}`, "down", e?.cost, ratioFloor(e?.cost)),
    quality: tile(score(les.meanQuality), score(base.meanQuality), qd, `${(qd ?? 0) > 0 ? "+" : "−"}${Math.abs(qd ?? 0)} points`, "up", e?.quality, pointsFloor(e?.quality)),
  };
}
/** The exam's arm columns in plain words; the brain version stays in front when more than one version ran. */
export function armColumns(d: Evals, brain: string): { key: string; label: string }[] {
  const keys = gridArms(d, brain), many = new Set(keys.map((k) => k.split(" ")[0])).size > 1;
  return keys.map((key) => {
    const [version, ...rest] = key.split(" "), arm = rest.join(" ");
    const name = arm === "base" ? "Base" : arm === "AA" ? "Base again" : /\+L$/.test(arm) ? "With lessons" : "";
    return { key, label: name ? (many ? `${version} ${name.toLowerCase()}` : name) : key };
  });
}
