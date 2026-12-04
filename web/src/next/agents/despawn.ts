// Stopping an agent (despawn): who may be stopped, what the confirm says and the call itself. One source for the
// inspector panel's inline confirm (AgentnetPanel.vue) and the chat headers' "Stop Agent…" item (StopSheet.vue).
import type { AgentRow } from "../../net";
import { isDirectorName } from "../../director";
import { trailView } from "../../trailView";
import { api, toast } from "../../ui/api";

/** A live agent that is not the director. */
export const canStop = (r: Pick<AgentRow, "life" | "director" | "name"> | undefined) => !!r && r.life === "live" && !r.director && !isDirectorName(r.name);

/** The consequences of a stop, said in words: the job and open steps, or the open tasks, and who is told. */
export function stopText(r: AgentRow | undefined): string {
  const tv = r ? trailView(r) : null, plan = tv?.plan ?? null, job = tv?.job ?? null, tasks = r?.tasks ?? [];
  const open = plan && tv ? tv.steps.filter((t) => t.status === "pending" || t.status === "in_progress").length : tasks.length - tasks.filter((t) => t.status === "done").length;
  const one = open === 1;
  const mid = open && plan && job ? ` Job ${job.id} closes as dropped and its ${open} open ${one ? "step is" : "steps are"} marked unfinished.`
    : open ? ` Its ${open} open ${one ? "task stays" : "tasks stay"} on the list for whoever picks ${one ? "it" : "them"} up.` : "";
  return `Its turn ends now and its window closes.${mid} Its boss gets a message.`;
}

/** Despawns the agent and says so. True when it worked. */
export async function stopAgent(name: string): Promise<boolean> {
  try { await api(`v1/panel/agents/${encodeURIComponent(name)}/despawn`, { method: "POST" }); toast(`Stopped ${name}`); return true; }
  catch (e) { toast(`Stop failed: ${(e as Error).message}`); return false; }
}
