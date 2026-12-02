// DEV ONLY (never imported by the shipped app): each kind of permission card beside the tool row of the same call.
// The names, inputs and texts are invented.
import { createApp, h } from "vue";
import "../src/ui/tokens.css";
import "../src/next/tokens.css";
import "../src/next/pagekit/sx.css";
import PermitPin from "../src/next/chat/PermitPin.vue";
import PinSheet from "../src/next/chat/PinSheet.vue";
import ToolRow from "../src/next/chat/ToolRow.vue";
import { callOf } from "../../src/net/toolName";
import type { Permit } from "../src/next/chat/shelf";

const q = new URLSearchParams(location.search);
document.documentElement.dataset.theme = q.get("theme") ?? "dark";
const permit = (over: Partial<Permit>): Permit => ({ id: "p", tool: "", title: "", detail: "", clipped: false, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], since: 0, ...over });
const yes = [{ id: "yes", label: "Yes" }, { id: "always", label: "Yes, and always allow this tool in this project" }, { id: "no", label: "No" }];
const CASES = [
  { name: "mcp__figma__create_session", input: { fileKey: "AB12cd", description: "Read-only check of which screens exist" },
    permit: permit({ tool: "mcp__figma__create_session", title: "Figma · create_session", detail: "fileKey: AB12cd\ndescription: Read-only check of which screens exist", options: yes }) },
  { name: "Bash", input: { command: "bun test src/net\nbun run web:build" },
    permit: permit({ tool: "Bash", title: "Bash", detail: "bun test src/net\nbun run web:build", options: yes }) },
  { name: "mcp__acme-tools__do_the_thing", input: { target: "staging", dryRun: true },
    permit: permit({ tool: "terminal", pane: true, title: "Tool use", ask: "Do you want to proceed?", reason: "Claude requested permissions to use mcp__acme-tools__do_the_thing, but you haven't granted it yet.", detail: "acme-tools — Do The Thing Tool: (MCP)\ntarget: staging\ndryRun: true\nAbout the acme-tools — Do The Thing Tool:\nRuns the thing once against a target.", options: yes }) },
];
createApp({ render: () => h("main", CASES.map((c) => h("section", [
  h("h2", c.name),
  h("div", { class: "feed" }, h(ToolRow, { item: { id: "r", ts: 0, kind: "step", status: "ok", ms: 400, inp: String(c.input.command ?? JSON.stringify(c.input)), ...callOf(c.name, c.input) }, open: false })),
  h(PinSheet, { depth: { inset: 0, darken: 0, z: 1 }, tint: true, last: true }, () => h(PermitPin, { permit: c.permit, answer: async () => "" })),
]))) }).mount("#app");
