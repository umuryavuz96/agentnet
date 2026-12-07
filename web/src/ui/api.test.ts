import { afterEach, expect, test } from "bun:test";
(globalThis as { location?: URL }).location ??= new URL("http://page.test/");
const { api } = await import("./api");

const realFetch = globalThis.fetch, realTimeout = AbortSignal.timeout;
afterEach(() => { globalThis.fetch = realFetch; AbortSignal.timeout = realTimeout; });

/** A fetch that never answers: it settles only when its signal aborts, as a request queued behind full connections. */
function hangingFetch(seen: (RequestInit | undefined)[]) {
  globalThis.fetch = ((_: string, init?: RequestInit) => {
    seen.push(init);
    return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
  }) as typeof fetch;
}
/** The deadline fires when the test says, not after 10 real seconds. */
function manualTimeout(asked: number[]) {
  const c = new AbortController();
  AbortSignal.timeout = ((ms: number) => { asked.push(ms); return c.signal; }) as typeof AbortSignal.timeout;
  return () => c.abort(new DOMException("signal timed out", "TimeoutError"));
}

test("a GET that never answers rejects at the 10 s deadline with a plain message", async () => {
  const seen: (RequestInit | undefined)[] = [], asked: number[] = [];
  hangingFetch(seen); const fire = manualTimeout(asked);
  const p = api("v1/panel/works/G7");
  let settled = false; p.catch(() => {}).finally(() => { settled = true; });
  await Bun.sleep(5);
  expect(settled).toBe(false);
  expect(asked).toEqual([10_000]);
  fire();
  expect(p).rejects.toThrow("The read took too long");
});

test("a write gets no deadline: it is never cut", async () => {
  const seen: (RequestInit | undefined)[] = [], asked: number[] = [];
  globalThis.fetch = ((_: string, init?: RequestInit) => { seen.push(init); return Promise.resolve(new Response(null, { status: 204 })); }) as typeof fetch;
  manualTimeout(asked);
  await api("v1/panel/works/G7", { method: "POST", body: { a: 1 } });
  expect(asked).toEqual([]);
  expect(seen[0]?.signal ?? null).toBeNull();
});

test("a GET that fails fast keeps its own error", async () => {
  globalThis.fetch = (() => Promise.resolve(new Response(JSON.stringify({ detail: "gone" }), { status: 503 }))) as typeof fetch;
  expect(api("v1/x")).rejects.toThrow("gone");
});
