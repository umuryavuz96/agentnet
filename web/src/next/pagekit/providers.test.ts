import { describe, expect, test } from "bun:test";
import { badgeOf, browserWords, failedWhy, hintOf, leftText, methodOf, noneConnected, waiting } from "./providers";

const p = (status: { connected: boolean | null; account?: string | null; missing?: string | null }, login: unknown = null) => ({ status: { account: null, ...status }, login, methods: [{ kind: "api-key", label: "k" }] }) as never;
describe("providers", () => {
  test("badge: connected with the account, not connected, unknown", () => {
    expect(badgeOf(p({ connected: true, account: "ChatGPT" }))).toEqual({ tone: "ok", word: "Connected", note: "ChatGPT" });
    expect(badgeOf(p({ connected: false })).word).toBe("Not connected");
    expect(badgeOf(p({ connected: null })).tone).toBe("warn");
  });
  test("badge: a program the service cannot find wins over the sign-in, and names the program", () => {
    const b = badgeOf(p({ connected: true, account: "key", missing: "/x/cli" }));
    expect(b.tone).toBe("bad"); expect(b.word).toBe("CLI not found"); expect(b.note).toContain("/x/cli");
  });
  test("a login that waits shows its code; one that ended shows why", () => {
    const wait = { state: "waiting", code: "A-B" };
    expect(waiting(p({ connected: false }, wait))).toBe(wait as never);
    expect(waiting(p({ connected: false }, { state: "failed" }))).toBeNull();
    expect(failedWhy(p({ connected: false }, { state: "timeout" }))).toBe("The code ran out. Start again.");
    expect(failedWhy(p({ connected: false }, { state: "failed", reason: "the sign-in ended" }))).toBe("The sign-in ended.");
    expect(failedWhy(p({ connected: true }, { state: "failed" }))).toBeNull();
    expect(failedWhy(p({ connected: false }, { state: "cancelled" }))).toBeNull();
  });
  test("browser sign-in words claim a window only when the server's open answered ok", () => {
    expect(browserWords({ url: null, opened: null })).toBe("Starting the sign-in…");
    expect(browserWords({ url: "https://a.test/x", opened: true })).toContain("A browser window opened");
    expect(browserWords({ url: "https://a.test/x", opened: false })).not.toContain("window opened");
    expect(browserWords({ url: "https://a.test/x", opened: false })).toContain("could not open");
    expect(browserWords({ url: "https://a.test/x", opened: null })).not.toContain("window opened");
  });
  test("countdown", () => { expect(leftText(65_000, 0)).toBe("1:05"); expect(leftText(1000, 5000)).toBe("0:00"); expect(leftText(null, 0)).toBe("0:00"); });
  test("method by kind", () => { expect(methodOf(p({ connected: false }), "api-key")?.label).toBe("k"); expect(methodOf(p({ connected: false }), "device-code")).toBeNull(); });
  test("a missing program with an install command reads Not installed", () => {
    const b = badgeOf({ ...p({ connected: false, missing: "agy" }), install: { command: "brew install --cask x", url: "https://x.test" } } as never);
    expect(b).toEqual({ tone: "bad", word: "Not installed", note: "Install it with the command below." });
    expect(badgeOf(p({ connected: false, missing: "agy" })).word).toBe("CLI not found");
  });
  test("empty state: shown when rows exist and none is connected; not for an unread list, a connected row or an unknown one", () => {
    expect(noneConnected(null)).toBe(false);
    expect(noneConnected([])).toBe(false);
    expect(noneConnected([p({ connected: false }), p({ connected: null })])).toBe(true);
    expect(noneConnected([p({ connected: false }), p({ connected: true })])).toBe(false);
  });
  test("the hint line is the first hint, else the first method label", () => {
    expect(hintOf({ methods: [{ kind: "a", label: "A" }, { kind: "b", label: "B", hint: "H" }] } as never)).toBe("H");
    expect(hintOf({ methods: [{ kind: "a", label: "A" }] } as never)).toBe("A");
  });
});
