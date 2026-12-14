// A page that stays open for days keeps the bundle it loaded. The stream's `hello` names the build the server serves
// now (src/net/webBuild.ts); when it differs from this page's own, the page loads it by itself.

/** The entry script this page runs ("assets/index-AbC123.js"); "" in a dev server or a test. */
export function ownBuild(doc: Pick<Document, "querySelector"> | undefined = typeof document === "undefined" ? undefined : document): string {
  const src = doc?.querySelector?.('script[type="module"][src*="assets/"]')?.getAttribute("src") ?? "";
  return /assets\/[^"?#]+\.js$/.exec(src)?.[0] ?? "";
}
/** Is the page being typed in? A reload then waits, so no text is lost. */
export const typing = (el: Element | null | undefined): boolean => {
  const e = el as (HTMLElement & { value?: string }) | null | undefined;
  if (!e) return false;
  if (e.isContentEditable) return !!e.textContent?.trim();
  return (e.tagName === "TEXTAREA" || e.tagName === "INPUT") && !!e.value?.trim();
};
/** Reload when the server's build is known, this page's own is known and they differ, and nobody types here. */
export const mustReload = (server: unknown, own: string, busy: boolean): boolean => typeof server === "string" && server !== "" && own !== "" && server !== own && !busy;

/** Called on every hello. A page that is busy tries again at its next hello or when it is shown again. */
export function checkBuild(server: unknown, reload: () => void = () => location.reload(), tried: Pick<Storage, "getItem" | "setItem"> | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage): boolean {
  const go = mustReload(server, ownBuild(), typeof document !== "undefined" && typing(document.activeElement));
  if (!go || tried?.getItem("an-build-reload") === server) return false; // once for each build: a page that cannot read its own build never loops
  tried?.setItem("an-build-reload", String(server));
  reload();
  return true;
}
