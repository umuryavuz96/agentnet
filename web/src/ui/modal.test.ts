// AGENT-1008: app popovers and modals use the browser's top layer (popover attribute, <dialog>.showModal()).
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modals, vModal } from "./modal";

const src = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");

function fake() {
  const calls: string[] = [], attrs: Record<string, string> = {}, on: Record<string, (e: Event) => void> = {};
  const el = {
    calls, attrs, on, open: false,
    setAttribute: (k: string, v: string) => { attrs[k] = v; },
    addEventListener: (k: string, f: (e: Event) => void) => { on[k] = f; },
    showModal() { this.open = true; calls.push("showModal"); },
    close() { this.open = false; calls.push("close"); },
  };
  return el;
}
const hook = (name: "mounted" | "beforeUnmount", el: unknown) => (vModal as unknown as Record<string, (el: unknown) => void>)[name](el);

test("v-modal opens with showModal, closes before it leaves, and keeps the top modal last", () => {
  const a = fake(), b = fake();
  hook("mounted", a); hook("mounted", b);
  expect(a.calls).toEqual(["showModal"]);
  expect(modals.value.at(-1)).toBe(b as never);
  hook("beforeUnmount", b);
  expect(b.calls).toEqual(["showModal", "close"]);
  expect(modals.value.at(-1)).toBe(a as never);
  hook("beforeUnmount", a);
  expect(modals.value.length).toBe(0);
});

test("the caller's state closes a modal, never the browser alone", () => {
  const a = fake();
  hook("mounted", a);
  let stopped = false;
  a.on.cancel!({ preventDefault: () => { stopped = true; } } as Event);
  expect(stopped).toBe(true);
  expect(a.attrs.closedby).toBe("none");
  expect(a.attrs["data-modal"]).toBe(""); // the reset CSS reads an attribute: a bound :class drops an added class
  hook("beforeUnmount", a);
});

test("every full-screen modal is a <dialog v-modal>", () => {
  for (const [file, cls] of [
    ["next/pagekit/Sheet.vue", "an-sheet-wrap"], ["components/UpdateSheet.vue", "us-wrap"], ["components/BrainImport.vue", "bi-back"],
    ["components/CommandPalette.vue", "pw"], ["pages/HookAddSheet.vue", "hs-wrap"], ["components/AgentnetTeamForm.vue", "tf-scrim"],
    ["components/CheckSheet.vue", "cs-wrap"], ["pages/Agents.vue", "mv-scrim"], ["components/AgentnetDirectorSetup.vue", "ds"],
    ["components/chat/FocusView.vue", "fv"],
  ] as const) {
    const tag = src(file).match(new RegExp(`<(\\w+)\\b[^<>]*?(?:class="${cls}[" ]|:class="\\['${cls}')`))?.[0] ?? "";
    expect(`${file}: ${tag.slice(0, 7)}`).toBe(`${file}: <dialog`);
    expect(src(file)).toContain("vModal");
  }
});

test("Popover uses the popover attribute and anchor positioning, with no outside-click code of its own", () => {
  const s = src("next/ui/Popover.vue");
  expect(s).toContain('popover="auto"');
  expect(s).toContain("showPopover");
  expect(s).toContain("anchor-name");
  expect(s).toContain("position-try-fallbacks");
  expect(s).not.toContain("pointerdown");
});
