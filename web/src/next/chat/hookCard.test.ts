// The map card's hook line (G576): said at once for a taken prompt, and the names in a form that fits uncut.
import { describe, expect, test } from "bun:test";
import { fitNames, hookCard } from "./hooks";

const names = ["Prompt triage", "Bot status relay", "c", "d", "e", "f"];
describe("the card's hook line", () => {
  const card = hookCard({ live: { event: "UserPromptSubmit", names, since: 1_000, turn: true } }, 1_000)!;
  test("a taken prompt's line shows from its first moment; a span's hook waits SHOW_MS", () => {
    expect(card.line).toBe("Prompt triage and Bot status relay +4");
    expect(hookCard({ live: { event: "UserPromptSubmit", names, since: 1_000 } }, 1_000)).toBeNull();
  });
  test("a list that does not fit takes the chat's short form; the whole list stays for the tooltip", () => {
    expect(fitNames(card.line, card.short, 33)).toBe("Prompt triage +5");
    expect(fitNames("A and B", "A +1", 33)).toBe("A and B");
    expect(card.all).toBe(names.join(", "));
  });
});
