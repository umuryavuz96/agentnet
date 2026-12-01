import { describe, expect, test } from "bun:test";
import { directorState, finished, folderText, headText, releaseLine, resultText, triageText, updating, vee } from "./settings";

describe("settings", () => {
  test("update words", () => {
    expect(vee("v1.2")).toBe("v1.2"); expect(vee("1.2")).toBe("v1.2"); expect(vee(null)).toBe("–");
    expect(headText({ available: true, latest: "2.0" } as never)).toBe("v2.0 available");
    expect(releaseLine({ published: null, checkedAt: null } as never, 0)).toBe("Never checked");
    expect(releaseLine({ published: "2026-11-12T10:00:00Z", checkedAt: 100 } as never, 280_000)).toStartWith("Released 12 Nov · Checked ");
    expect([updating("lost"), updating("done"), finished("refused")]).toEqual([true, false, true]);
    expect(resultText("rolled-back", "v2", "build failed")).toBe("Rolled back: build failed");
  });
  test("director", () => {
    expect(directorState({ root: true, auth: { signedIn: false } }).text).toBe("not signed in");
    expect(directorState({ root: true }).text).toBe("connected");
    expect(directorState({}).text).toBe("not running");
    expect([triageText("ok"), triageText(undefined)]).toEqual(["Working", "Off"]);
    expect(folderText("/h/me", "/h/me")).toBe("~ (home)");
    expect(folderText("/h/me/p", "/h/me")).toBe("~/p");
  });
});
