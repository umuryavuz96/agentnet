import { describe, expect, test } from "bun:test";
import type { ServiceStatus } from "../../desktop";
import { serviceButtons, serviceTone, serviceWord, settingsScope } from "./service";

const at = (state: ServiceStatus["state"], over: Partial<ServiceStatus> = {}): ServiceStatus => ({
  state, owned: state !== "external", pid: 1, version: "1.0.0", note: null, address: "http://127.0.0.1:1", home: "~/x", logPath: "~/x/service.log", appVersion: "0.1.0", ...over,
});

test("Settings opens on the scope the address asks for; a browser has no This Mac", () => {
  const settings = (scope?: string) => ({ kind: "page" as const, page: "settings" as const, query: (scope ? { scope } : {}) as Record<string, string> });
  expect(settingsScope(settings("mac"), true)).toBe("mac");
  expect(settingsScope(settings("server"), true)).toBe("server");
  expect(settingsScope(settings("mac"), false)).toBe("server");
  for (const r of [settings(), settings("other"), { kind: "page" as const, page: "usage" as const, query: { scope: "mac" } }]) expect(settingsScope(r, true)).toBeNull();
});

describe("service card", () => {
  test("every state has its word and tone", () => {
    expect([serviceWord(null), serviceTone(null)]).toEqual(["Checking", "warn"]);
    expect([serviceWord(at("running")), serviceTone(at("running"))]).toEqual(["Running", "ok"]);
    expect([serviceWord(at("crashed")), serviceTone(at("crashed"))]).toEqual(["Crashed", "bad"]);
    expect(serviceWord(at("external"))).toBe("Running, not managed by this app");
    expect(serviceWord(at("external", { version: null }))).toBe("Not managed by this app");
  });
  test("the buttons follow the state", () => {
    const all = (s: ServiceStatus | null, acting = false) => serviceButtons(s, acting).map((b) => (b.on ? b.id : `${b.id} off`));
    expect(all(at("running"))).toEqual(["stop", "restart"]);
    expect(all(at("running"), true)).toEqual(["stop off", "restart off"]);
    for (const busy of ["starting", "stopping"] as const) expect(all(at(busy))).toEqual(["stop off", "restart off"]);
    expect(all(at("stopped", { owned: false }))).toEqual(["start"]);
    expect(all(at("crashed"))).toEqual(["start"]);
    expect(all(at("stopped"), true)).toEqual(["start off"]);
    expect(all(at("external"))).toEqual([]);
    expect(all(null)).toEqual([]);
  });
});
