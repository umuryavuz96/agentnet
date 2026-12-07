import { expect, test } from "bun:test";
import type { StopRes } from "./stopLines";

test("the stop lines stay known across page visits: a new visit starts from the last reply, not from Loading", async () => {
  const g = globalThis as unknown as { location?: { href: string }; fetch: typeof fetch };
  const had = "location" in g, real = g.fetch;
  g.location ??= { href: "http://agentnet.test/" };
  const reply = { saved: { five_hour: 95, seven_day: 99 }, planWindows: ["seven_day"], windows: [], min: 50, max: 99 } as unknown as StopRes;
  g.fetch = (async () => new Response(JSON.stringify(reply), { status: 200 })) as unknown as typeof fetch;
  try {
    const { loadStopLines, useStopLines } = await import("./stopLines");
    await loadStopLines();
    expect(useStopLines().d.value?.planWindows).toEqual(["seven_day"]);
  } finally {
    g.fetch = real; if (!had) delete g.location;
  }
});
