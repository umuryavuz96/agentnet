// Where the Sidekick panel's state lives (docs/plans/sidekick-architecture.md 6.1): which work it shows is the page address
// (`work=<id>`, `work=home` for the Sidekick home, or `work=questions` for the waiting Questions), so a reload keeps it, Back dismisses it and a
// link shares it. The width is per device (web/src/ui/panelResize.ts, key "sidekick"). The server never stores either.
// `openWork`, `setTab`, `setFrame`, `up`, `setFull` and `dismiss` are the only writers of the panel's address; the shell's
// one pane reads it on every page (components/works/SidekickPane.vue). One back stack, the browser's: a level deeper (`work`, then `wtab`, then `wframe`) pushes an entry
// marked `sk: true`, a sideways move replaces it, and Back (the panel's or the browser's) goes one level up.
import { computed, reactive, ref } from "vue";
import { route, toHash, type Route } from "../router";
import { shell } from "../next/shell/state";
import { ended, lightLine, onCreated, onWithdrawn, ofChat, workHead, works, type WorkHead } from "./store";
import { toast } from "../ui/api";

/** The address value of the Questions entry. */
export const QUESTIONS = "questions";
/** The address value of the Sidekick home: the chat's works as cards (docs/plans/sidekick-architecture.md 15.10). */
export const HOME = "home";
/** The address value of the chat's ended works by month (page 10 "All 23, tapped"). */
export const EARLIER = "earlier";
const SCOPE = "agentnet.sidekick.scope", LAST = "agentnet.sidekick.last";
const read = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked: lasts until reload */ } };
/** Whose works the home, Earlier and Questions list: one agent, or null for all. The owner sets it; a chat tab never does. */
export const scope = ref<string | null>(read(SCOPE) || null);
export function setScope(agent: string | null) { scope.value = agent; write(SCOPE, agent ?? ""); }
/** The key the pane showed last: the Sidekick window opens on it when its address names none. */
export const lastKey = (): string | null => read(LAST);
/** An address the pane did not write (a link, not a reload of its own): "chat=x&work=home" scopes the home to x once, "scope=all" to all. */
if (route.value.query.work === "home" && (typeof history === "undefined" || history.state?.sk === undefined)) {
  const q = route.value.query;
  if (q.scope === "all") setScope(null); else if (q.chat) setScope(q.chat);
}

/** What the panel shows, straight from the address: null (dismissed), "questions", or the raw `work` value. */
export const shownKey = computed<string | null>(() => route.value.query.work || null);
/** The work id the panel shows, or null (dismissed, Questions, or a value that is not a number). */
export const shownWork = computed<number | null>(() => { const k = shownKey.value; return k && /^\d+$/.test(k) ? Number(k) : null; });
/** The chat on screen. */
export const chatAgent = computed<string | null>(() => shell.chat?.agent ?? route.value.query.chat ?? null);

/** Focus: an owner's open moves focus to the panel's title; an agent's open never moves it. Read once by the host. */
export const focus = reactive({ want: false });

/** `sk`: true when the history entry below is the level above this one; false when it is not. */
function go(query: Record<string, string>, push: boolean, sk: boolean) {
  const r: Route = { page: route.value.page, query };
  if (query.work) write(LAST, query.work);
  if (typeof history !== "undefined") { const state = { ...history.state, sk }; if (push) history.pushState(state, "", toHash(r)); else history.replaceState(state, "", toHash(r)); }
  route.value = r;
}
const hasBelow = () => typeof history !== "undefined" && history.state?.sk === true;
/** The address without the panel's levels. */
const outside = (query: Record<string, string>) => { const { work: _w, wtab: _t, wframe: _f, sk: _s, scope: _c, ...rest } = query; return rest; };

/** Full screen is the address's `sk=full`; it holds over a switch of work. */
const kept = (q: Record<string, string>): Record<string, string> => (q.sk ? { sk: q.sk } : {});
export const isFull = computed(() => shownKey.value !== null && route.value.query.sk === "full");
export function setFull(on: boolean) {
  const q = route.value.query;
  if (shownKey.value === null || on === (q.sk === "full")) return;
  const { sk: _s, ...rest } = q;
  go(on ? { ...rest, sk: "full" } : rest, false, hasBelow());
}
/** The pane lives in another window (works/detached.ts): an open goes there, and this window draws no pane. */
export const away = reactive({ on: false, open: (_key: string) => {} });

/** Show a work (or "questions") in the panel. A first open adds a history step, so the browser's Back dismisses. A work opened
 *  from a list (home, Earlier) or from inside a work (`deeper`) is a level down; any other switch replaces the entry. */
