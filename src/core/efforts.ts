// The one list of effort levels, low to high. The router (src/net/routing.ts), the runtimes (ModelInfo.efforts) and the web read it from here.
export const EFFORTS: string[] = ["low", "medium", "high", "xhigh", "max"];
/** The levels from the lowest up to `top` (a model row says how high it goes), or none for no top. */
export const effortsUpTo = (top: string | undefined): string[] => (top && EFFORTS.includes(top) ? EFFORTS.slice(0, EFFORTS.indexOf(top) + 1) : []);
