// The words of a Claude Code StopFailure rate_limit (plugin/claude/hooks/register.ts limitText): its own text when it gives one (AGENT-1279).
import { expect, test } from "bun:test";
const { limitText } = (await import(`../plugin/claude/hooks/register.ts${"?limit"}`)) as { limitText: (e: Record<string, unknown>) => string };

test("the last message, else the error details, else a fixed line", () => {
  expect(limitText({ last_assistant_message: "You've hit your limit · resets 3pm", error_details: "429" })).toBe("You've hit your limit · resets 3pm");
  expect(limitText({ last_assistant_message: " ", error_details: "rate limited until 15:00" })).toBe("rate limited until 15:00");
  expect(limitText({})).toBe("Claude usage limit reached");
});
