// AGENT-1267: a closed owner check is not "waiting for you": the list and the card ask read pendingChecks.
import { expect, test } from "bun:test";
import "vue"; // loads before the stub: runtime-dom reads document once
class Stream { addEventListener() {} close() {} }
Object.assign(globalThis, { location: new URL("http://x/"), document: { addEventListener() {}, hidden: false, hasFocus: () => true, documentElement: { dataset: {} } }, addEventListener() {}, EventSource: Stream });
const { net, pendingChecks } = await import("./net");
type Check = import("./net").Check;

const mk = (id: number, state: Check["state"]): Check => ({ id, agent: "devops-1", team: null, project: null, question: `q${id}`, detail: null, createdBy: "root", createdAt: 1, state, options: [{ label: "Works", tone: "good" }], answer: null, answerTone: null, note: null, resolvedAt: state === "pending" ? null : 2, closeReason: state === "closed" ? "asker gone: devops-1 finished" : null });

test("pendingChecks lists the pending check and not the closed one", () => {
  net.checks = { 1: mk(1, "pending"), 2: mk(2, "closed") };
  expect(pendingChecks.value.map((c) => c.id)).toEqual([1]);
  net.checks = {};
});
