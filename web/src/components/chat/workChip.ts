// The live status on a chat chip of a work (`:ref[<id> words]` the agent wrote for a draft or a tracked work;
// docs/plans/sidekick-architecture.md 5, D3). The chip reads the work's head from the page's one works store, so the chat chip,
// the header chip and the panel always say the same status. The chip wears the kind's mark and one status pill; the pill
// reserves the widest label, so a status change never resizes the chip, and a change cross-fades the pill only (opacity).
import type { WorkHead } from "../../../../src/net/works/api";
import { kindById } from "../../../../src/net/works/kinds";
import { STATUS_LABELS, statusWord } from "../../works/view";
import { iconPaths, isChatIcon } from "../../chatIcons";

/** The widest status label, in characters: the pill's reserved width. */
export const PILL_CH = Math.max(...STATUS_LABELS.map((l) => l.length));

export interface ChipPaint { kind: string; icon: string | null; status: string; label: string; tone: string; title: string }
/** What a work's chip shows. Pure. */
export function workChipPaint(h: Pick<WorkHead, "kind" | "status" | "title" | "statusBy" | "statusReason">): ChipPaint {
  const w = statusWord(h), icon = kindById(h.kind)?.icon ?? null, label = kindById(h.kind)?.label ?? "Work";
  const why = h.statusReason ? `: ${h.statusReason}` : "";
  return { kind: h.kind, icon: icon && isChatIcon(icon) ? icon : null, status: h.status, label: w.label, tone: w.tone, title: `${label} · ${w.label}${h.statusBy ? ` (by the ${h.statusBy}${why})` : ""}` };
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Paints the chip in place; does nothing when it already shows this status. */
export function paintWorkChip(el: HTMLElement, id: number, h: WorkHead) {
  const p = workChipPaint(h), key = `${id}|${p.kind}|${p.status}|${p.label}`;
  if (el.dataset.ws === key) return;
  const had = !!el.dataset.ws;
  el.dataset.ws = key; el.dataset.work = String(id); el.dataset.kind = p.kind; el.dataset.status = p.status;
  el.title = p.title;
  el.querySelector(":scope > .cx-st")?.remove(); // a work's chip says its status, not "from an older version"
  const glyph = el.querySelector(":scope > svg");
  if (glyph && p.icon && glyph.getAttribute("data-k") !== p.icon) { glyph.innerHTML = iconPaths(p.icon as Parameters<typeof iconPaths>[0]); glyph.setAttribute("data-k", p.icon); }
  let pill = el.querySelector<HTMLElement>(":scope > .cx-ws");
  if (!pill) { pill = document.createElement("span"); pill.className = "cx-ws"; pill.style.setProperty("--ws-ch", `${PILL_CH}ch`); el.append(pill); }
  pill.dataset.tone = p.tone; pill.textContent = p.label;
  if (had && !reduced() && typeof pill.animate === "function") pill.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" });
}
