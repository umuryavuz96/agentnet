// Pages that show only while the service offers them: a page with an entry here is left out of the side menu, the phone's
// More sheet and the palette while its gate says no. A page with no entry always shows. A gate is a property of the page,
// read the same way by every menu.
import type { GATED_PAGES, Page } from "./router";
import { works } from "./works/store";

const GATES: Record<(typeof GATED_PAGES)[number], () => boolean> = {
  /** Sidekick's works: only while GET /v1/panel/works answers */
  works: () => works.enabled === true,
  /** one commit: reached by its link only, so no menu lists it */
  commit: () => false,
};
export const pageOn = (p: Page): boolean => (GATES as Partial<Record<Page, () => boolean>>)[p]?.() ?? true;
