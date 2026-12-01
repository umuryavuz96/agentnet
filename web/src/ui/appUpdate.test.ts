import { describe, expect, test } from "bun:test";
import { appUpdateView } from "./appUpdate";

const view = (s: Partial<Parameters<typeof appUpdateView>[0]>) => appUpdateView({ phase: "current", running: "0.1.4", ...s });

describe("the App update card", () => {
  test("up to date, downloading with percent, ready with a restart", () => {
    expect(view({})).toMatchObject({ pill: "Up to date", check: "Check now", restart: false, percent: null });
    expect(view({ phase: "downloading", version: "0.1.5", percent: 42 })).toMatchObject({ pill: "Downloading 42%", percent: 42, busy: true });
    expect(view({ phase: "ready", version: "0.1.5" })).toMatchObject({ pill: "v0.1.5 is ready", restart: true, busy: false });
  });

  test("a failure gives its reason and Try again", () => {
    expect(view({ phase: "failed", why: "the update server did not answer" })).toMatchObject({ tone: "bad", note: "the update server did not answer", check: "Try again" });
    expect(view({ phase: "ready", version: "0.1.5", installFailed: "no space" }).note).toBe("The last install failed: no space.");
  });

  test("an app without an address cannot check", () => {
    expect(view({ phase: "off" }).check).toBe(null);
  });
});
