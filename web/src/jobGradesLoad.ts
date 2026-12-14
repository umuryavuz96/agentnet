// Reads the closed-job rows of an agent name for the job card (formatting and types: jobGrades.ts).
import { reactive } from "vue";
import { url } from "./ui/api";
import type { JobGradeRow } from "./jobGrades";

interface Tasks { jobs?: JobGradeRow[] }

const rows = reactive<Record<string, JobGradeRow[]>>({});
const busy = new Map<string, Promise<void>>();
/** Read the closed-job rows of one agent name. A second call while one runs shares it. A failed read keeps the rows we have. */
export function loadJobGrades(name: string): Promise<void> {
  const open = busy.get(name); if (open) return open;
  const p = (async () => {
    try { const r = await fetch(url(`v1/panel/agents/${encodeURIComponent(name)}/tasks`)); if (r.ok) rows[name] = ((await r.json()) as Tasks).jobs ?? []; } catch { /* keep what we have */ }
  })().finally(() => busy.delete(name));
  busy.set(name, p); return p;
}
/** The row of job `job`; with `gen` the one of that generation, else the newest generation that had the job. */
export function jobGradeOf(name: string, job: number, gen?: number): JobGradeRow | null {
  const m = (rows[name] ?? []).filter((r) => r.job === job && (gen == null || r.gen === gen));
  return m.reduce<JobGradeRow | null>((a, r) => (a && a.gen >= r.gen ? a : r), null);
}

