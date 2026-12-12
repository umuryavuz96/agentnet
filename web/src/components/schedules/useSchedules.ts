// The schedules one agent panel shows and the form over them. The service keeps the jobs (docs/schedules.md) and sends no
// frame for them, so the list is read again each 5 s while the tab is open.
import { onBeforeUnmount, reactive, watch } from "vue";
import type { Job, Run } from "../../../../src/net/schedules";
import { NAME_MAX } from "../../../../src/net/scheduleTime";
import { api, toast } from "../../ui/api";
import type { AgentRow } from "../../net";

export type { Job, Run };
/** A schedule agentnet only shows: the agent's own (session-cron, monitor) or a line of the computer's crontab (cron-job). */
export interface Other { id: string; kind: "session-cron" | "monitor" | "cron-job"; label: string; cron?: string; nextRunAt?: number; startedAt?: number; canRun: boolean; running?: boolean; lastRun?: { at: number; ok: boolean; ms: number } }
export type Field = "name" | "when" | "prompt";
export type Answer = { cron: string; text: string | null; tz: string; next: number[] };
/** `left`: the fields that may show an error. `error`: what the service said about a field. `asked`: the time `answer` belongs to. */
export interface Form { id: number; name: string; when: string; prompt: string; tz?: string; was: [string, string, string]; left: Partial<Record<Field, boolean>>; error: Partial<Record<Field, string>>; answer: Answer | null; saving: boolean; fail: string }
/** "lost": no process runs, but the agent is not retired. The service keeps a run for it up to 1 hour. */
export type AgentIs = "ok" | "stopped" | "lost" | "gone";

/** ASK_MS: after a key, the service is asked about "When". SAY_MS: so long with no key, and its fault may show. */
export const POLL_MS = 5000, SLOW_MS = 300, ASK_MS = 200, SAY_MS = 1000;
const SILENT = "The service did not answer.";
const FIELDS: Field[] = ["name", "when", "prompt"];
const EMPTY: Record<Field, string> = { name: "Give the schedule a name.", when: "Write when it runs.", prompt: "Write what the agent must do." };
const why = (e: unknown) => (e instanceof TypeError ? SILENT : (e as Error).message);

/** What the panel's row says about the agent. Before the stream's first frame (`known` false) nothing is said. */
export function agentIs(row: AgentRow | null, known: boolean): AgentIs {
  if (!row) return known ? "gone" : "ok";
  const p = row.presence?.state;
  return p === "stopped" ? "stopped" : p === "retired" ? "gone" : p === "lost" || p === "failed" || p === "unrecoverable" ? "lost" : "ok";
}
/** A name the service would refuse for its length, counted as the service counts it. */
const tooLong = (f: Form) => { const n = f.name.trim().replace(/\s+/g, " ").length; return n > NAME_MAX ? `The name has ${n} characters. It can have ${NAME_MAX} at most.` : ""; };
/** What is wrong with the form now; empty fields and a long name are said here, the rest is the service's own words. */
export const errorsOf = (f: Form): Record<Field, string> => Object.fromEntries(FIELDS.map((k) => [k, !f[k].trim() ? EMPTY[k] : (k === "name" && tooLong(f)) || (f.error[k] ?? "")])) as Record<Field, string>;
export const changed = (f: Form) => FIELDS.some((k, i) => f[k] !== f.was[i]);
const whenOf = (j: Job) => j.text ?? j.cron;

/** Open forms by agent name: the owner may look at another agent or close the panel, the text stays. */
const forms = reactive<Record<string, Form>>({});

