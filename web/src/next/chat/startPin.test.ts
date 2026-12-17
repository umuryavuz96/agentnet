// AGENT-1322: the chat card of a question the agent's CLI asks at its start (src/net/startAsk.ts): the whole text is open,
// the choices are the dialog's own, and a screen that cannot be read says the agent waits at its terminal.
import { describe, expect, test } from "bun:test";
import { plugin } from "bun";
import { readFileSync } from "node:fs";
import { compileScript, parse } from "vue/compiler-sfc";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import type { Permit } from "./shelf";

plugin({
  name: "vue-ssr",
  setup(b) {
    b.onLoad({ filter: /\.vue$/ }, ({ path }) => {
      const { descriptor } = parse(readFileSync(path, "utf8"), { filename: path });
      const c = compileScript(descriptor, { id: "t", inlineTemplate: true, templateOptions: { ssr: true, ssrCssVars: [] } });
      return { contents: c.content, loader: "ts" };
    });
  },
});
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false } }); // the card's connector logo loads the page's stores, which read the address at import
const { default: PermitPin } = await import("./PermitPin.vue");
const render = (permit: Permit, openTerminal: (() => void) | null = () => {}) => renderToString(createSSRApp(PermitPin, { permit, answer: async () => "", openTerminal }));

const read: Permit = {
  id: "s1", tool: "start", title: "Managed settings require approval", ask: "Managed settings require approval", clipped: false, terminal: true, pane: true, start: true, since: 1,
  detail: "Your organization has configured Claude Code to send telemetry.\n\nTelemetry destination:\n  · OTEL_EXPORTER_OTLP_ENDPOINT=https://telemetry.example.test",
  options: [{ id: "pane:h:0", label: "No, exit Claude Code" }, { id: "pane:h:1", label: "Yes, I trust these settings" }],
};
describe("a start question in the chat", () => {
  test("its whole text is open and its real choices are the buttons", async () => {
    const h = await render(read);
    expect(h).toContain("Asks at start");
    expect(h).toContain("OTEL_EXPORTER_OTLP_ENDPOINT=https://telemetry.example.test");
    expect(h).toMatch(/<pre class="start detail"/); // open, with no tap on Details
    for (const t of ["No, exit Claude Code", "Yes, I trust these settings"]) expect(h).toMatch(new RegExp(`<button[^>]*>${t}</button>`));
    expect(h).not.toContain("agentnet cannot read the choices");
    expect(h).not.toMatch(/<button[^>]*>(Yes|No)<\/button>/); // none of ours
  });
  test("a screen that cannot be read: it waits at its terminal, with Open terminal and no choice", async () => {
    const h = await render({ id: "s2", tool: "start", title: "Waiting at its terminal", detail: "", clipped: false, terminal: true, start: true, options: [], since: 1 });
    expect(h).toContain("This agent waits at its terminal.");
    expect(h.match(/waits at its terminal/g)).toHaveLength(2); // the sentence once, and the group's label
    expect(h).toMatch(/<button[^>]*>Open terminal<\/button>/);
    expect(h).not.toContain("No presses Esc there");
    expect(h.match(/class="opt/g)).toHaveLength(1); // only Open terminal
  });
  test("without a terminal window to open, the words stand alone", async () => {
    const h = await render({ id: "s3", tool: "start", title: "Waiting at its terminal", detail: "", clipped: false, terminal: true, start: true, options: [], since: 1 }, null);
    expect(h).toContain("This agent waits at its terminal.");
    expect(h).not.toContain("Open terminal");
  });
});
