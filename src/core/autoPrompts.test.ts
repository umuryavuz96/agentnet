import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AUTO_PROMPTS, autoKind, autoPrompt, type AutoKind } from "./autoPrompts";
import { RESUME_PROMPT, WAKE_PROMPT } from "../net/agentRestart";
import { freshPrompt as handoffPrompt } from "../net/agentFresh";
import { SCAN_PROMPT } from "../net/director";

describe("automatic prompts", () => {
  test("every source builds its text with the mark", () => {
    expect(autoKind(RESUME_PROMPT)?.kind).toBe("restart");
    expect(autoKind(WAKE_PROMPT)?.kind).toBe("wake");
    expect(autoKind(handoffPrompt("/h"))?.kind).toBe("handoff-agent");
    expect(autoKind(SCAN_PROMPT)?.kind).toBe("scan");
    for (const k of Object.keys(AUTO_PROMPTS) as AutoKind[]) expect(autoKind(autoPrompt(k, "x"))?.kind).toBe(k);
  });
  test("the spawn script marks the boot prompt", () => {
    const sh = readFileSync(join(import.meta.dir, "../../scripts/spawn-agent.sh"), "utf8");
    expect(sh).toContain('FIRST="[agentnet:boot] You are $NAME on the agentnet');
    expect(autoKind("[agentnet:boot] You are web-dev-1 on the agentnet (boss: root). Read it.")?.show).toBe("note");
  });
  test("old transcripts: the known texts match without the mark", () => {
    expect(autoKind("agentnet restarted your session: same conversation, same agent. If you were in the middle of something, carry on; else say ready and wait.")?.label).toBe("Session restarted");
    expect(autoKind("agentnet woke your session: same conversation, same agent. You were asleep")?.kind).toBe("wake");
    expect(autoKind("agentnet restarted you fresh. Read the handoff file /h.md before anything else")?.kind).toBe("handoff");
    expect(autoKind("Begin the scan.")?.kind).toBe("scan");
    expect(autoKind("You are web-dev-1 on the agentnet (boss: root). Before your first reply")?.kind).toBe("boot");
    expect(autoKind('[draft-action] {"draft":1}\nCreate tickets')?.kind).toBe("draft-action");
  });
  test("the owner's own words are never an automatic prompt", () => {
    for (const t of ["hello", "why does agentnet restarted your session show up?", "Begin the scan. now", "You are right", "fix [agentnet:restart] please"]) expect(autoKind(t)).toBeNull();
    expect(autoKind("[agentnet:nope] x")).toBeNull();
  });
});
