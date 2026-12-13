import { reactive, ref } from "vue";

/** Base for every request: the folder the page is served from. the site root when standalone, a path prefix inside a host. */
export const BASE = new URL("./", location.href).pathname;
export const url = (path: string) => BASE + path; // for EventSource, fetch and links

/** True after the server answered 401 to a write: this browser may read but not act. The next accepted write clears it. */
export const writeRefused = ref(false);

/** A read ends in content or an error within this time: a request queued behind full browser connections never settles by itself. */
export const READ_DEADLINE_MS = 10_000;

/** Call the API. `path` is relative to BASE with no leading slash: api("v1/panel/teams"). Throws an Error with the server's problem detail, the HTTP `status`, its `code` and the `field` it is about.
 *  A GET rejects after READ_DEADLINE_MS with "The read took too long"; a write has no deadline (it must not be cut). */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const signal = method === "GET" ? AbortSignal.timeout(READ_DEADLINE_MS) : undefined;
  let r: Response, data: Record<string, unknown> & { detail?: string; errors?: unknown; title?: string; code?: string; field?: string };
  try {
    r = await fetch(BASE + path, {
      method, signal,
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (method !== "GET" && (r.ok || r.status === 401)) writeRefused.value = r.status === 401;
    if (r.status === 204) return undefined as T;
    data = await r.json().catch((e) => { if (signal?.aborted) throw e; return {}; });
  } catch (e) {
    if (signal?.aborted) throw new Error("The read took too long");
    throw e;
  }
  if (!r.ok) throw Object.assign(new Error(data.detail ?? (Array.isArray(data.errors) && data.errors.length ? data.errors.join("; ") : null) ?? data.title ?? `HTTP ${r.status}`), { status: r.status, code: data.code as string | undefined, field: data.field as string | undefined }, Array.isArray(data.errors) ? { errors: data.errors as string[] } : {});
  return data as T;
}

export function ago(t: number | null | undefined) {
  if (!t) return "never";
  const d = Date.now() / 1000 - t, a = Math.abs(d), pre = d < 0 ? "in " : "", suf = d < 0 ? "" : " ago";
  if (a < 90) return d < 0 ? "in a moment" : "just now";
  if (a < 5400) return `${pre}${Math.round(a / 60)} min${suf}`;
  if (a < 129600) return `${pre}${Math.round(a / 3600)} h${suf}`;
  return `${pre}${Math.round(a / 86400)} d${suf}`;
}

export interface ToastAction { label: string; run: () => void }
export const toastMsg = reactive({ text: "", n: 0, action: null as ToastAction | null });
/** The one confirming line. `action` adds one button (an Undo); `ms` how long it stays. */
export function toast(text: string, action: ToastAction | null = null, ms = 3500) {
  toastMsg.text = text; toastMsg.action = action; const n = ++toastMsg.n;
  setTimeout(() => { if (toastMsg.n === n) { toastMsg.text = ""; toastMsg.action = null; } }, ms);
}
/** The toast's button was pressed: it runs once and the toast goes. */
export function runToastAction() { const a = toastMsg.action; toastMsg.text = ""; toastMsg.action = null; toastMsg.n++; a?.run(); }
