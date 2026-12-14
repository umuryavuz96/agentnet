// An agent that stops with a turn open gets one TurnEnded from the server. G1053.
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.AGENTNET_HOME ??= mkdtempSync(join(tmpdir(), "tc-agentnet-"));
const { Database } = await import("bun:sqlite");
const { useDatabase } = await import("../src/core/db");
const st = await import("../src/net/store");

const T0 = 1_700_000_000_000;
const put = (type: string, ts: number, data: Record<string, unknown> = {}) => { st.emit({ agent: "tc-1", type, data, source: "mod", ts }); st.flush(); };
const ended = () => st.events("tc-1").filter((e) => e.type === "TurnEnded");
const openTurn = () => {
  put("AgentSpawned", T0, { id: "tc-1", name: "tc-1", gen: 1, job: "t", boss: "root" });
  put("AgentConnected", T0 + 1, { session: "s", pid: 7 });
  put("TurnStarted", T0 + 1000, { turn: "t1" });
  put("ToolStarted", T0 + 2000, { tool: "Bash", tool_use_id: "u1" });
  put("ToolFinished", T0 + 5000, { tool: "Bash", tool_use_id: "u1" });
};
beforeEach(() => { useDatabase(new Database(":memory:")); st._reset(); });

describe("the server closes an open turn", () => {
  for (const type of ["AgentGone", "AgentSlept", "AgentFailed", "AgentRestarted"]) {
    test(`${type} writes TurnEnded closed-by-server, timed to the last work event`, () => {
      openTurn();
      put(type, T0 + 90_000, { reason: "x" });
      expect(ended()).toHaveLength(1);
      expect(ended()[0]!.data).toMatchObject({ turn: "t1", reason: "closed-by-server", durationMs: 4000 });
      expect(st.get("tc-1")!.turn).toBeNull();
    });
  }
  test("a new TurnStarted closes the turn left open", () => {
    openTurn();
    put("TurnStarted", T0 + 60_000, { turn: "t2" });
    expect(ended()).toHaveLength(1);
    expect(ended()[0]!.data).toMatchObject({ turn: "t1", reason: "closed-by-server" });
    expect(st.get("tc-1")!.turn?.id).toBe("t2");
  });
  test("a turn the agent closed gets no second end; a repeated TurnStarted of the same turn closes nothing", () => {
    openTurn();
    put("TurnStarted", T0 + 6000, { turn: "t1" });
    expect(ended()).toHaveLength(0);
    put("TurnEnded", T0 + 7000, { turn: "t1", reason: "answer" });
    put("AgentGone", T0 + 8000, {});
    expect(ended()).toHaveLength(1);
  });
});
