// A statement or a loop turn that holds the service is named in the log (G587): its SQL, its caller and its ms.
import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { blockedBy, held, slowSql, watchLoop, type Blocked, type Slow } from "./slowLog";

test("a slow statement is told with its SQL and the line that ran it", () => {
  const told: Slow[] = [], d = slowSql(new Database(":memory:"), 0, (s) => told.push(s));
  d.run("CREATE TABLE t (n INTEGER)"); d.query("INSERT INTO t VALUES (?)").run(1);
  expect(d.query("SELECT n FROM t").all()).toEqual([{ n: 1 }]);
  expect(d.query("SELECT n FROM t").get()).toEqual({ n: 1 });
  expect(told.map((s) => s.sql)).toEqual(["CREATE TABLE t (n INTEGER)", "INSERT INTO t VALUES (?)", "SELECT n FROM t", "SELECT n FROM t"]);
  expect(told.every((s) => s.at.includes("slowLog.test.ts:"))).toBe(true);
});
test("a fast statement is not told", () => {
  const told: Slow[] = [], d = slowSql(new Database(":memory:"), 60_000, (s) => told.push(s));
  d.query("SELECT 1").all();
  expect(told).toEqual([]);
});
test("a late tick is a blocked loop; a tick on time is not", () => {
  expect(blockedBy(1000, 1100, 100, 100)).toBe(null);
  expect(blockedBy(1000, 1500, 100, 100)).toBe(400);
});
test("prepare, run and exec are timed too, once each, and quoted values are left out", () => {
  const told: Slow[] = [], d = slowSql(new Database(":memory:"), 0, (s) => told.push(s));
  d.exec("CREATE TABLE t (s TEXT)"); d.run("INSERT INTO t VALUES ('secret')"); d.prepare("SELECT s FROM t").all(); d.query("SELECT 2").get();
  expect(told.map((s) => s.sql)).toEqual(["CREATE TABLE t (s TEXT)", "INSERT INTO t VALUES ('?')", "SELECT s FROM t", "SELECT 2"]);
  expect(told.every((s) => s.at.includes("slowLog.test.ts:"))).toBe(true);
});
test("a request or tick is named for its synchronous part only, over the limit only", async () => {
  const told: string[] = [], tell = (name: string) => told.push(name);
  expect(held("tick a", () => 5, 0, tell)).toBe(5);
  held("tick b", () => 5, 60_000, tell);
  await held("GET /x", async () => { await Bun.sleep(1); }, 0, tell);
  expect(told).toEqual(["tick a", "GET /x"]);
});

test("a loop blocked line tells our own work from a wait", async () => {
  const told: Blocked[] = [], t = watchLoop((b) => told.push(b));
  try {
    await Bun.sleep(150);
    told.length = 0;
    const end = process.cpuUsage().user + 300_000;
    while (process.cpuUsage().user < end);
    await Bun.sleep(150);
    Bun.sleepSync(400);
    await Bun.sleep(150);
  } finally { clearInterval(t); }
  const [work, wait] = told;
  expect(work!.cpu_ms).toBeGreaterThanOrEqual(250);
  expect(wait!.duration_ms).toBeGreaterThanOrEqual(250);
  expect(wait!.cpu_ms).toBeLessThan(100);
});

const burn = (cpuMs: number) => { const end = process.cpuUsage().user + cpuMs * 1000; while (process.cpuUsage().user < end); };
function burnAfterAwait() { burn(300); }

test("a loop blocked line names the route and the code that ran after an await", async () => {
  const told: Blocked[] = [], d = slowSql(new Database(":memory:"), 60_000), t = watchLoop((b) => told.push(b));
  let open = () => {};
  const idle = held("GET /idle", () => new Promise<void>((r) => { open = r; }), 60_000);
  try {
    await Bun.sleep(150);
    told.length = 0;
    await held("GET /busy", async () => { await Bun.sleep(5); d.query("SELECT 1").all(); burnAfterAwait(); }, 60_000);
    await Bun.sleep(150);
  } finally { clearInterval(t); open(); await idle; }
  const b = told.find((x) => x.cpu_ms >= 250)!;
  expect(b.running).toContain("GET /busy");
  expect(b.running).toContain("GET /idle");
  expect(b.sql_by!.join()).toContain("GET /busy");
  expect(b.sql_by!.join()).not.toContain("GET /idle");
  expect(b.code_sampled!.join()).toContain("burnAfterAwait core/slowLog.test.ts:");
}, 20_000);
