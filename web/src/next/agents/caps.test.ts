// Controls read the row's caps (src/runtime/types.ts Caps). A row with every flag false shows none of them; the Claude caps show all as today.
import { expect, test } from "bun:test";
import { claudeRuntime } from "../../../../src/runtime/claude";
import "vue"; // loaded first: it would take the stand-in document below for a real one
import type { AgentRow } from "../../net";

// the menu module's imports read the address bar and the document as they load: stand-ins for that moment only
const g = globalThis as unknown as Record<string, unknown>;
const added = Object.entries({ location: { href: "http://agentnet.test/", hash: "", pathname: "/" }, document: { hidden: false, addEventListener() {} } }).filter(([key]) => !(key in g));
for (const [key, value] of added) g[key] = value;
const { agentMenu } = await import("./actions");
const { can } = await import("./agent");
for (const [key] of added) delete g[key];

const FLAGS = ["interrupt", "permissions", "screen", "resume", "sleep"] as const;
const none = Object.fromEntries(Object.keys(claudeRuntime().caps).map((k) => [k, false])) as unknown as AgentRow["caps"];
const row = (caps?: AgentRow["caps"]) => ({ id: "a#1", name: "a", life: "live", caps }) as unknown as AgentRow;

test("can: every flag false hides every control, the Claude caps show them, no caps (old snapshot) keeps them", () => {
  for (const f of FLAGS) { expect(can(row(none), f)).toBe(false); expect(can(row(claudeRuntime().caps), f)).toBe(true); expect(can(row(), f)).toBe(true); expect(can(null, f)).toBe(true); }
});
test("the card menu has the terminal items only with caps.screen", () => {
  const labels = (r: AgentRow) => agentMenu(r).map((m) => m.label);
  expect(labels(row(none))).not.toContain("Open Terminal Window"); expect(labels(row(none))).not.toContain("Close Terminal Window");
  expect(labels(row(claudeRuntime().caps))).toContain("Open Terminal Window"); expect(labels(row())).toContain("Close Terminal Window");
});