export function useSchedules(name: () => string, watching: () => boolean, agent: () => AgentIs) {
  const P = "v1/panel/schedules";
  let gen = 0; // counts the owner's actions: a list that was asked before one is old and is dropped
  let timer: ReturnType<typeof setTimeout> | undefined, slow: ReturnType<typeof setTimeout> | undefined, ask: ReturnType<typeof setTimeout> | undefined, idle: ReturnType<typeof setTimeout> | undefined;
  let held: (() => void)[] = []; // faults that wait for the typing in "When" to end

  const s = reactive({
    get name() { return name(); },
    get agent() { return agent(); },
    get form(): Form | null { return forms[name()] ?? null; },
    /** "first": asked, nothing to show yet; "slow": the same after 300 ms, so the grey bars show. */
    load: "first" as "first" | "slow" | "ok" | "error",
    /** Every row of the tab: the owner's jobs, the agent's own and its crontab lines. */
    get count(): number { return s.jobs.length + s.others.length; },
    jobs: [] as Job[], others: [] as Other[], runs: {} as Record<number, Run[]>,
    /** The open row, all its runs shown, the job the footer asks to delete, the row to light once. */
    open: 0, all: false, ask: 0, askFail: "", lit: 0,
    /** An action on the way: "run 4", "switch 4", "cron <id>", "delete". */
    busy: "",
    /** Which way the form slides. */ back: false,
    /** Keys still come in "When". */ typing: false,

    async refresh() {
      const n = name(), g = gen;
      const got = await Promise.allSettled([api<{ jobs: Job[] }>(`${P}?agent=${encodeURIComponent(n)}`), api<{ schedules: Other[] }>(`v1/panel/agents/${encodeURIComponent(n)}/schedules`), s.open ? readRuns(s.open) : null]);
      if (n !== name()) return;
      clearTimeout(slow);
      const [jobs, others] = got;
      if (others.status === "fulfilled") s.others = others.value.schedules;
      if (jobs.status === "rejected") { if (s.load !== "ok") s.load = "error"; return; } // the last list stays
      if (g === gen) { s.jobs = jobs.value.jobs; if (!s.jobs.some((j) => j.id === s.ask)) s.ask = 0; }
      s.load = "ok";
    },
    retry() { s.load = "first"; waitSlow(); void s.refresh(); },

    /** Opens a row with its runs read, so the fold has its height at once; a slow answer does not hold it. */
    async toggle(id: number) {
      s.all = false;
      if (s.open === id) { s.open = 0; return; }
      await Promise.race([readRuns(id), new Promise((r) => setTimeout(r, SLOW_MS))]);
      s.open = id;
    },
    /** Off while a run waits or runs, and for an agent that cannot take one. */
    canRun: (j: Job) => s.busy !== `run ${j.id}` && j.lastRun?.state !== "waiting" && j.lastRun?.state !== "running" && s.agent !== "stopped" && s.agent !== "gone",
    async runNow(j: Job) {
      if (!s.canRun(j)) return;
      await act(`run ${j.id}`, "Not started", async () => { const r = await api<{ job: Job; run: Run }>(`${P}/${j.id}/run`, { method: "POST" }); put(r.job); await readRuns(j.id); });
    },
    async turn(j: Job, on: boolean) {
      const was = { ...j };
      put({ ...j, state: on ? "on" : "paused", pausedWhy: null }); // the switch moves at once
      if (!await act(`switch ${j.id}`, on ? "Not switched on" : "Not paused", async () => put((await api<{ job: Job }>(`${P}/${j.id}/${on ? "resume" : "pause"}`, { method: "POST" })).job))) put(was);
    },
    async runCron(x: Other) { await act(`cron ${x.id}`, "Not started", async () => { await api(`v1/panel/agents/${encodeURIComponent(name())}/run-schedule`, { body: { id: x.id } }); x.running = true; x.startedAt = Date.now(); }); },
    askDelete(id: number) { s.ask = id; s.askFail = ""; },
    async remove() {
      const j = s.jobs.find((x) => x.id === s.ask); if (!j || s.busy) return;
      s.busy = "delete"; gen++; s.askFail = "";
      try { await api(`${P}/${j.id}`, { method: "DELETE" }); s.jobs = s.jobs.filter((x) => x.id !== j.id); if (s.open === j.id) s.open = 0; s.ask = 0; toast(`Deleted ${j.name}`); }
      catch (e) { s.askFail = `Not deleted. ${why(e)}`; }
      finally { s.busy = ""; gen++; }
    },

    // ---------- the form ----------
    /** What each field of the form shows in red now. */
    /** What each field of the form shows in red now. While keys come in "When", only a fault that already shows stays. */
    errors(f: Form): Record<Field, string> {
      const e = errorsOf(f), l = f.left;
      return { name: l.name || f.name.trim() ? e.name : "", when: l.when && (!s.typing || f.error.when) ? e.when : "", prompt: l.prompt ? e.prompt : "" };
    },
    /** The owner left "When": nothing waits any more. */
    leave() { if (s.form?.when) s.form.left.when = true; rest(); },
    edit(j: Job | null) {
      s.ask = 0; s.back = false;
      const was: Form["was"] = j ? [j.name, whenOf(j), j.prompt] : ["", "", ""];
      forms[name()] = { id: j?.id ?? 0, name: was[0], when: was[1], prompt: was[2], tz: j?.tz, was, left: {}, error: {}, answer: null, saving: false, fail: "" };
      if (j) void preview();
    },
    close() { s.back = true; delete forms[name()]; },
    /** Leaves the form. Typed text is not lost: the toast brings it back for 8 s. */
    cancel() {
      const f = s.form, n = name(); if (!f || f.saving) return;
      s.close();
      if (changed(f)) toast("Schedule not saved", { label: "Undo", run: () => { s.back = false; forms[n] = f; } }, 8000);
    },
    async save() {
      const f = s.form, n = name(); if (!f || f.saving) return;
      f.left = { name: true, when: true, prompt: true }; rest();
      if (Object.values(errorsOf({ ...f, error: {} })).some(Boolean)) return; // an old answer of the service does not count: it reads the form again
      f.saving = true; f.fail = ""; gen++;
      try {
        const now = { name: f.name.trim(), when: f.when.trim(), prompt: f.prompt.trim() };
        const body = f.id ? Object.fromEntries(FIELDS.filter((k, i) => f[k] !== f.was[i]).map((k) => [k, now[k]])) : { agent: n, ...now };
        const { job } = await api<{ job: Job }>(f.id ? `${P}/${f.id}` : P, { method: f.id ? "PATCH" : "POST", body });
        if (n === name()) { put(job); s.lit = job.id; s.back = true; }
        delete forms[n];
      } catch (e) {
        const k = (e as { field?: Field }).field;
        if (k && FIELDS.includes(k)) f.error = { ...f.error, [k]: (e as Error).message };
        else f.fail = `Not saved. ${why(e)} Your text is still here.`;
      } finally { f.saving = false; gen++; }
    },
  });

  const put = (j: Job) => { const i = s.jobs.findIndex((x) => x.id === j.id); if (i < 0) s.jobs.push(j); else s.jobs[i] = j; };
  async function readRuns(id: number) { try { const r = await api<{ runs: Run[] }>(`${P}/${id}`); s.runs[id] = r.runs; } catch { /* keeps the last runs */ } }
  /** One of the owner's actions on a row. A refusal is said in the toast; true when it went through. */
  async function act(what: string, not: string, go: () => Promise<unknown>): Promise<boolean> {
    if (s.busy) return false;
    s.busy = what; gen++;
    try { await go(); return true; } catch (e) { toast(`${not}. ${why(e)}`); return false; } finally { s.busy = ""; gen++; }
  }
  /** The typing in "When" is over. */
  function rest() { clearTimeout(idle); s.typing = false; held.splice(0).forEach((go) => go()); }
  /** What the service reads in "When". The last answer or fault stays until the new one is there, so nothing blinks.
   *  A fault waits until the typing is over: a time that is half written is not wrong yet. A good time shows at once. */
  async function preview() {
    const f = s.form; if (!f) return;
    const when = f.when; if (!when.trim()) { f.answer = null; delete f.error.when; return; }
    try { const a = await api<Answer>(`${P}/preview`, { body: { when, tz: f.tz } }); if (f.when === when) { f.answer = a; delete f.error.when; } }
    catch (e) {
      const fault = (e as { field?: string }).field === "when";
      if (fault && s.typing) await new Promise<void>((r) => held.push(r));
      if (f.when !== when) return;
      f.answer = null; delete f.error.when;
      if (fault) { f.error.when = (e as Error).message; f.left.when = true; }
    }
  }
  const waitSlow = () => { clearTimeout(slow); slow = setTimeout(() => { if (s.load === "first") s.load = "slow"; }, SLOW_MS); };
  const tick = () => { clearTimeout(timer); if (watching()) timer = setTimeout(async () => { if (!document.hidden) await s.refresh(); tick(); }, POLL_MS); };

  watch(() => [s.form, s.form?.when] as const, ([f, when], [was]) => {
    clearTimeout(ask);
    if (!f || f !== was) return rest();
    if (!when!.trim()) delete f.error.when; // an emptied field has no old fault
    clearTimeout(idle); s.typing = true; idle = setTimeout(rest, SAY_MS); ask = setTimeout(preview, ASK_MS);
  });
  for (const k of ["name", "prompt"] as const) watch(() => s.form?.[k], () => { if (s.form) delete s.form.error[k]; });
  watch(name, () => { Object.assign(s, { load: "first", jobs: [], others: [], runs: {}, open: 0, all: false, ask: 0, lit: 0 }); gen++; waitSlow(); void s.refresh(); }, { immediate: true }); // also behind another tab: its label has the count
  watch(watching, (on) => { if (on) void s.refresh(); else s.ask = 0; tick(); }, { immediate: true });
  onBeforeUnmount(() => { clearTimeout(timer); clearTimeout(slow); clearTimeout(ask); clearTimeout(idle); });
  return s;
}
export type Schedules = ReturnType<typeof useSchedules>;
