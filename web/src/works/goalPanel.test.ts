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
