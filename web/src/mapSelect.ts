// The map keys its director node by the director row's id, while the page selects the director by its name (the chat
// opens by name). One rule maps the selection onto a node id, so the director's card rings like every other card.
export function selectedNodeId(selected: string | null, directorName: string, rootId: string | undefined): string | null {
  return selected && rootId && selected === directorName ? rootId : selected;
}

/** The card the map rings: the open panel's agent, else the agent whose chat is open. A panel that is no agent's (Sidekick's
 *  slot key) rings nothing itself, so the chat's agent keeps its ring while it shows. `ownsNoCard`: that panel test. */
export function ringedId(sel: string | null, chat: string | null, ownsNoCard: (id: string) => boolean): string | null {
  return sel && !ownsNoCard(sel) ? sel : chat;
}
