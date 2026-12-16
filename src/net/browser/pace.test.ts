// AGENT-1238: the live picture follows its reader: quality from the time a frame needs to leave, size from the viewer's box,
// Chrome's next frame only after the viewers took the last one. No Chrome: a fake control line.
import { expect, test } from "bun:test";
import { ACK_LIMIT_MS, castParams, Pace, QUALITIES, sizeFor, sizeFrom } from "./pace";
import { pictureResponse, TabWatch } from "./watch";
import type { Cdp, CdpMessage } from "./types";

test("a viewer's size is clamped and rounded up; Chrome gets the biggest of all viewers, the full size when one asks nothing", () => {
  expect(sizeFrom("1000", "500")).toEqual({ w: 1024, h: 512 });
  expect(sizeFrom(5000, 5000)).toEqual({ w: 1600, h: 1000 });
  expect(sizeFrom(10, 10)).toEqual({ w: 320, h: 200 });
  expect(sizeFrom("x", 100)).toBeNull(); expect(sizeFrom(undefined, undefined)).toBeNull(); expect(sizeFrom(-5, 100)).toBeNull();
  expect(sizeFor([{ w: 640, h: 400 }, { w: 960, h: 320 }])).toEqual({ w: 960, h: 400 });
  expect(sizeFor([{ w: 640, h: 400 }, null])).toEqual({ w: 1600, h: 1000 });
  expect(sizeFor([])).toEqual({ w: 1600, h: 1000 });
  expect(castParams(55, { w: 800, h: 500 })).toEqual({ format: "jpeg", quality: 55, maxWidth: 800, maxHeight: 500, everyNthFrame: 1 });
});

test("quality goes down when frames leave slowly, up when they leave fast, one step each 2 s, never out of the list", () => {
  const p = new Pace(); let t = 0; const feed = (ms: number, n: number) => { let last: number | null = null; for (let i = 0; i < n; i++) { t += 100; last = p.drained(ms, t) ?? last; } return last; };
  expect(p.quality).toBe(QUALITIES[0]);
  expect(feed(10, 50)).toBeNull(); // between FAST and SLOW: stays
  expect(feed(60, 3)).toBe(QUALITIES[1]); // slow: one step
  expect(p.drained(60, t + 100)).toBeNull(); // inside the hold time
  for (let i = 0; i < 10; i++) feed(60, 25);
  expect(p.quality).toBe(QUALITIES.at(-1)!); // the floor
  for (let i = 0; i < 10; i++) feed(2, 25);
  expect(p.quality).toBe(QUALITIES[0]); // back to the best
});

/** A fake control line: records the calls; the test fires frames. */
function fake() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const cdp: Cdp = { send: async (method, params) => { calls.push({ method, params: params ?? {} }); return {}; }, on: () => () => {} } as Cdp;
  return { cdp, calls, acks: () => calls.filter((c) => c.method === "Page.screencastFrameAck").map((c) => c.params.sessionId), started: () => calls.filter((c) => c.method === "Page.startScreencast").map((c) => c.params) };
}
const b64 = (n: number) => Buffer.from(new Uint8Array(8).fill(n)).toString("base64");
void ({} as CdpMessage);

test("a paced viewer holds the ack until it took the frame; an unpaced one never does", async () => {
  const f = fake(), tab = new TabWatch("b", "t1", "agent", f.cdp, "S");
  let sent: (() => void) | undefined;
  const stop = tab.watch((_j, s) => { sent = s; }, () => {}, { paced: true });
  await Bun.sleep(5);
  tab.frame({ sessionId: 1, data: b64(1) });
  expect(f.acks()).toEqual([]); // held
  sent!(); await Bun.sleep(1);
  expect(f.acks()).toEqual([1]); // taken: acked
  tab.frame({ sessionId: 2, data: b64(2) }); const old = sent!; tab.frame({ sessionId: 3, data: b64(3) });
  old(); await Bun.sleep(1); expect(f.acks()).toEqual([1]); // a newer frame took the place of frame 2: its "sent" counts for nothing
  sent!(); await Bun.sleep(1); expect(f.acks()).toEqual([1, 2, 3]); // the newest left: both acks go together
  tab.frame({ sessionId: 4, data: b64(4) }); expect(f.acks()).toEqual([1, 2, 3]);
  stop(); expect(f.acks()).toEqual([1, 2, 3, 4]); // the last viewer leaves: nothing waits
  const tab2 = new TabWatch("b", "t2", "agent", fake().cdp, "S"), g = fake(); void g; void tab2;
  const u = fake(), tab3 = new TabWatch("b", "t3", "agent", u.cdp, "S"); tab3.watch(() => {}, () => {});
  tab3.frame({ sessionId: 9, data: b64(9) }); expect(u.acks()).toEqual([9]);
  tab.close(); tab2.close(); tab3.close();
});

