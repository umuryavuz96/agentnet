import { describe, expect, test } from "bun:test";
import { ringedId, selectedNodeId } from "./mapSelect";

const sidekick = (id: string) => id.startsWith("work:");

describe("mapSelect", () => {
  test("director selected by name rings its node id", () => {
    expect(selectedNodeId("root", "root", "r1")).toBe("r1");
    expect(selectedNodeId("a1", "root", "r1")).toBe("a1");
  });
  test("Sidekick open keeps the ring on the chat's agent", () => {
    expect(ringedId("work:home", "root", sidekick)).toBe("root");
    expect(ringedId("work:12", null, sidekick)).toBeNull();
  });
  test("an agent panel rings its agent, else the chat's", () => {
    expect(ringedId("a1", "root", sidekick)).toBe("a1");
    expect(ringedId(null, "root", sidekick)).toBe("root");
  });
});
