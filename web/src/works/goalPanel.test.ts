import { expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const gp = await import("./goalPanel");

const panel = (id: number, rows = 1) => ({ head: { id, title: `G${id}`, tracked: null, tickets: [], agents: [] }, jobs: [],
  tabs: [{ id: "work", label: "Work", head: true, count: null, rows: [], next_cursor: null }, { id: "files", label: "Files", head: false, count: rows, rows: Array.from({ length: rows }, (_, k) => ({ id: k + 1, kind: "file", key: `/f${k}` })), next_cursor: null }] });

test("a bind on the shown goal moves its tab's rev and reads the panel once; a bind on another goal only drops its cache", async () => {
  const asked: string[] = [];
  let n = 1;
  const get = (async (p: string) => { asked.push(p); return panel(7, n); }) as never;
  gp.setShownGoal(7);
  await gp.loadGoalPanel(7, get);
  expect(gp.tabRows(7, "files").count).toBe(1);
  n = 2;
  gp.applyArtifactEvent({ goal: 7, tab: "files" }, get); gp.applyArtifactEvent({ goal: 7, tab: "files" }, get);
  expect(gp.goalRevOf(7, "files")).toBe(2);
  await Bun.sleep(300);
  expect(asked).toEqual(["v1/panel/works/G7", "v1/panel/works/G7"]);
  expect(gp.tabRows(7, "files").count).toBe(2);
  gp.goalPanels.byId[8] = panel(8) as never;
  gp.applyArtifactEvent({ goal: 8, tab: "files" }, get);
  await Bun.sleep(300);
  expect(asked.length).toBe(2); expect(gp.goalPanels.byId[8]).toBeUndefined();
});

test("a work page link w<n> opens its goal's panel, or the work's own when it has no goal", async () => {
  const get = (async (p: string) => (p.endsWith("W2") ? panel(537) : { work: { id: 3 } })) as never;
  expect(await gp.goalKeyOfWork("w2", get)).toBe("g537");
  expect(await gp.goalKeyOfWork("w3", get)).toBe("3");
  expect(await gp.goalKeyOfWork("g3", get)).toBeNull();
});

test("a read that fails shows the error; the next read clears it at once (no stale error); a stream hello reads it again", async () => {
  const { helloed } = await import("../frames");
  const realFetch = globalThis.fetch;
  let up = false; const asked: string[] = [];
  globalThis.fetch = (async (u: string) => { asked.push(String(u)); if (!up) throw new TypeError("Failed to fetch"); return new Response(JSON.stringify(panel(31))); }) as typeof fetch;
  try {
    expect(await gp.loadGoalPanel(31)).toBe(false);
    expect(gp.goalPanels.failed[31]).toBe(true);
    // Try again while the service is still gone: the error goes while the read runs (shape shows loading), then comes back
    const again = gp.loadGoalPanel(31);
    expect(gp.goalPanels.failed[31]).toBe(false);
    expect(await again).toBe(false);
    expect(gp.goalPanels.failed[31]).toBe(true);
    // the service is back: the stream's hello reads the failed panel again, with no click
    up = true; asked.length = 0;
    helloed();
    await Bun.sleep(5);
    expect(asked.some((u) => u.endsWith("v1/panel/works/G31"))).toBe(true);
    expect(gp.goalPanels.failed[31]).toBe(false);
    expect(gp.goalPanels.byId[31]?.head.id).toBe(31);
    // a hello with nothing failed reads nothing
    asked.length = 0; helloed(); await Bun.sleep(5);
    expect(asked.filter((u) => u.includes("/G31"))).toEqual([]);
  } finally { globalThis.fetch = realFetch; }
});
