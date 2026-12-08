// Ways from a page into the agents: the new screens show an agent in the inspector or its chat beside the Agents page
// (NextApp clears both when the page changes, so they are set after the move).
import { net } from "../../net";
import { go, isNextHash, nextRoute } from "../router";
import { shell } from "../shell/state";
import { SIDEKICK_WINDOW } from "../../router";
import { openChatWindow } from "../chat/windows";

function onAgents(then: () => void) {
  if (nextRoute.value.kind === "page" && nextRoute.value.page === "agents") return then();
  addEventListener("hashchange", () => setTimeout(then), { once: true });
  go("agents");
}
/** The agent's row id for a name (live agents first), else the name itself. */
const idOf = (name: string) => Object.values(net.agents).find((a) => a.name === name)?.id ?? name;

/** The old screens keep their chat and side panel in the address of the Agents page (pages/Agents.vue). */
const onOld = (query: Record<string, string>) => { location.hash = "#/agents?" + new URLSearchParams(query); };
const isOld = () => !isNextHash(location.hash);

export const openAgent = (name: string) => (isOld() ? onOld({ agent: name }) : onAgents(() => { shell.inspector = { kind: "agent", id: idOf(name) }; }));
export const openChat = (name: string) => (SIDEKICK_WINDOW.test(location.hash) ? openChatWindow(name) : isOld() ? onOld({ chat: name, mode: "panel" }) : onAgents(() => { shell.chat = { agent: name, beside: true }; }));
/** An old screen ("#/old/..."): pairing approval and paired devices stay there. */
export const openOld = (hash: string) => { location.hash = hash; };
