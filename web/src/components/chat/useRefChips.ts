// Reference chips that work (docs/CHAT-TEXT-MARKERS.md). One set of listeners on the chat, because the chips are v-html:
// a chip with something to say shows its card after 400 ms of hover (it stays while the pointer is on the chip or the
// card; Esc closes it). A click opens the commit, pull request, branch, message or plan; a step or job chip the plan does
// not have stays plain.
import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";
import { knownRef, linkCard, loadPanelRef, loadRef, pageCard, panelRefStatus, panelRefWork, webPage, withCard, type LinkCard, type LookKind, type PlanCard, type RefAnswer, type TicketFacts } from "../../refLookup";
import { api } from "../../ui/api";
import { linkMetaOf, wantLink } from "../../linkStore";
import { iconPaths } from "../../chatIcons";
import { workHead } from "../../works/store";
import { paintWorkChip } from "./workChip";

export const SHOW_MS = 400, HIDE_MS = 160;
export interface Card { kind: LookKind | "step" | "job" | "ticket" | "issue" | "link"; id: string; repo?: string; rect: { left: number; top: number; bottom: number; /** the chip's right edge */ right: number; /** the chip stands in a list: its card goes beside it, not over the rows below */ inList?: boolean }; answer: RefAnswer | null; /** a step or job: read from the plan, nothing to ask */ plan?: PlanCard; /** a ticket, issue or other page: read from the chip and the chat, nothing to ask */ link?: LinkCard }
export interface RefTargets {
  agent: () => string;
  /** What a message, step, job or Sidekick reference chip does, or null when there is nothing to open (the chip then stays plain). */
  local: (kind: "msg" | "step" | "job" | "ref", id: string) => (() => void) | null;
  openCommit: (id: string) => void;
  /** What the plan says about a step or job chip, or null when it has no such one. */
  plan: (kind: "step" | "job", id: string) => PlanCard | null;
  /** What the chat's `jira` blocks say about a ticket, or null when none names it. */
  ticket: (key: string) => TicketFacts | null;
}
const CHIP = ".cx-ref[data-ref]";
const isLook = (k: string | undefined): k is LookKind => k === "sha" || k === "pr" || k === "branch" || k === "msg";
const opensWeb = (k: string | undefined): k is "pr" | "branch" => k === "pr" || k === "branch";
/** Where the list a chip stands in ends (its widest row), or 0 for a chip outside a list. A row is a full-width block, so
 *  its children are measured: a chip by its box (its clipped title is not counted), a run of text by its own range. */
function listRight(el: Element): number {
  const list = el.closest("li")?.parentElement;
  if (!list) return 0;
  let right = 0;
  for (const li of list.querySelectorAll(":scope > li")) {
    for (const n of li.childNodes) {
      if (n instanceof Element) { if (n.tagName !== "UL" && n.tagName !== "OL") right = Math.max(right, n.getBoundingClientRect().right); continue; }
      const r = document.createRange(); r.selectNodeContents(n); right = Math.max(right, r.getBoundingClientRect().right);
    }
  }
  return right;
}
/** The link kinds whose hover card reads the chip and the chat (refLookup.ts linkCard), whatever product they are in. */
const LINK_CARDS = new Set(["ticket", "issue"]);
const isLinkCard = (k: string | undefined): k is "ticket" | "issue" => LINK_CARDS.has(k ?? "");
/** A chip that is a link (pull request, ticket, issue) opens by itself. */
const isLink = (el: Element) => el.tagName === "A";

