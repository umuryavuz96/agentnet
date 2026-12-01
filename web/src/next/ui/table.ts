// The table's logic as pure functions (the Mac app's native Table: agentnet-mac Sources/Screens/Support/NativeKit.swift
// paneTable, fitColumns): sort, keyboard selection, which columns fit, remembered hidden columns and widths.
export interface Column<R> {
  key: string;
  title: string;
  /** px; omit on the one flex column, which takes what is left */
  width?: number;
  /** the least px this column may get (flex column too); default 60 */
  min?: number;
  /** the cell's text when no #cell-<key> slot draws it */
  text?: (r: R) => string;
  /** the sort value; omit for a column that does not sort */
  sort?: (r: R) => string | number | null | undefined;
  align?: "left" | "right";
  mono?: boolean;
  /** dropped first when the table is narrow (right to left), back when there is room (NativeKit fitColumns drop) */
  droppable?: boolean;
  /** the owner can hide it from the header menu (default true; the flex column never) */
  hideable?: boolean;
}
export type Sort = { key: string; dir: "asc" | "desc" } | null;

/** A click on a header: a new column sorts ascending, the same column flips. */
export function nextSort(cur: Sort, key: string): Sort {
  return cur && cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" };
}

/** Rows sorted by the column's value; stable, empty values last in both directions, numbers before text. */
export function sortRows<R>(rows: readonly R[], cols: readonly Column<R>[], sort: Sort): R[] {
  const col = sort && cols.find((c) => c.key === sort.key);
  if (!sort || !col?.sort) return rows.slice();
  const f = col.sort, m = sort.dir === "asc" ? 1 : -1;
  return rows.map((r, i) => ({ r, i, v: f(r) })).sort((a, b) => {
    const ae = a.v == null || a.v === "", be = b.v == null || b.v === "";
    if (ae || be) return ae && be ? a.i - b.i : ae ? 1 : -1;
    const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v
      : typeof a.v === "number" ? -1 : typeof b.v === "number" ? 1
      : String(a.v).localeCompare(String(b.v), "en-GB", { numeric: true, sensitivity: "base" });
    return c ? c * m : a.i - b.i;
  }).map((x) => x.r);
}

/** The selection after a key: ArrowUp/Down move one, Home/End jump; nothing selected goes to the first (or last). */
export function moveSelection(keys: readonly string[], cur: string | null, key: string): string | null {
  if (!keys.length) return null;
  const i = cur == null ? -1 : keys.indexOf(cur);
  switch (key) {
    case "ArrowDown": return keys[i < 0 ? 0 : Math.min(keys.length - 1, i + 1)];
    case "ArrowUp": return keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)];
    case "Home": return keys[0];
    case "End": return keys[keys.length - 1];
    default: return cur;
  }
}

/** A fixed column this wide or wider holds long text: it shares the spare width until the owner sizes it. */
export const LONG = 240;
/** The most the name column (the one without a width) takes beside such a column. */
const NAME_MAX = "min(260px,22%)";
const grows = <R>(c: Column<R>, widths: Record<string, number>) => c.width !== undefined && c.width >= LONG && widths[c.key] === undefined;

/** The column that takes what is left of a sized table: the name column (the one without a width), else a long-text
 *  column, else the last one. */
export const fillColumn = <R>(cols: readonly Column<R>[]) => cols.find((c) => c.width === undefined) ?? cols.find((c) => c.width !== undefined && c.width >= LONG) ?? cols[cols.length - 1];

/** Widths without the fill column's own: it takes what is left again, so a column shown anew finds room. */
export function unfill<R>(cols: readonly Column<R>[], widths: Record<string, number>): Record<string, number> {
  const out = { ...widths };
  delete out[fillColumn(cols)!.key];
  return out;
}

/** The columns shown in `room` px: the owner's hidden ones are out, then droppable ones go from the right until the
 *  minimums (plus `gap` between columns) fit. The flex column (no width) always stays. A table the owner has sized
 *  holds the widths of the columns it showed: one without a width comes back only when it fits beside all of them as
 *  they are, so a divider drag never changes which columns show. */
