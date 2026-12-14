import { afterAll, describe, expect, test } from "bun:test";
import "vue"; // loaded first: it would take the stand-in document below for a real one

// the module's imports read the address bar and the document as they load: give them stand-ins for that moment only
const g = globalThis as unknown as Record<string, unknown>;
const stand: Record<string, unknown> = { location: new URL("http://page.test/"), document: { hidden: false, addEventListener() {} } };
const added = Object.keys(stand).filter((k) => !(k in g));
for (const k of added) g[k] = stand[k];
const { useDirectorLaunch, pollMs } = await import("./directorLaunch");
for (const k of added) delete g[k];
(globalThis as { location?: URL }).location ??= new URL("http://page.test/"); // api() reads it at each call

let launch: unknown = { state: "failed", error: "Claude Code did not start within 300 s.", startedAt: 1, deadlineAt: 2 };
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response(JSON.stringify({ launch }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
afterAll(() => { globalThis.fetch = realFetch; });

describe("director launch follows the server", () => {
  test("a page with no click sees a start from elsewhere and a connect without reload", async () => {
    pollMs.slow = 100;
    const l = useDirectorLaunch();
    await Bun.sleep(40);
    expect(l.error.value).toContain("did not start");
    launch = { state: "connected", startedAt: 1, deadlineAt: 2 };
    await Bun.sleep(pollMs.slow + 80);
    expect(l.error.value).toBeNull();
    launch = { state: "starting", startedAt: Date.now(), deadlineAt: Date.now() + 60000 };
    await Bun.sleep(pollMs.slow + 80);
    expect(l.busy.value).toBe(true);
  });
});
