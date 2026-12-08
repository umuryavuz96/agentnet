// What the owner's Sidekick panel of one tracked work draws now, in words an agent copies. Every tracked-work answer carries it,
// so an agent never names a tab or a count from its own memory. The tabs are the tracked panel's (the one the work's chip opens).
import { sourcesFor } from "../sources/index";
import { flowsDrawn } from "./graph";
import { drawn } from "./tabRule";
import { workLabel } from "./workLabel";
import { workById, workFolder } from "./store";
import { tabsFor } from "./views";

export interface ShownTab { id: string; label: string; count?: number; /** the Code tab: flows it draws now */ flows?: number }
export interface PanelShows { /** the goal G<n> of the work, else W<id> (workLabel.ts) */ id: string; tabs: ShownTab[]; line: string }
/** The next-line every answer with `shows` ends with. */
export const COPY_SHOWS = "Tell the owner what the panel shows: copy shows.line; name no other work id, tab or count.";

/** What a tab's rows are, by tab id; its data module counts them (views.ts registerTabRows). */
const UNIT: Record<string, string> = { design: "frame", code: "part", objects: "screen" };
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function panelShows(workId: number): PanelShows {
  const w = workById(workId)!, id = workLabel(w);
  const parts: string[] = [];
  const tabs = tabsFor(sourcesFor(workFolder(w.id)), w.id).filter(drawn).map((t): ShownTab => {
    const unit = UNIT[t.id];
    if (!unit || !t.rows) return { id: t.id, label: t.label };
    // the Code tab's rows are plan revisions: what it draws is the latest plan's parts and the flows the code has
    const code = t.id === "code" ? flowsDrawn(w.id) : null, count = code ? code.parts : t.rows;
    parts.push(`${t.label} tab ${plural(count, unit)}${code?.flows ? `, ${plural(code.flows, "flow")}` : ""}`);
    return { id: t.id, label: t.label, count, ...(code ? { flows: code.flows } : {}) };
  });
  return { id, tabs, line: `${id}: ${parts.join("; ") || "no tab has data yet"}.` };
}