export function openWork(id: number | string, opts: { line?: number; focus?: boolean; deeper?: boolean } = {}) {
  const key = String(id);
  works.fresh = works.fresh.filter((x) => String(x) !== key);
  if (typeof id === "number" && opts.line) lightLine(id, opts.line);
  if (away.on) { away.open(key); return; }
  focus.want = opts.focus !== false;
  if (shownKey.value === key) return;
  const from = shownKey.value, down = from !== null && key !== HOME && (!!opts.deeper || from === HOME || from === EARLIER);
  go({ ...outside(route.value.query), ...kept(route.value.query), work: key }, from === null || down, down);
}
/** The tab of the work on screen; null is its first tab, which is the work's own level. */
export function setTab(tab: string | null) {
  const q = route.value.query;
  if (shownKey.value === null || (q.wtab ?? null) === tab) return;
  if (tab === null) { if (q.wframe) go({ ...outside(q), ...kept(q), work: q.work! }, false, false); else up(); return; }
  go({ ...outside(q), ...kept(q), work: q.work!, wtab: tab }, !q.wtab && !q.wframe, !q.wframe && (!q.wtab || hasBelow()));
}
/** The level open inside the tab: one frame, or "add", the sheet that chooses the frames. */
export function setFrame(frame: number | "add") {
  const q = route.value.query;
  if (shownKey.value === null || q.wframe === String(frame)) return;
  go({ ...q, wframe: String(frame) }, !q.wframe, !q.wframe || hasBelow());
}
/** Back: one level up (frame, tab, work, the home list). The entry below is that level when we pushed it; else (a deep
 *  link, a work opened from the chat) the address is rewritten to the level above. */
export function up() {
  if (shownKey.value === null) return;
  if (hasBelow()) { history.back(); return; } // hashchange brings the route back
  const q = { ...route.value.query };
  if (q.wframe) delete q.wframe; else if (q.wtab) delete q.wtab; else if (q.work !== HOME) q.work = HOME; else return;
  go(q, false, false);
}
/** The page address that opens the panel on a work: "Copy link" in the refer popover (page 10 S21). */
export function workLink(id: number, base: Pick<Location, "origin" | "pathname"> = location): string {
  return base.origin + base.pathname + toHash({ page: route.value.page, query: { ...outside(route.value.query), work: String(id) } });
}
/** Hide the panel. The work does not change. */
export function dismiss() {
  if (shownKey.value === null) return;
  go(outside(route.value.query), false, false);
}
/** The Sidekick button of the shell and ⌘⇧K: the home when the panel is closed, else it closes, whatever it shows. */
export function toggleHome() { if (shownKey.value !== null) dismiss(); else openWork(HOME); }

/** Is the owner typing inside the panel (a field of the panel has focus)? Then an agent's new work never takes the panel. */
const typingInPanel = () => { const a = typeof document === "undefined" ? null : document.activeElement; return !!a?.closest?.("[data-sidekick]") && !!a.closest("input, textarea, [contenteditable='true']"); };

/** An agent opened a work (owner Q1: "stay on the work being read"): the panel goes to it only when it is closed or on its home, or when
 *  what it shows is that chat's work the new one takes over from (the new draft's parent, or a draft of that chat that has
 *  ended), and only when the agent's chat is the one on screen and the owner is not typing in the panel. Any other work on
 *  screen is being read: it stays, and the new work's header chip gets a "new" dot. Focus never moves. */
export function mayTakePanel(h: Pick<WorkHead, "parent">, agent: string, shownKeyNow: string | null, shown: WorkHead | null): boolean {
  if (shownKeyNow === null || shownKeyNow === HOME) return true;
  if (!shown || !ofChat(shown, agent)) return false;
  return h.parent === shown.id || ended(shown);
}
export function agentOpened(h: WorkHead, here = chatAgent.value) {
  if (h.statusBy !== "agent") return;
  const agent = h.agent ?? h.chats[0]?.agent ?? null;
  const shown = shownWork.value !== null ? workHead(shownWork.value) : null;
  if (!away.on && agent && agent === here && mayTakePanel(h, agent, shownKey.value, shown) && !typingInPanel()) openWork(h.id, { focus: false });
  else if (!works.fresh.includes(h.id)) works.fresh.push(h.id);
}
onCreated((h) => agentOpened(h));

/** The agent withdrew the draft on screen (work_draft close): the pane closes, as on the owner's Discard (AGENT-1075). */
onWithdrawn((h) => {
  if (shownWork.value !== h.id) return;
  dismiss();
  toast("Draft withdrawn by the agent", { label: "Show", run: () => openWork(h.id) }, 6000);
});