export function fitColumns<R>(cols: readonly Column<R>[], room: number, hidden: ReadonlySet<string>, widths: Record<string, number> = {}, gap = 12): Column<R>[] {
  let shown = cols.filter((c) => c.width === undefined || !hidden.has(c.key));
  const fill = fillColumn(cols);
  const asks = (c: Column<R>) => Math.max(c.min ?? 60, widths[c.key] ?? (c.width === undefined || grows(c, widths) ? 0 : c.width));
  // the flex or long column that takes the rest can give down to its least
  const least = (c: Column<R>) => (c === fill && (c.width === undefined || c.width >= LONG) ? c.min ?? 60 : asks(c));
  const drop = (size: (c: Column<R>) => number, may: (c: Column<R>) => boolean) => {
    const need = () => shown.reduce((s, c) => s + size(c), 0) + gap * Math.max(0, shown.length - 1);
    for (let i = shown.length - 1; i >= 0 && need() > room; i--) if (shown[i].droppable && shown[i].width !== undefined && may(shown[i])) shown = shown.filter((_, j) => j !== i);
  };
  if (shown.some((c) => widths[c.key] !== undefined)) drop(asks, (c) => widths[c.key] === undefined);
  drop(least, () => true);
  return shown;
}

/** CSS grid columns for the shown columns: a fixed column takes its width and shrinks toward its minimum only when the
 *  table is too narrow; the spare width goes to the long-text columns (the name column then stops at a sane width),
 *  else to the name column. */
export function gridTemplate<R>(cols: readonly Column<R>[], widths: Record<string, number> = {}): string {
  const long = cols.some((c) => grows(c, widths)), fill = fillColumn(cols);
  const name = cols.some((c) => c.width === undefined && widths[c.key] === undefined);
  return cols.map((c) => {
    const min = c.min ?? 60, own = widths[c.key];
    if (c.width === undefined && own === undefined) return `minmax(${min}px,${long ? NAME_MAX : "1fr"})`;
    // a divider drag stores every column's width: the fill column still takes the rest of the table
    if (grows(c, widths) || (!name && !long && c === fill)) return `minmax(${min}px,1fr)`;
    return `minmax(${min}px,${Math.max(min, Math.round(own ?? c.width!))}px)`;
  }).join(" ");
}

/** The column right of divider `i` that takes up the change: the name column, else a long-text column, else the last
 *  one (the Mac table's flex column absorbs first, NativeKit fit). */
function absorber<R>(cols: readonly Column<R>[], i: number): number {
  const after = (f: (c: Column<R>) => boolean) => cols.findIndex((c, j) => j > i && f(c));
  const flex = after((c) => c.width === undefined), long = after((c) => c.width !== undefined && c.width >= LONG);
  return flex >= 0 ? flex : long >= 0 ? long : cols.length - 1;
}

/** The widths to store while the divider right of column `i` moves by `dx` from the measured `px`: column `i` takes
 *  the whole move, so the divider follows the pointer 1:1, and the columns left of it stay. The absorber gives (or
 *  takes) the width first, then the others right of the divider give down to their least. Every shown column is stored
 *  (and no other one), in whole px rounded down, so the same columns still fit. */
export function dragDivider<R>(cols: readonly Column<R>[], px: readonly number[], i: number, dx: number, widths: Record<string, number> = {}): Record<string, number> {
  if (!cols[i] || !cols[i + 1]) return widths;
  const min = (j: number) => cols[j].min ?? 60, spare = (j: number) => Math.max(0, px[j] - min(j));
  const take = absorber(cols, i);
  const givers = [take, ...cols.map((_, j) => j).filter((j) => j > i && j !== take)];
  const most = givers.reduce((s, j) => s + spare(j), 0);
  const d = Math.max(Math.min(0, min(i) - px[i]), Math.min(most, dx));
  const next = px.slice();
  next[i] += d;
  if (d < 0) next[take] -= d;
  else for (let k = 0, left = d; left > 0 && k < givers.length; k++) {
    const give = Math.min(left, spare(givers[k]));
    next[givers[k]] -= give; left -= give;
  }
  return Object.fromEntries(cols.map((c, j) => [c.key, Math.floor(next[j] + 1e-6)]));
}

/** Per-table memory (hidden columns, widths, sort) in localStorage under "agentnet.next.table.<id>". */
export interface TableMemory { hidden: string[]; widths: Record<string, number>; sort: Sort }
export function readMemory(id: string, s: Pick<Storage, "getItem"> | null = safeStore()): TableMemory {
  try {
    const v = JSON.parse(s?.getItem("agentnet.next.table." + id) ?? "null");
    if (v && Array.isArray(v.hidden) && typeof v.widths === "object") return { hidden: v.hidden, widths: v.widths, sort: v.sort ?? null };
  } catch { /* fall through */ }
  return { hidden: [], widths: {}, sort: null };
}
export function writeMemory(id: string, m: TableMemory, s: Pick<Storage, "setItem"> | null = safeStore()) {
  try { s?.setItem("agentnet.next.table." + id, JSON.stringify(m)); } catch { /* not remembered */ }
}
function safeStore(): Storage | null { try { return localStorage; } catch { return null; } }