test("one viewer that never reads does not stall Chrome: the frame is acked after the limit", async () => {
  const f = fake(), tab = new TabWatch("b", "t4", "agent", f.cdp, "S");
  tab.watch(() => {}, () => {}, { paced: true });
  tab.frame({ sessionId: 7, data: b64(7) }); expect(f.acks()).toEqual([]);
  await Bun.sleep(ACK_LIMIT_MS + 80); expect(f.acks()).toEqual([7]);
  tab.close();
});

test("the screencast follows the viewers: size from the biggest box, focus emulation only while somebody watches, quality from the drain time", async () => {
  const f = fake(), tab = new TabWatch("b", "t5", "agent", f.cdp, "S");
  const stop = tab.watch(() => {}, () => {}, { paced: true, size: { w: 640, h: 416 } });
  await Bun.sleep(5);
  expect(f.calls.map((c) => c.method).slice(0, 2)).toEqual(["Emulation.setFocusEmulationEnabled", "Page.startScreencast"]);
  expect(f.started().at(-1)).toMatchObject({ quality: 70, maxWidth: 640, maxHeight: 416 });
  const stop2 = tab.watch(() => {}, () => {}, { paced: true, size: { w: 960, h: 320 } }); await Bun.sleep(5);
  expect(f.started().at(-1)).toMatchObject({ maxWidth: 960, maxHeight: 416 });
  expect(f.calls.at(-2)!.method).toBe("Page.stopScreencast"); // a started screencast keeps its parameters: stop, then start
  stop2(); await Bun.sleep(5); expect(f.started().at(-1)).toMatchObject({ maxWidth: 640 });
  stop(); await Bun.sleep(5);
  expect(f.calls.at(-1)).toMatchObject({ method: "Emulation.setFocusEmulationEnabled", params: { enabled: false } });
  tab.close();
});

test("pictureResponse tells the tab a frame left only when the reader asks for more", async () => {
  let frame: ((j: Uint8Array, s?: () => void) => void) | undefined, opts: unknown;
  const tab = { watch: (fr: typeof frame, _e: unknown, o: unknown) => { frame = fr; opts = o; return () => {}; } } as unknown as Parameters<typeof pictureResponse>[0];
  const ab = new AbortController(), reader = pictureResponse(tab, ab.signal, { w: 640, h: 400 }).body!.getReader();
  expect(opts).toEqual({ paced: true, size: { w: 640, h: 400 } });
  let taken = 0; const one = new Uint8Array(4);
  frame!(one, () => taken++); await Bun.sleep(5); expect(taken).toBe(0); // queued behind the header: not taken
  await reader.read(); await Bun.sleep(5); // header read: pull enqueues the frame
  await reader.read(); await Bun.sleep(5); // frame read: pull says the frame left
  expect(taken).toBe(1);
  ab.abort();
});

/** A still page whose capture makes Chrome paint: the screencast gives the page in its own size after it. `paints: false`: a window Chrome does not paint. */
function stillPage(paints: boolean) {
  const got: string[] = [], b64 = (s: string) => Buffer.from(s).toString("base64");
  let page = "page", tab!: TabWatch, shots = 0;
  const cdp = { send: async (m: string) => {
    if (m === "Page.startScreencast") setTimeout(() => tab.frame({ data: b64(`small ${page}`), sessionId: 1 }), 5);
    if (m !== "Page.captureScreenshot") return {};
    shots++; if (paints) setTimeout(() => tab.frame({ data: b64(`small ${page}`), sessionId: 1 }), 30);
    return { data: b64(`big ${page}`) };
  } } as unknown as Cdp;
  tab = new TabWatch("b", `still-${paints}`, "agent", cdp, "S");
  const stop = tab.watch((j) => got.push(Buffer.from(j).toString()), () => {});
  return { got, stop, tab, shots: () => shots, set: (p: string) => { page = p; } };
}
test("a still page is one picture: the backup capture and the frame it causes never take turns (the picture shook)", async () => {
  const p = stillPage(true); await Bun.sleep(3300); p.stop();
  expect(p.shots()).toBeGreaterThan(0); expect(p.shots()).toBeLessThan(5); // one a second, not ten
  expect(p.got).toEqual(["small page"]);
}, 10_000);
test("a window Chrome does not paint still shows its changes, from the captures", async () => {
  const p = stillPage(false); await Bun.sleep(2600); p.set("next"); await Bun.sleep(1300); p.stop();
  expect(p.got).toEqual(["small page", "big page", "big next"]);
}, 10_000);
test("a second viewer of a still page gets the picture at once", async () => {
  const p = stillPage(true); await Bun.sleep(50);
  const second: string[] = [], stop = p.tab.watch((j) => second.push(Buffer.from(j).toString()), () => {});
  expect(second).toEqual(["small page"]); stop(); p.stop();
});
