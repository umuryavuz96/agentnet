// DEV ONLY (never imported by the shipped app): the chat card of a start question, read and not read (AGENT-1322).
// The texts are invented.
import { createApp, h } from "vue";
import "../src/ui/tokens.css";
import "../src/next/tokens.css";
import "../src/next/pagekit/sx.css";
import PermitPin from "../src/next/chat/PermitPin.vue";
import PinSheet from "../src/next/chat/PinSheet.vue";
import type { Permit } from "../src/next/chat/shelf";

const q = new URLSearchParams(location.search);
document.documentElement.dataset.theme = q.get("theme") ?? "dark";
const base: Permit = { id: "s", tool: "start", title: "", detail: "", clipped: false, terminal: true, start: true, options: [], since: 0 };
const CASES = [
  { name: "A start question, read from the screen", permit: { ...base, pane: true, title: "Managed settings require approval", ask: "Managed settings require approval",
    detail: "Your organization has configured Claude Code to send telemetry.\n\nTelemetry destination:\n  · OTEL_EXPORTER_OTLP_ENDPOINT=https://telemetry.example.test\n\nOnly continue if you trust the source of these settings.",
    options: [{ id: "pane:h:0", label: "No, exit Claude Code" }, { id: "pane:h:1", label: "Yes, I trust these settings" }] } },
  { name: "A start screen that cannot be read", permit: { ...base, title: "Waiting at its terminal" } },
];
createApp({ render: () => h("main", CASES.map((c) => h("section", [
  h("h2", c.name),
  h(PinSheet, { depth: { inset: 0, darken: 0, z: 1 }, tint: true, last: true }, () => h(PermitPin, { permit: c.permit, answer: async () => "", openTerminal: () => {} })),
]))) }).mount("#app");
