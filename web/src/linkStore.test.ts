import { expect, test } from "bun:test";

// the page's request helper reads its own address when it is loaded
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { KEEP_MS, linkMetaOf, linkVersion, putLinks, wantLink } = await import("./linkStore");
const { knownRef } = await import("./refLookup");

test("an address is asked once, kept ten minutes, and the version moves only when something new arrived", async () => {
  const asked: string[] = [];
  let t = 1_000, title = "Notes";
  const get = (async (path: string) => { asked.push(path); return { title }; }) as never;
  const at = "https://example.com/notes?a=1", v = linkVersion.value;
  await Promise.all([wantLink(at, "pm-1", get, () => t), wantLink(at, "pm-1", get, () => t)]);
  expect(asked).toEqual([`v1/panel/link?url=${encodeURIComponent(at)}`]);
  expect([linkMetaOf(at), linkVersion.value]).toEqual([{ title: "Notes" }, v + 1]);
  t += KEEP_MS - 1; await wantLink(at, "pm-1", get, () => t);
  expect(asked).toHaveLength(1);
  t += 2; await wantLink(at, "pm-1", get, () => t);
  expect([asked.length, linkVersion.value]).toEqual([2, v + 1]);
  title = "Notes, v2"; t += KEEP_MS; await wantLink(at, "pm-1", get, () => t);
  expect([linkMetaOf(at)?.title, linkVersion.value]).toEqual(["Notes, v2", v + 2]);
});

test("a failed read leaves the chip as it was", async () => {
  const at = "https://example.com/gone", v = linkVersion.value;
  await wantLink(at, "pm-1", (async () => { throw new Error("404"); }) as never);
  expect([linkMetaOf(at), linkVersion.value]).toEqual([{}, v]);
});

test("a pull request's title comes from the reference read of its repository", async () => {
  const asked: string[] = [], at = "https://github.com/o/r/pull/77";
  await wantLink(at, "pm-1", (async (path: string) => { asked.push(path); return { available: true, kind: "pr", repo: "o/r", pr: { title: "Chips" } }; }) as never);
  expect(linkMetaOf(at)).toEqual({ title: "Chips" });
  expect(asked[0]).toContain("v1/panel/agents/pm-1/ref?kind=pr&id=77");
  expect(asked[0]).toContain("repo=o%2Fr");
});

test("every link to one pull request is one read, and its card is there for the hover", async () => {
  const asked: string[] = [];
  const get = (async (path: string) => { asked.push(path); return { available: true, kind: "pr", repo: "o/r", freshMs: KEEP_MS, pr: { title: "One" } }; }) as never;
  await Promise.all(["https://github.com/o/r/pull/88", "https://github.com/O/R/pull/88/files", "https://github.com/o/r/pull/88#discussion_r1"].map((at) => wantLink(at, "pm-1", get)));
  await wantLink("https://github.com/o/r/pull/88", "pm-2", get);
  expect(asked).toHaveLength(1);
  expect(linkMetaOf("https://github.com/o/r/pull/88/commits")).toEqual({ title: "One" });
  expect(knownRef("pm-3", "pr", "88", "o/r")).toMatchObject({ available: true });
});

test("a page is kept as long as the service says, under its address without the #part", async () => {
  const asked: string[] = [];
  let t = 5_000;
  const get = (async (path: string) => { asked.push(path); return { title: "Doc", freshMs: 2_000 }; }) as never;
  await wantLink("https://example.com/doc#one", "pm-1", get, () => t);
  await wantLink("https://example.com/doc#two", "pm-1", get, () => t);
  expect([asked.length, linkMetaOf("https://example.com/doc#two")]).toEqual([1, { title: "Doc" }]);
  t += 2_000; await wantLink("https://example.com/doc", "pm-1", get, () => t);
  expect(asked).toHaveLength(2);
});

test("a ticket read that found no card is asked again when it goes stale, and the card then fills the chip", async () => {
  const at = "https://example.atlassian.net/browse/ABC-901", v = linkVersion.value;
  let t = 5_000, calls = 0;
  const get = (async () => (++calls < 3 ? { freshMs: 45_000 } : { title: "Late", status: "To Do", owner: "Sam", type: "Epic", mcp: true, freshMs: 60_000 })) as never;
  const timers: { fn: () => void; ms: number }[] = [], later = (fn: () => void, ms: number) => { timers.push({ fn, ms }); };
  await wantLink(at, "pm-1", get, () => t, later);
  expect([calls, linkMetaOf(at)?.mcp, timers.length]).toEqual([1, undefined, 1]);
  expect(timers[0]!.ms).toBeGreaterThanOrEqual(45_000);
  for (let i = 0; i < 2; i++) { const { fn, ms } = timers.shift()!; t += ms; fn(); await Bun.sleep(5); }
  expect([calls, linkMetaOf(at)?.type, timers.length, linkVersion.value]).toEqual([3, "Epic", 0, v + 1]);
});

