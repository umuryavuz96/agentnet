// A picture the server answered 404 for may only be early: the channel message that names it is still queued. Ask again, later and later.
export const RETRY_MAX = 5;
const BASE = 1200;
/** Milliseconds to wait before try number `n` (0 = first retry), or null when the tries are used up. */
export const retryDelay = (n: number): number | null => (n < RETRY_MAX ? BASE * 2 ** n : null);
/** The address for try number `n`: its own, so the browser does not hand back the failed answer. */
export const retrySrc = (src: string, n: number): string => (n > 0 ? `${src}${src.includes("?") ? "&" : "?"}r=${n}` : src);
