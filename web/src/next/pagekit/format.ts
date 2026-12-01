// Times and figures as the Mac app writes them (agentnet-mac Sources/Screens/Support/Format.swift).

/** "now", "4 m", "3 h", "2 d" since a millisecond time. */
export function ago(at: number | null | undefined, now: number): string {
  if (!at) return "";
  const m = Math.max(0, Math.floor((now - at) / 60000));
  return m < 1 ? "now" : m < 60 ? `${m} m` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`;
}
/** ago() with "ago" after it, for a list cell. */
export const agoText = (at: number | null | undefined, now: number) => { const a = ago(at, now); return !a || a === "now" ? a : a + " ago"; };
/** "14:05" */
export const clock = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "29 Nov, 14:05" */
export const dateTime = (at: number) => { const d = new Date(at); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${clock(at)}`; };
/** One line of at most n characters, cut with "…". */
export function oneLine(s: string, n = 140): string {
  const l = s.replace(/\s+/g, " ").trim();
  return l.length > n ? l.slice(0, n - 1) + "…" : l;
}
