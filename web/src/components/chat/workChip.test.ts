// A work's chat chip says the work's live status in the words every surface uses (works/view.ts statusWord), wears its kind's
// mark, and reserves the widest label so a status change never resizes it.
import { describe, expect, test } from "bun:test";
import { PILL_CH, workChipPaint } from "./workChip";
import { STATUS_LABELS } from "../../works/view";

const head = (kind: string, status: string) => ({ kind, status, title: "Release note", statusBy: "owner" as const, statusReason: "discarded" });

describe("a work's chat chip", () => {
  test("each draft status has its own word and tone", () => {
    const seen = ["open", "waiting", "edited", "acting", "done", "failed", "closed"].map((s) => workChipPaint(head("text", s as never)));
    expect(seen.map((p) => p.label)).toEqual(["Open", "Waiting", "Edited", "Working", "Sent", "Failed", "Discarded"]);
    // a kind says its own done word (src/net/works/kinds.ts labels): tickets were created, a checklist is plain Done
    expect(workChipPaint(head("tickets", "done" as never)).label).toBe("Created");
    expect(workChipPaint(head("checklist", "done" as never)).label).toBe("Done");
    expect(seen.map((p) => p.tone)).toEqual(["green", "amber", "blue", "blue", "green", "red", "grey"]);
  });
  test("a tracked work says Open, Paused or Done", () => {
    expect(["open", "closed", "done"].map((s) => workChipPaint(head("tracked", s as never)).label)).toEqual(["Open", "Paused", "Done"]);
  });
  test("the chip wears its kind's mark; the old kind name draft reads as text", () => {
    expect(workChipPaint(head("tickets", "open")).icon).toBe("ticket");
    expect(workChipPaint(head("review", "open")).icon).toBe("review");
    expect(workChipPaint(head("draft", "open")).icon).toBe("text");
  });
  test("the hover line says who moved it and why", () => expect(workChipPaint(head("text", "closed")).title).toBe("Text · Discarded (by the owner: discarded)"));
  test("the pill reserves the widest label", () => expect(PILL_CH).toBe(Math.max(...STATUS_LABELS.map((l) => l.length))));
});

describe("a work's chat chip in a narrow chat", () => {
  const css = require("node:fs").readFileSync(`${import.meta.dir}/chatText.css`, "utf8") as string;
  test("the title ends in an ellipsis and the pill never wraps or shrinks", () => {
    expect(css).toMatch(/\.cx-ref:has\(> \.cx-ws\) > b\{[^}]*text-overflow:ellipsis;white-space:nowrap/);
    expect(css).toMatch(/\.cx-ref \.cx-ws\{flex:none;white-space:nowrap\}/);
  });
});
