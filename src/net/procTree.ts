// Leaf module: process-tree check. No imports, so windows.ts can use it without loading the routes hub.
/** Is `pid` one of `roots` or a descendant of one? `ppid` looks a parent up. */
export function inTree(pid: number, roots: number[], ppid: (p: number) => number | null): boolean {
  for (let p: number | null = pid, i = 0; p && p > 1 && i < 32; p = ppid(p), i++) if (roots.includes(p)) return true;
  return false;
}
