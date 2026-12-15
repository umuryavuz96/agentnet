// The tool a work or draft goes to, for its logo (docs/plans/sidekick-architecture.md 15.12). One lookup for every surface
// that draws a work: the Sidekick home card, the switcher row, the work's own header. The server sends the hints
// (WorkHead.hint); the provider registry (plugin/shared/providers.ts) decides what they mean. Pure: no Vue, no requests.
import { parseLink, providerById, providerNamedIn } from "../../../plugin/shared/providers";
import type { WorkHead } from "../../../src/net/works/api";

/** A provider id, read in order: the draft's meta.tool, then the provider of a web address in its meta, then the provider of
 *  the work's first anchor, then the provider its title names (registry labels and hosts); else null (the kind's own icon is drawn). */
export function toolOf(h: (Pick<WorkHead, "hint"> & { title?: string }) | null | undefined): string | null {
  const t = h?.hint;
  if (!t) return null;
  if (t.tool && providerById(t.tool)) return t.tool;
  const fromLink = t.link ? parseLink(t.link).provider?.id ?? null : null;
  if (fromLink) return fromLink;
  if (t.anchor && providerById(t.anchor)) return t.anchor;
  return h?.title ? providerNamedIn(h.title)?.id ?? null : null;
}
