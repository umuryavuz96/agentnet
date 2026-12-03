// When each chat's last turn started, as the page saw it: an ended draft keeps its header chip until the chat's next turn
// (docs/plans/sidekick-architecture.md 9). Before the page saw a turn start, the page's own load time counts, so a reload
// does not bring back the chips of drafts that ended before it.
import { reactive, watch } from "vue";
import { net } from "../net";

const loadedAt = Date.now();
const started = reactive<Record<string, number>>({});
const last: Record<string, string | undefined> = {};
let on = false;
function install() {
  if (on) return;
  on = true;
  watch(() => Object.values(net.agents).map((a) => `${a.name}:${a.state}`).join("|"), () => {
    for (const a of Object.values(net.agents)) {
      if (a.state === "working" && last[a.name] !== undefined && last[a.name] !== "working") started[a.name] = Date.now();
      last[a.name] = a.state;
    }
  }, { immediate: true });
}
/** The start of the chat's last turn the page saw, else the page's load time. */
export function turnStart(agent: string): number { install(); return started[agent] ?? loadedAt; }
