import { afterAll, afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { effectScope, nextTick, ref } from "vue";
import type { AgentRow } from "../../net";
import type { Job } from "./useSchedules";

const g = globalThis as Record<string, unknown>, was = { location: g.location, document: g.document, fetch: g.fetch };
g.location = { href: "http://agentnet.test/", hash: "", pathname: "/" }; g.document = { hidden: false, addEventListener() {} };
/** The service: what it answers to a call, by "METHOD path". */
let replies: Record<string, (body: unknown) => unknown> = {}, calls: string[] = [];
const no = (status: number, b: object) => ({ status, b });
g.fetch = async (u: string, i: { method: string; body?: string }) => {
  const k = `${i.method} ${decodeURIComponent(u).replace(/^\/v1\/panel/, "")}`; calls.push(k);
  const r = replies[k]?.(i.body ? JSON.parse(i.body) : undefined) ?? {};
  if (r instanceof Error) throw r;
  const bad = r as { status?: number; b?: object }, status = bad.b ? bad.status! : 200;
  return { ok: status < 400, status, json: async () => bad.b ?? r };
};
const { useSchedules, agentIs, errorsOf, ASK_MS, SAY_MS } = await import("./useSchedules");
const { day, dayIn, dur, took } = await import("./when");
const { NAME_MAX } = await import("../../../../src/net/scheduleTime");
const { toastMsg, runToastAction } = await import("../../ui/api");
afterAll(() => { Object.assign(g, was); });

const job = (id: number, o: Partial<Job> = {}): Job => ({ id, agent: "a-1", name: `Job ${id}`, cron: "0 8 * * *", text: "every day at 08:00", tz: "Europe/Amsterdam", prompt: "Do it", state: "on", pausedWhy: null, nextAt: 1, createdAt: 1, updatedAt: 1, lastRun: null, ...o });
const advance = async (ms: number) => { await nextTick(); jest.advanceTimersByTime(ms); for (let i = 0; i < 8; i++) await Promise.resolve(); await nextTick(); };
const rest = () => advance(5);
const LIST = "GET /schedules?agent=a-1";
async function mount(agent: "ok" | "stopped" | "gone" = "ok") {
  const scope = effectScope(), name = ref("a-1"), on = ref(false);
  const warn = console.warn; console.warn = () => {}; // onBeforeUnmount outside a component
  const s = scope.run(() => useSchedules(() => name.value, () => on.value, () => agent))!; console.warn = warn;
  await rest(); return { s, name, on, scope };
}
beforeEach(() => { jest.useFakeTimers(); calls = []; replies = { [LIST]: () => ({ jobs: [job(1), job(2)] }), "GET /agents/a-1/schedules": () => ({ schedules: [] }), "GET /schedules/1": () => ({ runs: [] }) }; });
afterEach(() => jest.useRealTimers());

describe("times", () => {
  const now = Date.UTC(2026, 11, 12, 22, 30); // 23:30 in Amsterdam, 12 December
  test("a day reads on the clock of the job's zone", () => {
    expect(day(now + 3600_000, now, "Europe/Amsterdam")).toBe("Tomorrow at 00:30");
    expect(day(now + 3600_000, now, "UTC")).toBe("Today at 23:30");
    expect(dayIn(now - 86_400_000, now, "UTC")).toBe("yesterday at 22:30");
    expect(day(now + 3 * 86_400_000, now, "UTC")).toBe("Tue 15 Dec at 22:30");
  });
  test("a day of another year has its year, tomorrow has not", () => {
    expect(day(Date.UTC(2027, 11, 12, 8), now, "UTC")).toBe("Sun 12 Dec 2027 at 08:00"); expect(day(Date.UTC(2026, 11, 25, 8), now, "UTC")).toBe("Fri 25 Dec at 08:00");
    expect(day(Date.UTC(2027, 0, 1, 8), Date.UTC(2026, 11, 31, 8), "UTC")).toBe("Tomorrow at 08:00");
  });
  test("the day after a clock change is tomorrow", () => expect(day(Date.UTC(2027, 2, 28, 6), Date.UTC(2027, 2, 27, 22, 30), "Europe/Amsterdam")).toBe("Tomorrow at 08:00"));
  test("lengths", () => { expect([dur(48_000), dur(7_500_000), dur(190_000_000)]).toEqual(["48s", "2h 5m", "2d 4h"]); expect([took(48_000), took(72_000), took(3_900_000)]).toEqual(["48s", "1m 12s", "1h 5m"]); });
});

describe("what the row says about the agent", () => {
  const is = (state: string) => agentIs({ presence: { state } } as unknown as AgentRow, true);
  test("stopped, gone, lost and running", () => expect(["stopped", "retired", "lost", "failed", "running", "starting", "restarting"].map(is)).toEqual(["stopped", "gone", "lost", "lost", "ok", "ok", "ok"]));
  test("no row: gone, but only after the stream's first frame", () => { expect(agentIs(null, true)).toBe("gone"); expect(agentIs(null, false)).toBe("ok"); });
});

describe("the list", () => {
  test("the count of the tab is every row: the owner's jobs and the ones the agent set itself", async () => {
    replies["GET /agents/a-1/schedules"] = () => ({ schedules: [{ id: "c", kind: "session-cron", label: "x", canRun: false }] });
    expect((await mount()).s.count).toBe(3);
  });
  test("a failed first load says so; a failed later one keeps the list", async () => {
    replies[LIST] = () => new TypeError("down");
    const { s } = await mount(); expect(s.load).toBe("error");
    replies[LIST] = () => ({ jobs: [job(1)] }); s.retry(); await rest(); expect([s.load, s.jobs.length]).toEqual(["ok", 1]);
    replies[LIST] = () => new TypeError("down"); await s.refresh(); expect([s.load, s.jobs.length]).toEqual(["ok", 1]);
  });
  test("a list asked before an action does not undo it", async () => {
    const { s } = await mount(); let answer = (_: unknown) => {};
    const real = g.fetch as (u: string, i: object) => Promise<unknown>;
    g.fetch = (u: string, i: { method: string }) => (u.includes("?agent=") ? new Promise((r) => { answer = () => r({ ok: true, status: 200, json: async () => ({ jobs: [job(1)] }) }); }) : real(u, i));
    const read = s.refresh();
    replies["POST /schedules/1/pause"] = () => ({ job: job(1, { state: "paused", nextAt: null }) });
    await s.turn(s.jobs[0]!, false); answer(0); await read; g.fetch = real;
    expect(s.jobs[0]!.state).toBe("paused");
  });
  test("a refused switch goes back and the toast has the service's words", async () => {
    const { s } = await mount(); replies["POST /schedules/1/pause"] = () => no(409, { detail: "There is no such job." });
    await s.turn(s.jobs[0]!, false);
    expect(s.jobs[0]!.state).toBe("on"); expect(toastMsg.text).toBe("Not paused. There is no such job.");
  });
  test("Run now is off while a run waits or runs, and for a stopped or gone agent", async () => {
    const run = (state: string) => job(1, { lastRun: { state } as Job["lastRun"] });
    const { s } = await mount(); expect(["waiting", "running", "ran", "missed", "failed"].map((x) => s.canRun(run(x)))).toEqual([false, false, true, true, true]);
    for (const a of ["stopped", "gone"] as const) expect((await mount(a)).s.canRun(job(1))).toBe(false);
  });
  test("a delete that fails keeps the job and says why", async () => {
    const { s } = await mount(); s.askDelete(1); replies["DELETE /schedules/1"] = () => new TypeError("down"); await s.remove();
    expect([s.jobs.length, s.ask, s.askFail]).toEqual([2, 1, "Not deleted. The service did not answer."]);
    replies["DELETE /schedules/1"] = () => ({ deleted: 1 }); await s.remove(); expect([s.jobs.length, s.ask]).toEqual([1, 0]);
  });
});

describe("the form", () => {
  test("empty fields are said at once and nothing is sent", async () => {
    const { s } = await mount(); s.edit(null); calls = []; await s.save();
    expect(calls).toEqual([]); expect(s.form!.left).toEqual({ name: true, when: true, prompt: true }); s.close();
  });
  test("a refusal goes to its field, word for word; it stays until the new time has its answer", async () => {
    const { s } = await mount(); s.edit(null); Object.assign(s.form!, { name: "n", when: "0 25 * * *", prompt: "p" }); await nextTick();
    replies["POST /schedules"] = () => no(422, { field: "when", detail: "The hour is 25. It must be 0 to 23." }); await s.save();
    expect([s.form!.error.when, s.form!.fail, s.form!.saving]).toEqual(["The hour is 25. It must be 0 to 23.", "", false]);
    replies["POST /schedules/preview"] = () => ({ cron: "0 2 * * *", text: null, tz: "UTC", next: [] });
    s.form!.when = "0 2 * * *"; await nextTick(); expect(s.form!.error.when).toBe("The hour is 25. It must be 0 to 23.");
    await advance(ASK_MS + 50); expect(s.form!.error.when).toBeUndefined(); s.close();
  });
  test("a wrong time says its fault while the field has the focus, after a pause; an old fault never stops Save", async () => {
    const { s } = await mount(); s.edit(null); Object.assign(s.form!, { name: "n", prompt: "p" }); await nextTick();
    replies["POST /schedules/preview"] = () => no(422, { field: "when", detail: "Wrong." }); s.form!.when = "every 7 hours";
    await advance(ASK_MS + 50); expect(s.form!.left.when).toBeUndefined(); // half a word is not wrong yet
    await advance(SAY_MS); expect([s.form!.left.when, errorsOf(s.form!).when]).toEqual([true, "Wrong."]);
    replies["POST /schedules"] = () => ({ job: job(8) }); s.form!.when = "every 6 hours"; await s.save(); expect(s.form).toBeNull();
  });
  test("a name over the limit is said and not sent; spaces at the ends do not count", async () => {
    const { s } = await mount(); s.edit(null); Object.assign(s.form!, { name: "x".repeat(NAME_MAX) + "  ", when: "every hour", prompt: "p" }); expect(errorsOf(s.form!).name).toBe("");
    s.form!.name = "x".repeat(NAME_MAX + 9); expect(errorsOf(s.form!).name).toBe("The name has 89 characters. It can have 80 at most."); calls = []; await s.save(); expect(calls).toEqual([]); s.close();
  });
  test("no answer keeps the text; the next try saves, lights the row and closes", async () => {
    const { s } = await mount(); s.edit(null); Object.assign(s.form!, { name: " n ", when: "every hour", prompt: "p" });
    replies["POST /schedules"] = () => new TypeError("down"); await s.save();
    expect(s.form!.fail).toBe("Not saved. The service did not answer. Your text is still here."); expect(s.form!.name).toBe(" n ");
    let sent: unknown; replies["POST /schedules"] = (b) => { sent = b; return { job: job(7) }; }; await s.save();
    expect(sent).toEqual({ agent: "a-1", name: "n", when: "every hour", prompt: "p" }); expect([s.form, s.lit, s.jobs.length]).toEqual([null, 7, 3]);
  });
  test("a change sends the changed fields only", async () => {
    const { s } = await mount(); s.edit(s.jobs[0]!); s.form!.name = "New name";
    let sent: unknown; replies["PATCH /schedules/1"] = (b) => { sent = b; return { job: job(1, { name: "New name" }) }; }; await s.save();
    expect(sent).toEqual({ name: "New name" }); expect(s.jobs[0]!.name).toBe("New name");
  });
  test("typed text is not lost: Undo after Cancel, and a look at another agent", async () => {
    const { s, name } = await mount(); s.edit(null); s.form!.name = "half"; s.cancel(); expect([s.form, toastMsg.text]).toEqual([null, "Schedule not saved"]);
    runToastAction(); expect(s.form!.name).toBe("half");
    name.value = "b-2"; await nextTick(); expect(s.form).toBeNull(); name.value = "a-1"; await nextTick(); expect(s.form!.name).toBe("half");
    s.form!.name = ""; toastMsg.text = ""; s.cancel(); expect(toastMsg.text).toBe(""); // nothing typed: no question
  });
});

describe("typing in When", () => {
  const sleep = advance;
  const red = (s: Awaited<ReturnType<typeof mount>>["s"]) => s.errors(s.form!).when;
  /** The service knows "weekdays at HH:MM" only: every shorter text of it is a fault, as on the live page. */
  async function open() {
    const { s } = await mount(); s.edit(null); await nextTick();
    replies["POST /schedules/preview"] = (b) => { const w = (b as { when: string }).when; return /^weekdays at \d\d:\d\d$/.test(w) ? { cron: "30 9 * * 1-5", text: null, tz: "UTC", next: [] } : no(422, { field: "when", detail: `Not a time: ${w}` }); };
    return s;
  }
  for (const ms of [100, 250, 400]) test(`no red on a half word at ${ms} ms per key, also in a field that was red before`, async () => {
    const s = await open();
    s.form!.when = "x"; await nextTick(); s.leave(); await sleep(ASK_MS + 50); expect(red(s)).toBe("Not a time: x");
    s.form!.when = ""; await nextTick();
    const seen: string[] = [], text = "weekdays at 09:30";
    for (let i = 1; i <= text.length; i++) { s.form!.when = text.slice(0, i); for (let t = 0; t < ms; t += 25) { await sleep(25); if (red(s)) seen.push(s.form!.when); } }
    await sleep(ASK_MS + 60);
    expect([seen, red(s)]).toEqual([[], ""]);
    expect(s.form!.answer?.cron).toBe("30 9 * * 1-5"); s.close();
  }, 20000);
  test("red comes after 1 s with no key; a red that shows stays while you correct it; a good time clears it at once", async () => {
    const s = await open();
    s.form!.when = "weekdays at 9"; await sleep(SAY_MS - 150); expect(red(s)).toBe("");
    await sleep(300); expect(red(s)).toBe("Not a time: weekdays at 9");
    s.form!.when = "weekdays at 09:3"; await sleep(ASK_MS + 60); expect(red(s)).toBe("Not a time: weekdays at 9");
    s.form!.when = "weekdays at 09:30"; await sleep(ASK_MS + 60); expect(red(s)).toBe(""); s.close();
  });
  test("leaving the field shows the fault at once, also before the service has answered", async () => {
    const s = await open();
    s.form!.when = "weekdays at"; await sleep(ASK_MS + 60); expect(red(s)).toBe("");
    s.leave(); await sleep(5); expect(red(s)).toBe("Not a time: weekdays at");
    s.form!.when = ""; await nextTick(); expect(red(s)).toBe(""); // emptied to type again: not red while the keys come
    s.form!.when = "zz"; await nextTick(); s.leave(); await sleep(ASK_MS + 60); expect(red(s)).toBe("Not a time: zz"); s.close();
  });
});

describe("the tab", () => {
  const src = (f: string) => Bun.file(new URL(f, import.meta.url)).text();
  test('"No schedules yet" shows only when there is no row at all', async () => expect(await src("./SchedulesTab.vue")).toContain('v-else-if="!s.count" class="em"'));
  test("the Name fault takes the place of its hint line, so no field below moves", async () => {
    const form = await src("./ScheduleForm.vue");
    expect(form).toMatch(/<p v-if="err\.name"[^\n]*class="e"[^\n]*\n\s*<p v-else[^>]*class="hint">Up to \{\{ NAME_MAX \}\} characters\./);
  });
});
