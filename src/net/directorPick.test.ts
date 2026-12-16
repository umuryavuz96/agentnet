// The owner's pick of model, effort and mode for the director (row property `director`): the restart start command carries it.
import { describe, expect, test } from "bun:test";
import { pickedLaunch } from "./agentRestart";
import { claudeCommand } from "../runtime/claudeStart";

const cmd = claudeCommand;
const launch = { argv: ["claude", "--model", "old-m", "--effort", "low", "--permission-mode", "default", "hello"], env: {}, cwd: "/w" };
describe("pickedLaunch", () => {
  test("a director row's model, effort and mode replace the old flags", () => {
    const r = pickedLaunch({ director: 1, model: "new-m", effort: "high", permission_mode: "plan" }, launch, cmd);
    expect(r.model).toBe("new-m");
    expect(r.launch.argv).toEqual(expect.arrayContaining(["--model", "new-m", "--effort", "high", "--permission-mode", "plan"]));
    expect(r.launch.argv).not.toContain("old-m");
  });
  test("a row without the director property keeps its launch as it is", () => {
    const r = pickedLaunch({ director: 0, model: "new-m", effort: "high", permission_mode: "plan" }, launch, cmd);
    expect(r.launch).toBe(launch); expect(r.model).toBeNull();
  });
  test("a director row with nothing picked changes nothing", () => {
    const r = pickedLaunch({ director: 1, model: null, effort: null, permission_mode: null }, launch, cmd);
    expect(r.launch.argv).toEqual(launch.argv); expect(r.model).toBeNull();
  });
});
