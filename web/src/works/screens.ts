// The Screens tab by page (G535): shots of one work grouped by their page id, the page with the newest shot first, each page's
// versions newest first. The page and version come from the server (src/net/works/goalPanel.ts shot reader).
import type { ArtifactRow } from "./goalPanel";

export interface ScreenVersion { row: ArtifactRow; version: number; url: string | null }
export interface ScreenPage { page: string; versions: ScreenVersion[] }

/** All rows grouped by page. A row with no picture on disk stays, with url null: the tab count equals what is drawn. */
export function groupByPage(rows: ArtifactRow[]): ScreenPage[] {
  const by = new Map<string, ScreenVersion[]>();
  for (const row of rows) {
    const url = typeof row.view?.url === "string" ? row.view.url : null;
    const page = typeof row.view?.page === "string" && row.view.page ? row.view.page : "unknown";
    const version = typeof row.view?.version === "number" ? row.view.version : 1;
    (by.get(page) ?? by.set(page, []).get(page)!).push({ row, version, url });
  }
  const pages = [...by].map(([page, versions]) => ({ page, versions: versions.sort((a, b) => b.version - a.version || b.row.id - a.row.id) }));
  return pages.sort((a, b) => b.versions[0]!.row.at - a.versions[0]!.row.at || b.versions[0]!.row.id - a.versions[0]!.row.id);
}
