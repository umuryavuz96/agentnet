// G578 (AGENT-683): a hidden tab or a lost stream gets no `work` event, and the server replays none. The next `hello` must read again.
import { expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const S = await import("./store");
const gp = await import("./goalPanel");
const { helloed } = await import("../frames");

const head = (rev: number) => ({ id: 1, kind: "tracked", title: "W1", agent: null, chats: [], status: "open", statusAt: 1, rev, chip: { label: "W1", questions: 0, percent: null }, run: null });
const row = { id: 1, title: "W1", state: "active", chip: head(1).chip, chats: [], tabs: [] };
const panel = (title: string) => ({ head: { id: 7, title, tracked: null, tickets: [], agents: [] }, jobs: [], tabs: [] });

test("a hello after a gap reads the heads and the shown goal again, and an open view of a moved work reads again", async () => {
  const real = globalThis.fetch;
  let rev = 1, title = "old";
  globalThis.fetch = (async (u: unknown) => Response.json(String(u).includes("works/G7") ? panel(title) : String(u).endsWith("usage") ? {} : { works: [row], heads: [head(rev)], suggestions: [] })) as never;
  try {
    S.resetWorks();
    await S.loadWorks();
    gp.setShownGoal(7); await gp.loadGoalPanel(7);
    gp.goalPanels.byId[8] = panel("cached") as never;
    expect([S.workHead(1)!.rev, S.revOf(1, "graph")]).toEqual([1, 0]);
    rev = 4; title = "new"; // the agent posted a revision while the stream was closed
    helloed(); await Bun.sleep(30);
    expect(S.workHead(1)!.rev).toBe(4);
    expect(S.revOf(1, "graph")).toBeGreaterThan(0);
    expect(gp.goalPanels.byId[7]!.head.title).toBe("new");
    expect(gp.goalPanels.byId[8]).toBeUndefined();
    const seen = S.revOf(1, "graph");
    helloed(); await Bun.sleep(30); // nothing moved: the view does not read again
    expect(S.revOf(1, "graph")).toBe(seen);
  } finally { globalThis.fetch = real; gp.setShownGoal(null); }
});
