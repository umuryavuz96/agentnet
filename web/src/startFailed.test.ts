import { expect, test } from "bun:test";
import { mapShows } from "./director";
import { buildHomeTree, type TreeRow } from "./homeTree";
import { startFailedWords } from "./startFailed";

const base = { id: "a#1", name: "test-agent-3", life: "failed", boss: "root", state: "idle" } as unknown as TreeRow;
test("AGENT-1273: the map keeps an agent whose start failed, and drops one closed on purpose", () => {
  expect(mapShows({ name: "test-agent-3", life: "failed", startFailed: "could not start the session" } as never, "root")).toBe(true);
  expect(mapShows({ name: "x", life: "gone" } as never, "root")).toBe(false);
  expect(mapShows({ name: "x", life: "failed" } as never, "root")).toBe(false);
});
test("AGENT-1273: the Home list keeps it out of Closed", () => {
  const rows = { r: { ...base, id: "r#1", name: "root", director: true, life: "live" }, a: { ...base, startFailed: "no hello" } } as Record<string, TreeRow>;
  const closed = buildHomeTree(rows, "root").flatMap((n) => ("kind" in n && n.kind === "closed" ? n.kids : []));
  expect(closed.length).toBe(0);
});
test("AGENT-1273: the reason is said in plain words", () => {
  expect(startFailedWords("restart_failed")).toBe("The session did not start.");
  expect(startFailedWords("no hello")).toBe("The agent did not connect after it started.");
  expect(startFailedWords("tmux could not start the session.")).toBe("tmux could not start the session.");
  expect(startFailedWords("")).toBe("The start failed.");
});
test("AGENT-1273: the card offers Retry and Remove through the existing restart and despawn calls", async () => {
  const card = await Bun.file(new URL("./components/AgentCard.vue", import.meta.url)).text();
  expect(card).toContain('restartAgent(props.name)'); expect(card).toContain('stopAgent(props.name)');
  expect(card).toContain("Retry"); expect(card).toContain("Remove"); expect(card).toContain('"Start failed"');
  expect(card).not.toMatch(/gemini|codex|openai/i); // no provider name in web code
});
