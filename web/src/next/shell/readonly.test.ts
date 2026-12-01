import { expect, test } from "bun:test";

test("a refused write marks the browser read only until a write is accepted", async () => {
  const g = globalThis as unknown as { location?: { href: string }; fetch: typeof fetch };
  const had = "location" in g, real = g.fetch;
  g.location ??= { href: "http://agentnet.test/" };
  let status = 200;
  g.fetch = (async () => new Response("{}", { status })) as unknown as typeof fetch;
  try {
    const { api, writeRefused } = await import("../../ui/api");
    const call = (init?: { method?: string; body?: unknown }) => api("v1/panel/x", init).catch(() => {});
    status = 401; await call(); expect(writeRefused.value).toBe(false); // a refused read says nothing about writes
    await call({ body: {} }); expect(writeRefused.value).toBe(true);
    status = 500; await call({ method: "DELETE" }); expect(writeRefused.value).toBe(true);
    status = 200; await call(); expect(writeRefused.value).toBe(true);
    await call({ body: {} }); expect(writeRefused.value).toBe(false);
  } finally {
    g.fetch = real; if (!had) delete g.location;
  }
});
