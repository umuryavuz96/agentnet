import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INSTRUCTIONS_FILE, setInstructions, withInstructions } from "./codexInstructions";
import { setInstructionBlock } from "./bridgeInstall";

const home = () => mkdtempSync(join(tmpdir(), "an-cxi-"));
const key = (h: string) => (Bun.TOML.parse(readFileSync(join(h, "config.toml"), "utf8")) as { developer_instructions?: string; model?: string });

test("the text becomes developer_instructions, above every table, with any sign in it; a second run changes nothing", () => {
  const h = home(), text = 'Say "hi" \\ to them.\n\n```ts\nconst a = `x${1}`;\n```\nTürkçe ✅ """ end';
  writeFileSync(join(h, "config.toml"), 'model = "m"\n\n[projects."/x"]\ntrust_level = "trusted"\n');
  setInstructions(h, (o) => setInstructionBlock(o, text));
  expect(key(h)).toMatchObject({ developer_instructions: text, model: "m" });
  expect(existsSync(join(h, "AGENTS.md"))).toBe(false); // Codex would send it as a user message
  const a = readFileSync(join(h, "config.toml"), "utf8"); setInstructions(h, (o) => setInstructionBlock(o, text));
  expect(readFileSync(join(h, "config.toml"), "utf8")).toBe(a);
});
test("two writers keep a block each; an empty text takes the key out", () => {
  const h = home();
  setInstructions(h, (o) => setInstructionBlock(o, "agentnet text")); setInstructions(h, (o) => setInstructionBlock(o, "role and rules", "agentnet-setup"));
  expect(key(h).developer_instructions).toBe("agentnet text\n\nrole and rules");
  setInstructions(h, () => ""); expect(key(h).developer_instructions).toBeUndefined(); expect(existsSync(join(h, INSTRUCTIONS_FILE))).toBe(false);
  expect(withInstructions("", "")).toBe("");
});
test("an agent whose conversation started with AGENTS.md keeps that file: Codex never takes the key up later", () => {
  const h = home(); writeFileSync(join(h, "AGENTS.md"), setInstructionBlock("", "old rules", "agentnet-setup"));
  mkdirSync(join(h, "sessions", "2026"), { recursive: true }); writeFileSync(join(h, "sessions", "2026", "rollout-1.jsonl"), "{}\n");
  expect(setInstructions(h, (o) => setInstructionBlock(o, "new rules", "agentnet-setup"))).toBe(join(h, "AGENTS.md"));
  expect(readFileSync(join(h, "AGENTS.md"), "utf8")).toContain("new rules"); expect(existsSync(join(h, "config.toml"))).toBe(false);
});
