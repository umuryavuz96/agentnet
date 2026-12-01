// What the split shows now. It follows the shell's chat, but opening and closing beside a page, and switching to the
// full chat and back, happen inside a view transition (Shell.vue names the page and the pane), so the pane moves and the
// page box follows in the same frame. While the old picture is taken, the old state stays on screen: that is why this
// holds its own copy. It also owns the full chat's keys (⌘⇧F, Esc).
import { computed, nextTick, onBeforeUnmount, shallowRef, watch } from "vue";
import { toggleFull } from "../chat/windows";
import { shell } from "../shell/state";
import { fullKey, fullOf, fullSlides, paneWidth, slides, splitMode, type SplitMode } from "./split";

type Shown = { mode: SplitMode; agent: string; full: boolean | undefined; details: string | null; docked: boolean };

/** `onAgents` and `room` are the split's own. The rest is the old Agents page's details panel (components/ChatDock.vue):
 *  `details` is what it shows, `docked` whether it sits in the split, `taken` the width it takes there, and
 *  `holdsBoth` whether a chat and the panel fit together, so opening the chat keeps the panel. */
type Input = { onAgents: boolean; room: number; details?: string | null; docked?: boolean; taken?: number; holdsBoth?: boolean };

/** Marks the document while a split transition runs, so only then do the page and the pane move on their own. */
const MARK = "an-vt-split", FULL_MARK = "an-vt-full";

export function useSplit(input: () => Input) {
  /** the room the chat and the page share: a docked panel in `s` takes its width first */
  const chatRoom = (s: Pick<Shown, "details" | "docked">) => input().room - (s.docked && s.details ? input().taken ?? 0 : 0);
  const target = computed<Shown>(() => {
    const { onAgents, details = null, docked = false } = input();
    const room = chatRoom({ details, docked });
    return { mode: splitMode(shell.chat, onAgents, room), agent: shell.chat?.agent ?? "", full: fullOf(shell.chat, onAgents, room), details, docked };
  });
  const shown = shallowRef<Shown>(target.value);
  let latest = 0, pending = false;

  function slide(mark: string, apply: () => void) {
    const doc = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void>; ready: Promise<void> } };
    if (!doc.startViewTransition) { apply(); return; }
    const mine = ++latest;
    doc.documentElement.classList.remove(MARK, FULL_MARK);
    doc.documentElement.classList.add(mark);
    pending = true;
    const t = doc.startViewTransition(async () => { pending = false; apply(); await nextTick(); });
    t.ready.catch(() => {});
    void t.finished.finally(() => { if (mine === latest) doc.documentElement.classList.remove(mark); });
  }

  // the last state asked for; `shown` lags it while a transition takes its old picture
  let asked = target.value;
  watch(target, (next) => {
    const was = asked;
    // the same state again (the address echoes the switch back) must not restart the transition: its old picture would
    // then be the new state
    if (next.mode === was.mode && next.agent === was.agent && next.full === was.full && next.details === was.details && next.docked === was.docked) return;
    asked = next;
    // where both do not fit, the pane takes the inspector's room
    if (next.mode === "both" && was.mode !== "both" && !input().holdsBoth) shell.inspector = null;
    // a change of page closes the chat at once: the page has its own fade
    const apply = () => { shown.value = target.value; };
    if (fullSlides(was.full, next.full)) {
      if (matchMedia("(prefers-reduced-motion:reduce)").matches) { apply(); return; }
      // how far the full chat's left edge lies from the divider: it grows from there and goes back to it
      const room = chatRoom(next);
      document.documentElement.style.setProperty("--an-full-shift", `${room - paneWidth(shell.splitWidth, room)}px`);
      slide(FULL_MARK, apply);
      return;
    }
    // a docked panel opening or closing slides like the chat; another agent in it changes in place
    const panel = was.docked && next.docked && !was.details !== !next.details;
    // while a transition still waits for its old picture, it applies the latest state itself
    if ((slides(was.mode, next.mode) || panel) && input().onAgents) slide(MARK, apply); else if (!pending) apply();
  });

  function key(e: KeyboardEvent) {
    const full = shown.value.full;
    if (full === undefined || e.repeat || e.defaultPrevented || !fullKey(e, full)) return;
    if (e.key !== "Escape") { e.preventDefault(); toggleFull(); return; }
    // Esc belongs first to an open menu or sheet, and to any other listener of this press
    if (document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"]')) return;
    setTimeout(() => { if (!e.defaultPrevented && shown.value.full) toggleFull(); });
  }
  if (typeof window !== "undefined") { addEventListener("keydown", key); onBeforeUnmount(() => removeEventListener("keydown", key)); }

  /** the pane's width beside the page; a full chat keeps it, so the page under it does not resize */
  const room = computed(() => chatRoom(shown.value));
  const width = computed(() => (shown.value.mode === "both" || shown.value.full ? paneWidth(shell.splitWidth, room.value) : 0));
  return { shown, width, room };
}
