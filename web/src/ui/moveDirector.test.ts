import { describe, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

// the module's imports read the address bar and the document as they load: give them stand-ins for that moment only
const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } })
  .filter(([key]) => !(key in g));
for (const [key] of added) g[key] = value(key);
function value(key: string) { return key === "location" ? { href: "http://agentnet.test/", hash: "", pathname: "/" } : { hidden: false, addEventListener() {} }; }
const { moveDirectorHome } = await import("./useBanners");
const { director } = await import("../next/agents/actions");
for (const [key] of added) delete g[key];

describe("the banner's Stop and start director", () => {
  test("watches the restart to its end, then asks for the notice again (the banner clears without a reload)", async () => {
    const real = globalThis.fetch, seen: string[] = [];
    let polls = 0;
    globalThis.fetch = (async (path: string, init?: RequestInit) => {
      const p = String(path).replace(/^https?:\/\/[^/]+/, ""), m = init?.method ?? "GET";
      seen.push(`${m} ${p}`);
      if (p.endsWith("/panel/director")) return new Response(JSON.stringify({ restart: { state: ++polls < 2 ? "starting" : "done" } }), { status: 200 });
      return new Response(JSON.stringify({ notice: null }), { status: 202 });
    }) as unknown as typeof fetch;
    try {
      const p = moveDirectorHome(1);
      await Bun.sleep(0);
      expect(director.restarting).toBe(true); // the banner stack says "restarting" meanwhile
      await p;
    } finally { globalThis.fetch = real; }
    expect(director.restarting).toBe(false);
    const post = seen.findIndex((s) => s.startsWith("POST") && s.endsWith("/post-update/move-director"));
    const last = seen.map((s, i) => [s, i] as const).filter(([s]) => s.endsWith("/panel/post-update")).map(([, i]) => i).at(-1)!;
    expect(post).toBeGreaterThanOrEqual(0);
    expect(seen.filter((s) => s.endsWith("/panel/director")).length).toBe(2);
    expect(last).toBeGreaterThan(seen.map((s, i) => [s, i] as const).filter(([s]) => s.endsWith("/panel/director")).map(([, i]) => i).at(-1)!);
  });
});
