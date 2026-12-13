// A probe set for tests only (spec section 7, job 1): one tool `echo` that answers its text, and a small picture when asked.
// It is never added by the service: a test adds it with addToolset and says who is offered it.
import type { Caller, Toolset } from "./registry";

/** A red 1x1 PNG. */
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC";
export function echoSet(offered: (agentId: string) => boolean): Toolset {
  return {
    name: "echo", names: ["echo"],
    offered: (a: Caller) => offered(a.id),
    tools: () => [{ name: "echo", description: "Test tool: answers the text you give it; image: true adds a picture.", inputSchema: { type: "object", properties: { text: { type: "string" }, image: { type: "boolean" } }, required: ["text"] }, readOnly: true, deferred: true }],
    call: async (_a, _t, args) => ({ content: [{ type: "text", text: String(args.text ?? "") }, ...(args.image === true ? [{ type: "image" as const, data: DOT, mimeType: "image/png" }] : [])] }),
  };
}
