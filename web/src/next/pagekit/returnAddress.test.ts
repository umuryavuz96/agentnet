// AGENT-1170: the fixed return address is checked from the browser (a tab on that address) before it is saved.
import { expect, test } from "bun:test";
import { originFrom, saveReturn } from "./returnAddress";

test("what the owner types becomes an https origin, or nothing", () => {
  expect(originFrom(" agentnet.example ")).toBe("https://agentnet.example");
  expect(originFrom("https://agentnet.example/")).toBe("https://agentnet.example");
  expect(originFrom("https://agentnet.example:8443")).toBe("https://agentnet.example:8443");
  for (const bad of ["", "http://agentnet.example", "https://agentnet.example/app", "https://a.example?x=1", "ftp://a.example", "https://"]) expect(originFrom(bad)).toBeNull();
});

test("saved only after the tab reached the address; empty clears it", async () => {
  const calls: unknown[][] = [];
  let seenAfter = 2; // the server takes the save from the 2nd try on, when the tab got there
  const call = async <T,>(path: string, init?: { method?: string; body?: unknown }) => {
    calls.push([path, init?.method, init?.body]);
    if (path.endsWith("/probe")) return { probe: "p1" } as T;
    const b = init?.body as { address: string | null };
    if (b.address && --seenAfter > 0) throw new Error("agentnet did not answer");
    return { address: b.address } as T;
  };
  const shown: string[] = [], show = (u: string) => (shown.push(u), true), now = async () => {};
  expect(await saveReturn("agentnet.example", call, show, 60, now)).toBe("https://agentnet.example");
  expect(shown).toEqual(["https://agentnet.example/connections/here?probe=p1"]);
  expect(calls.at(-1)).toEqual(["v1/panel/connections/return", "PUT", { address: "https://agentnet.example", probe: "p1" }]);
  seenAfter = 99;
  await expect(saveReturn("agentnet.example", call, show, 3, now)).rejects.toThrow("did not answer at https://agentnet.example");
  await expect(saveReturn("agentnet.example", call, () => false, 3, now)).rejects.toThrow("did not open a tab");
  await expect(saveReturn("http://agentnet.example", call, show, 3, now)).rejects.toThrow("https");
  expect(await saveReturn("  ", call, show)).toBeNull();
  expect(calls.at(-1)).toEqual(["v1/panel/connections/return", "PUT", { address: null }]);
});