export function useRefChips(root: Ref<HTMLElement | null>, targets: RefTargets, version: () => unknown) {
  const card = shallowRef<Card | null>(null);
  let chip: HTMLElement | null = null, showT: ReturnType<typeof setTimeout> | undefined, hideT: ReturnType<typeof setTimeout> | undefined, frame = 0;
  const chipOf = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>(CHIP + ".cx-act") ?? null;

  const planOf = (el: HTMLElement) => { const { ref: k, id = "" } = el.dataset; return k === "step" || k === "job" ? targets.plan(k, id) : null; };
  const linkOf = (el: HTMLElement) => {
    const { ref: k, id = "", repo } = el.dataset, href = el.getAttribute("href") ?? "";
    if (k === "link") return { ...withCard(pageCard(href, el.querySelector("b")?.textContent ?? ""), linkMetaOf(href), href), icon: el.querySelector("img.cx-fav")?.getAttribute("src") ?? undefined };
    if (!isLinkCard(k)) return null;
    return withCard(linkCard(k, id, el.querySelector(".cx-lt")?.textContent ?? "", href, repo, k === "ticket" ? targets.ticket(id) : null), linkMetaOf(href), href);
  };
  const hasCard = (el: HTMLElement) => isLook(el.dataset.ref) || isLinkCard(el.dataset.ref) || el.dataset.ref === "link" || !!planOf(el);
  /** A pull request's repository: the chip's own link, else the one this chat links for the same number. */
  function repoOf(el: HTMLElement): string | undefined {
    const { ref: kind, id = "", repo } = el.dataset;
    if (kind !== "pr" || repo) return repo;
    const linked = new Set([...root.value?.querySelectorAll<HTMLElement>(`${CHIP}[data-repo]`) ?? []].filter((c) => c.dataset.id === id).map((c) => c.dataset.repo));
    return linked.size === 1 ? [...linked][0] : undefined;
  }

  /** Make each chip a button when it can do something, plain when it cannot. */
  function decorate() {
    frame = 0;
    for (const el of root.value?.querySelectorAll<HTMLElement>(CHIP) ?? []) {
      const { ref: kind, id = "" } = el.dataset;
      // what the chat has already read about a pull request gives its glyph and colour; nothing is asked for it here
      const known = kind === "pr" ? knownRef(targets.agent(), "pr", id, repoOf(el)) : undefined;
      if (known?.available && known.kind === "pr" && el.dataset.state !== known.pr.state) {
        el.dataset.state = known.pr.state;
        const glyph = el.querySelector(":scope > svg");
        if (glyph) glyph.innerHTML = iconPaths(known.pr.state === "merged" ? "git-merge" : known.pr.state === "closed" ? "git-pull-request-closed" : "git-pull-request");
      }
      // a Sidekick reference whose kind resolves says how its thing changed since ("from an older version") beside its label
      // a reference to a work (a draft's chip) says the work's live status from the page's one works store instead
      const work = kind === "ref" ? panelRefWork(id) : null, head = work ? workHead(work) : null;
      if (head) paintWorkChip(el, work!, head);
      else if (kind === "ref" && targets.local(kind, id)) {
        const st = panelRefStatus(id);
        if (st === undefined) void loadPanelRef(id, api as never).then((a) => { if (a) later(); });
        else if ((el.dataset.st ?? "") !== (st ?? "")) {
          el.dataset.st = st ?? "";
          el.querySelector(":scope > .cx-st")?.remove();
          if (st) { const b = document.createElement("span"); b.className = "cx-st"; b.textContent = st; el.append(b); }
        }
      }
      const on = !el.parentElement?.closest("a,button") && (hasCard(el) || ((kind === "step" || kind === "job" || kind === "ref") && !!targets.local(kind, id)));
      if (on === el.classList.contains("cx-act")) continue;
      el.classList.toggle("cx-act", on);
      if (isLink(el)) continue;
      if (on) { el.tabIndex = 0; el.setAttribute("role", opensWeb(kind) ? "link" : "button"); }
      else { el.removeAttribute("tabindex"); el.removeAttribute("role"); }
    }
    if (chip && !chip.isConnected) hide();
  }
  const later = () => { frame ||= requestAnimationFrame(decorate); };

  function show(el: HTMLElement) {
    clearTimeout(showT); clearTimeout(hideT);
    const kind = el.dataset.ref, id = el.dataset.id ?? "", plan = planOf(el), link = linkOf(el);
    if (!el.isConnected || (!isLook(kind) && !plan && !link)) return;
    chip?.removeAttribute("aria-describedby");
    chip = el; el.setAttribute("aria-describedby", "ref-card");
    const r = el.getBoundingClientRect(), agent = targets.agent();
    const repo = repoOf(el);
    const at = { kind: kind as Card["kind"], id, repo, rect: { left: r.left, top: r.top, bottom: r.bottom, right: Math.max(r.right, listRight(el)), inList: !!el.closest("li") } };
    // a page's title and icon went old while the chip stood: read them again (nothing is asked while they are fresh)
    if (el.dataset.fetch === "link") void wantLink(el.getAttribute("href")!, agent);
    if (!isLook(kind)) { card.value = { ...at, answer: null, plan: plan ?? undefined, link: link ?? undefined }; return; }
    card.value = { ...at, answer: knownRef(agent, kind, id, repo) ?? null };
    void loadRef(agent, kind, id, api, repo).then((answer) => { later(); if (chip === el && card.value && agent === targets.agent()) card.value = { ...at, answer }; });
  }
  const close = () => { chip?.removeAttribute("aria-describedby"); chip = null; card.value = null; };
  function hide() { clearTimeout(showT); clearTimeout(hideT); close(); }
  // closes the card only: the pointer may be on the next chip by now, and its card is on the way
  const hideSoon = () => { clearTimeout(showT); clearTimeout(hideT); hideT = setTimeout(close, HIDE_MS); };
  const keep = () => clearTimeout(hideT);

  async function openWeb(el: HTMLElement, kind: "pr" | "branch") {
    const agent = targets.agent(), id = el.dataset.id ?? "", repo = repoOf(el);
    const have = knownRef(agent, kind, id, repo);
    if (have) { const page = webPage(have); if (page) window.open(page, "_blank", "noopener"); else show(el); return; }
    // the tab opens inside the click, or the browser blocks it; it gets its address when the answer is here
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    const page = webPage(await loadRef(agent, kind, id, api, repo));
    if (page) tab?.location.replace(page);
    else { tab?.close(); void nextTick(() => show(el)); }
  }
  function act(el: HTMLElement) {
    const kind = el.dataset.ref, id = el.dataset.id ?? "";
    if (opensWeb(kind)) { void openWeb(el, kind); return; }
    const go = kind === "sha" ? () => targets.openCommit(id) : targets.local(kind as "msg" | "step" | "job" | "ref", id);
    // nothing to open (a message or step outside this chat): the card is the answer, also on touch
    if (go) { hide(); go(); } else show(el);
  }

  const over = (e: PointerEvent) => {
    const el = chipOf(e);
    if (!el || e.pointerType === "touch" || !hasCard(el)) return;
    if (el === chip) { keep(); return; }
    clearTimeout(showT); showT = setTimeout(() => show(el), SHOW_MS);
  };
  const out = (e: PointerEvent) => { const el = chipOf(e); if (el && !el.contains(e.relatedTarget as Node | null)) hideSoon(); };
  const focus = (e: FocusEvent) => { const el = chipOf(e); if (el?.matches(":focus-visible")) show(el); };
  const blur = (e: FocusEvent) => { if (chipOf(e)) hideSoon(); };
  const click = (e: MouseEvent) => { const el = chipOf(e); if (el && !isLink(el)) { e.preventDefault(); act(el); } };
  const keydown = (e: KeyboardEvent) => { const el = chipOf(e); if (el && !isLink(el) && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); act(el); } };
  // Esc closes the card first: this listener is added at set-up, before the chat's and the window's own Esc.
  const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && card.value) { e.preventDefault(); e.stopImmediatePropagation(); hide(); } };
  addEventListener("keydown", esc, true);
  // the owner scrolls: the card closes. A live chat that scrolls itself leaves it, so new output does not take it away.
  const scrolled = () => { if (card.value || showT) hide(); };

  const mo = typeof MutationObserver === "function" ? new MutationObserver(later) : null;
  const EVENTS = [["pointerover", over], ["pointerout", out], ["focusin", focus], ["focusout", blur], ["click", click], ["keydown", keydown]] as const;
  onMounted(() => {
    const el = root.value; if (!el) return;
    for (const [n, f] of EVENTS) el.addEventListener(n, f as EventListener);
    // a card is placed once, so scrolling by hand closes it
    for (const n of ["wheel", "touchmove"]) el.addEventListener(n, scrolled, { passive: true });
    mo?.observe(el, { childList: true, subtree: true });
    later();
  });
  watch(version, later, { flush: "post" });
  watch(targets.agent, hide);
  onBeforeUnmount(() => {
    const el = root.value;
    if (el) { for (const [n, f] of EVENTS) el.removeEventListener(n, f as EventListener); for (const n of ["wheel", "touchmove"]) el.removeEventListener(n, scrolled); }
    mo?.disconnect(); cancelAnimationFrame(frame); removeEventListener("keydown", esc, true); hide();
  });
  return { card, keep, hideSoon, hide };
}
