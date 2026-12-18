// The one way the page answers a permission prompt: the chat's card and the map card's capsule both call it.
import { api } from "../../ui/api";

/** The owner's tap. "" when it went through; else why not. */
export async function answerPermit(agent: string, id: string, option: string, values?: Record<string, unknown>): Promise<string> {
  try { await api(`v1/panel/agents/${encodeURIComponent(agent)}/permission`, { body: { id, option, ...(values ? { values } : {}) } }); return ""; }
  catch (e) { return e instanceof TypeError ? "agentnet did not answer" : (e as Error).message; }
}
