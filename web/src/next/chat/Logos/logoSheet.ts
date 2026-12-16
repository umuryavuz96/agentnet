// The chat's `.cx-logo` marks (link chips, ticket chips, hover cards): one rule per logo file, in the colour the provider
// registry gives it (plugin/shared/providers.ts). Markdown chips are HTML strings, so they name their logo with
// `data-logo` and this sheet draws it; a tool row draws the same files through Logo.vue. Pure: logoSheetInstall.ts adds
// the sheet to the page.
import { brandOf } from "../../../../../plugin/shared/providers";

/** `files`: "./connector-<logo>.svg" to its URL. */
export function logoRules(files: Record<string, string>): string {
  return Object.entries(files).flatMap(([path, url]) => {
    const logo = /connector-([a-z0-9]+)\.svg$/.exec(path)?.[1];
    if (!logo) return [];
    const brand = brandOf(logo), mask = `url("${url}")`;
    return [`.cx-logo[data-logo="${logo}"]{${brand ? `background:${brand};` : ""}-webkit-mask-image:${mask};mask-image:${mask}}`];
  }).join("\n");
}

/** A product's mark as HTML, for chips that are HTML strings (chatLinks.ts); the twin of Chip.vue's `logo`. */
export const logoHtml = (logo: string): string => `<span class="cx-logo" data-logo="${logo.replace(/[^a-z0-9]/g, "")}" aria-hidden="true"></span>`;
