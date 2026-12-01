// Lines as data (agentnet-mac Sources/Screens/Lines/LinesScreen.swift, old pages/Lines.vue; the shapes and chart maths
// are in web/src/lines.ts): the two orders, the head figures and the operations.
import type { LineRow, LineStatus } from "../../lines";

export type Order = "role" | "best";
export const ORDERS: readonly (readonly [Order, string])[] = [["role", "By role"], ["best", "Best first"]];
export function ordered(rows: readonly LineRow[], order: Order): LineRow[] {
  const name = (a: LineRow, b: LineRow) => a.line.localeCompare(b.line, "en-GB", { numeric: true });
  return [...rows].sort(order === "role"
    ? (a, b) => (a.role || "~").localeCompare(b.role || "~") || name(a, b)
    : (a, b) => (b.baseline ?? -1) - (a.baseline ?? -1) || (b.jobs ?? 0) - (a.jobs ?? 0) || name(a, b));
}
export function headFigures(rows: readonly LineRow[]) {
  return { live: rows.filter((l) => l.status !== "retired").length, all: rows.length, roles: new Set(rows.map((l) => l.role).filter(Boolean)).size, probation: rows.filter((l) => l.status === "probation").length };
}
/** "2 live · best 5.0" for a role. */
export function roleNote(rows: readonly LineRow[], role: string): string {
  const l = rows.filter((r) => r.role === role), b = l.map((r) => r.baseline).filter((x): x is number => x != null);
  return `${l.filter((r) => r.status !== "retired").length} live` + (b.length ? ` · best ${Math.max(...b).toFixed(1)}` : "");
}
export const statusTone = (s: LineStatus): "ok" | "warn" | "neutral" => (s === "active" ? "ok" : s === "probation" ? "warn" : "neutral");
export type LineOp = "retire" | "fork" | "activate";
export const OPS: Record<LineOp, { label: string; ask: (n: string) => string; done: (n: string) => string }> = {
  retire: { label: "Retire", ask: (n) => `Retire line ${n}?`, done: (n) => `Retired ${n}` },
  fork: { label: "Fork", ask: (n) => `Fork line ${n}?`, done: (n) => `Forked ${n}` },
  activate: { label: "Activate", ask: (n) => `Activate line ${n}?`, done: (n) => `Activated ${n}` },
};
/** The operations that change something for a line in this state. */
export const opsFor = (s: LineStatus): LineOp[] => (s === "active" ? ["fork", "retire"] : s === "retired" ? ["activate", "fork"] : ["activate", "fork", "retire"]);
/** The bar of a baseline on the 0-5 scale: green from 4, amber from 3, red under it. No baseline, no tone. */
export const baselineTone = (b: number | null | undefined): "ok" | "warn" | "bad" | "" => (b == null ? "" : b >= 4 ? "ok" : b >= 3 ? "warn" : "bad");
/** A list drawn in two cards that run down the left one, then the right one. */
export function halves<T>(rows: readonly T[]): T[][] {
  const cut = Math.ceil(rows.length / 2);
  return [rows.slice(0, cut), rows.slice(cut)].filter((h) => h.length);
}
