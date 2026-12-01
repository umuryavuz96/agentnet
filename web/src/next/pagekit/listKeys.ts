// Arrow keys in a page's list of row buttons (role="option"): Up, Down, Home and End move the focus and pick that row,
// so the detail pane follows. Use as @keydown on the list box; the rows keep a roving tabindex.
export function listKeys(e: KeyboardEvent) {
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>("[role=option]")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
  if (to === null || !rows.length) return;
  e.preventDefault();
  const row = rows[Math.max(0, Math.min(rows.length - 1, to))]!;
  row.focus(); row.click();
}
