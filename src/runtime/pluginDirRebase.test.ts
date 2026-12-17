// AGENT-1318: a session that restarts after an update runs nothing of the version it was started from.
import { expect, test } from "bun:test";
import { rebased, reloadSwitches } from "./pluginDir";

const HOME = "/h/agentnet", NOW = `${HOME}/versions/0.8.23`;
test("a path inside another installed version becomes the same path inside this one", () => {
  expect(rebased(`${HOME}/versions/0.8.22/plugin/claude`, HOME, NOW)).toBe(`${NOW}/plugin/claude`);
  expect(rebased(`${HOME}/versions/0.8.22/hooks/agentnet-statusline.py`, HOME, NOW)).toBe(`${NOW}/hooks/agentnet-statusline.py`);
  expect(rebased(`${HOME}/versions/0.8.22`, HOME, NOW)).toBe(NOW);
});
test("left as they are: this version's own paths, the `current` link, paths outside versions/, and everything for a checkout", () => {
  for (const p of [`${NOW}/plugin/claude`, `${HOME}/versions/current/plugin/claude`, `${HOME}/agents/x/settings.json`, "/usr/bin/env", "--model"]) expect(rebased(p, HOME, NOW)).toBe(p);
  expect(rebased(`${HOME}/versions/0.8.22/plugin/claude`, HOME, "/home/x/agentnet")).toBe(`${HOME}/versions/0.8.22/plugin/claude`);
});
test("a version folder is never edited in place, so /reload-plugins brings nothing new there: the move is a restart", () => {
  expect(reloadSwitches(NOW, HOME)).toBe(false);
  expect(reloadSwitches("/home/x/agentnet", HOME)).toBe(true);
});
