import { describe, expect, test } from "bun:test";
import { toolOf } from "./tool";

const h = (tool: string | null, link: string | null, anchor: string | null) => ({ hint: { tool, link, anchor } });

describe("tool", () => {
  test("tool of a work", () => {
    expect(toolOf(h("jira", "https://github.com/o/r/pull/1", "linear"))).toBe("jira");
    expect(toolOf(h(null, "https://github.com/o/r/pull/1", "linear"))).toBe("github");
    expect(toolOf(h(null, "https://x.com/someone/status/1", null))).toBe("x");
    expect(toolOf(h(null, null, "linear"))).toBe("linear");
    expect(toolOf(h("myspace", null, "chat"))).toBeNull();
    expect(toolOf(h(null, null, null))).toBeNull();
    expect(toolOf(null)).toBeNull();
  });

  test("no hint: the title names the tool through the registry", () => {
    const t = (title: string, hint = { tool: null, link: null, anchor: null }) => ({ title, hint });
    expect(toolOf(t("Reply to @aakashH242 on X"))).toBe("x");
    expect(toolOf(t("Review the Figma file"))).toBe("figma");
    expect(toolOf(t("See https://linear.app/team/issue/ABC-1"))).toBe("linear");
    expect(toolOf(t("Fix the exit code"))).toBeNull();
    expect(toolOf(t("Reply on X", { tool: "jira", link: null, anchor: null }))).toBe("jira");
  });
});