test("a ticket that misses five times still fills the chip when the card comes on the sixth read, with a wait of one minute at most", async () => {
  const at = "https://example.atlassian.net/browse/ABC-902", v = linkVersion.value;
  let t = 9_000, calls = 0;
  const timers: { fn: () => void; ms: number }[] = [];
  const get = (async () => (++calls < 6 ? { freshMs: 45_000 } : { title: "After restart", type: "Story", mcp: true, freshMs: 60_000 })) as never;
  await wantLink(at, "pm-1", get, () => t, (fn, ms) => { timers.push({ fn, ms }); });
  const waits: number[] = [];
  for (let i = 0; i < 8 && timers.length; i++) { const { fn, ms } = timers.shift()!; waits.push(ms); t += ms; fn(); await Bun.sleep(5); }
  expect([calls, linkMetaOf(at)?.type, timers.length, linkVersion.value]).toEqual([6, "Story", 0, v + 1]);
  expect(waits.map((w) => Math.round(w / 1000))).toEqual([45, 60, 60, 60, 60]);
});

test("a ticket read that fails while the service restarts is asked again within a minute, not after ten", async () => {
  const at = "https://example.atlassian.net/browse/ABC-903";
  let t = 1_000, calls = 0;
  const timers: { fn: () => void; ms: number }[] = [];
  const get = (async () => { if (++calls === 1) throw new Error("no service"); return { title: "Back", type: "Bug", mcp: true, freshMs: 60_000 }; }) as never;
  await wantLink(at, "pm-1", get, () => t, (fn, ms) => { timers.push({ fn, ms }); });
  expect(timers.map((x) => Math.round(x.ms / 1000))).toEqual([45]);
  const { fn, ms } = timers.shift()!; t += ms; fn(); await Bun.sleep(5);
  expect([calls, linkMetaOf(at)?.type, timers.length]).toEqual([2, "Bug", 0]);
});

test("a chip drawn again while it waits starts no second timer", async () => {
  const at = "https://example.atlassian.net/browse/ABC-904";
  let t = 1_000, calls = 0;
  const timers: { fn: () => void; ms: number }[] = [];
  const get = (async () => { calls++; return { freshMs: 45_000 }; }) as never;
  const draw = () => wantLink(at, "pm-1", get, () => t, (fn, ms) => { timers.push({ fn, ms }); });
  await draw();
  let { fn, ms } = timers.shift()!; t += ms; fn(); await Bun.sleep(5); // second miss: the wait is now a minute
  t += 46_000; await draw(); // the service's own 45 s are over, the wait is not
  expect([calls, timers.length]).toEqual([2, 1]);
});

test("a pull request has its own read: it starts no retry timer", async () => {
  const timers: unknown[] = [];
  const get = (async () => ({ available: true, kind: "pr", repo: "o/r", pr: { title: "No loop" } })) as never;
  await wantLink("https://github.com/o/r/pull/905", "pm-1", get, () => 1_000, (fn) => { timers.push(fn); });
  expect(timers).toHaveLength(0);
});

test("the word that a thing is missing draws the chat again", async () => {
  const at = "https://example.atlassian.net/browse/ABC-99999", v = linkVersion.value;
  await wantLink(at, "pm-1", (async () => ({ missing: true })) as never, () => 1_000, () => 0);
  expect([linkMetaOf(at)?.missing, linkVersion.value]).toEqual([true, v + 1]);
});

test("an old card of a feed item fills the chip and is read again at once; the same words do not redraw", async () => {
  const at = "https://example.atlassian.net/browse/ABC-911", asked: string[] = [];
  putLinks([{ links: { [at]: { title: "Fix it", old: true } } }]);
  const v = linkVersion.value;
  expect(linkMetaOf(at)).toEqual({ title: "Fix it", mcp: true });
  await wantLink(at, "pm-1", (async (path: string) => { asked.push(path); return { title: "Fix it", mcp: true, freshMs: 60_000 }; }) as never);
  expect([asked.length, linkVersion.value]).toEqual([1, v]);
  putLinks([{ links: { [at]: { title: "Older words", old: true } } }]); // a later page of history
  expect([linkMetaOf(at)?.title, linkVersion.value]).toEqual(["Fix it", v]);
});

test("the answer that there is no such thing removes an old card", async () => {
  const at = "https://example.atlassian.net/browse/ABC-912";
  putLinks([{ links: { [at]: { title: "Removed", old: true } } }]);
  const v = linkVersion.value;
  await wantLink(at, "pm-1", (async () => ({ missing: true, freshMs: 45_000 })) as never, Date.now, () => {});
  expect([linkMetaOf(at), linkVersion.value]).toEqual([{ missing: true }, v + 1]);
});

test("a card that came before the page knew its site is found once the sites arrive, by either way", async () => {
  const { loadSites, putSites } = await import("./linkStore");
  const { setSiteHosts, setSiteKeys } = await import("../../plugin/shared/providers");
  const sites = (host: string) => ({ hosts: [{ provider: "plane", host }], keys: {} });
  const card = { title: "Early", status: "Todo" };
  try {
    for (const [host, say] of [["one.example.net", (h: string) => loadSites((async () => sites(h)) as never)], ["two.example.net", async (h: string) => putSites(sites(h))]] as const) {
      const at = `https://${host}/acme/browse/ABC-7`;
      putLinks([{ links: { [at]: card } }]);
      const v = linkVersion.value;
      await say(host);
      expect(linkMetaOf(at)).toEqual({ ...card, mcp: true });
      expect(linkVersion.value).toBeGreaterThan(v);
      const same = linkVersion.value;
      await say(host);
      expect(linkVersion.value).toBe(same); // the same sites again draw nothing again
    }
  } finally { setSiteHosts([]); setSiteKeys({}); }
});
