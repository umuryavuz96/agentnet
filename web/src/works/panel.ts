// Where the Sidekick panel's state lives (docs/plans/sidekick-architecture.md 6.1): which work it shows is the page address
// (`work=<id>`, `work=home` for the chat's Sidekick home, or `work=questions` for the Questions of the chat on screen), so a reload keeps it, Back dismisses it and a
// link shares it. The width is per device (web/src/ui/panelResize.ts, key "sidekick"). The server never stores either.
// `openWork` and `dismiss` are the only writers of the address's `work`; every host (Agents page, Works page) reads it.
import { computed, reactive } from "vue";
import { route, toHash, type Route } from "../router";
import { shell } from "../next/shell/state";
import { ended, lightLine, onCreated, ofChat, workHead, works, type WorkHead } from "./store";

/** The address value of the Questions entry. */
export const QUESTIONS = "questions";
/** The address value of the Sidekick home: the chat's works as cards (docs/plans/sidekick-architecture.md 15.10). */
export const HOME = "home";
/** The address value of the chat's ended works by month (page 10 "All 23, tapped"). */
export const EARLIER = "earlier";
/** The pages that host the panel; any other page opens it on the Agents page. */
const HOSTS = ["agents", "works"];

/** What the panel shows, straight from the address: null (dismissed), "questions", or the raw `work` value. */
export const shownKey = computed<string | null>(() => route.value.query.work || null);
/** The work id the panel shows, or null (dismissed, Questions, or a value that is not a number). */
export const shownWork = computed<number | null>(() => { const k = shownKey.value; return k && /^\d+$/.test(k) ? Number(k) : null; });
/** The chat the panel belongs to: the one on screen. */
export const chatAgent = computed<string | null>(() => shell.chat?.agent ?? route.value.query.chat ?? null);

/** Focus: an owner's open moves focus to the panel's title; an agent's open never moves it. Read once by the host. */
export const focus = reactive({ want: false });

function go(query: Record<string, string>, push: boolean) {
  const page = HOSTS.includes(route.value.page) ? route.value.page : "agents";
  const r: Route = { page, query };
  if (typeof history !== "undefined") { if (push) history.pushState(history.state, "", toHash(r)); else history.replaceState(history.state, "", toHash(r)); }
  route.value = r;
}

/** Show a work (or "questions") in the panel. A first open adds a history step, so Back dismisses; a switch replaces it. */
export function openWork(id: number | string, opts: { line?: number; focus?: boolean } = {}) {
  const key = String(id);
  works.fresh = works.fresh.filter((x) => String(x) !== key);
  if (typeof id === "number" && opts.line) lightLine(id, opts.line);
  focus.want = opts.focus !== false;
  if (shownKey.value === key) return;
  go({ ...route.value.query, work: key }, shownKey.value === null);
}
/** The page address that opens the panel on a work: "Copy link" in the refer popover (page 10 S21). */
export function workLink(id: number, base: Pick<Location, "origin" | "pathname"> = location): string {
  const page = HOSTS.includes(route.value.page) ? route.value.page : "agents";
  return base.origin + base.pathname + toHash({ page, query: { ...route.value.query, work: String(id) } });
}
/** Hide the panel. The work does not change. */
export function dismiss() {
  if (shownKey.value === null) return;
  const query = { ...route.value.query }; delete query.work;
  go(query, false);
}
/** The Sidekick button in the chat header: the home when the panel is closed, else it closes, whatever it shows. */
export function toggleHome() { if (shownKey.value !== null) dismiss(); else openWork(HOME); }

/** Is the owner typing inside the panel (a field of the panel has focus)? Then an agent's new work never takes the panel. */
const typingInPanel = () => { const a = typeof document === "undefined" ? null : document.activeElement; return !!a?.closest?.("[data-sidekick]") && !!a.closest("input, textarea, [contenteditable='true']"); };

/** An agent opened a work (owner Q1: "stay on the work being read"): the panel goes to it only when it is empty, or when
 *  what it shows is that chat's work the new one takes over from (the new draft's parent, or a draft of that chat that has
 *  ended), and only when the agent's chat is the one on screen and the owner is not typing in the panel. Any other work on
 *  screen is being read: it stays, and the new work's header chip gets a "new" dot. Focus never moves. */
export function mayTakePanel(h: Pick<WorkHead, "parent">, agent: string, shownKeyNow: string | null, shown: WorkHead | null): boolean {
  if (shownKeyNow === null) return true;
  if (!shown || !ofChat(shown, agent)) return false;
  return h.parent === shown.id || ended(shown);
}
export function agentOpened(h: WorkHead, here = chatAgent.value) {
  if (h.statusBy !== "agent") return;
  const agent = h.agent ?? h.chats[0]?.agent ?? null;
  const shown = shownWork.value !== null ? workHead(shownWork.value) : null;
  if (agent && agent === here && mayTakePanel(h, agent, shownKey.value, shown) && !typingInPanel()) openWork(h.id, { focus: false });
  else if (!works.fresh.includes(h.id)) works.fresh.push(h.id);
}
onCreated((h) => agentOpened(h));
