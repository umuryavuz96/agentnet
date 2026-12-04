// Which messages of a joined chat a work may read. The director's chat carries every topic the owner raises, so the
// extractor prompt alone ("only lines about this work") let any topic in (4 Dec: router talk filed into an open work). A job
// ties to a work by an explicit link and never by matching words (workJobs.ts); a message does the same. In the director's
// chat a message is read for a work when it
//   - names the work (`W42`, `work 42`), an agent of a job joined to it, or an anchor key of it,
//   - sits in the same turn (an owner message and the replies up to the next owner message) as such a message, or
//   - is the owner's answer to the message an open line of the work comes from.
// The chat of an agent whose job joined the work is read in full: the job is the link. Any other chat is unchanged.
import { get } from "../store";
import type { AnchorItem, Source } from "../sources/types";
import type { Item } from "./model";
import { kindsOf } from "./settle";
import { anchorKeys, currentItems } from "./store";
import { jobsOfWork } from "./workJobs";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What names a work in a message: its number, the agents of its joined jobs, its anchor keys. */
function namer(workId: number): (text: string) => boolean {
  const agents = [...new Set(jobsOfWork(workId).map((j) => j.agent))].map((a) => new RegExp(`(?<![\\w-])@?${esc(a)}(?![\\w-])`));
  const keys = anchorKeys(workId).map((k) => new RegExp(`(?<![\\w-])${esc(k)}(?![\\w-])`));
  const num = new RegExp(`(?<![\\w-])(?:W|work\\s+#?)${workId}(?![\\w-])`, "i");
  return (t) => num.test(t) || agents.some((r) => r.test(t)) || keys.some((r) => r.test(t));
}

/** True when the chat is shared by every topic of the owner (a row property, never a name) and no job of its agent joined the work. */
const gated = (workId: number, agentId: string) => !!get(agentId)?.director && !jobsOfWork(workId).some((j) => j.agentId === agentId);

/** The items of `todo` that are about the work. `items` is the whole chat: a turn and a reply need what came before. */
export function aboutWork(workId: number, agentId: string, agent: string, items: AnchorItem[], todo: AnchorItem[], sources: Source[]): AnchorItem[] {
  if (!gated(workId, agentId)) return todo;
  const names = namer(workId), kinds = kindsOf(sources);
  const said = items.filter((i) => i.kind === "owner" || i.kind === "assistant");
  // a turn starts at each owner message; it is linked when one of its messages names the work
  const turn = new Map<string, number>(), linked = new Set<number>();
  let n = 0;
  for (const i of said) { if (i.kind === "owner") n++; turn.set(i.id, n); if (names(i.text)) linked.add(n); }
  const asked = new Set(currentItems(workId).filter((i: Item) => i.ref.source === "chat" && i.ref.target.agent === agent && i.state !== null && kinds.get(i.kind)?.open?.includes(i.state)).map((i) => i.ref.target.item));
  const before = new Map(said.map((i, k) => [i.id, said[k - 1]]));
  return todo.filter((i) => linked.has(turn.get(i.id) ?? -1) || (i.kind === "owner" && asked.has(before.get(i.id)?.id ?? "")));
}
