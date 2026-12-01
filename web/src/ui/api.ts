import { reactive, ref } from "vue";

/** Base for every request: the folder the page is served from. the site root when standalone, a path prefix inside a host. */
export const BASE = new URL("./", location.href).pathname;
export const url = (path: string) => BASE + path; // for EventSource, fetch and links

/** True after the server answered 401 to a write: this browser may read but not act. The next accepted write clears it. */
export const writeRefused = ref(false);

/** Call the API. `path` is relative to BASE with no leading slash: api("v1/panel/teams"). Throws an Error with the server's problem detail. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const r = await fetch(BASE + path, {
    method,
    headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (method !== "GET" && (r.ok || r.status === 401)) writeRefused.value = r.status === 401;
  if (r.status === 204) return undefined as T;
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.detail ?? (Array.isArray(data.errors) && data.errors.length ? data.errors.join("; ") : null) ?? data.title ?? `HTTP ${r.status}`), { code: data.code as string | undefined }, Array.isArray(data.errors) ? { errors: data.errors as string[] } : {});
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

export const toastMsg = reactive({ text: "", n: 0 });
export function toast(text: string) { toastMsg.text = text; const n = ++toastMsg.n; setTimeout(() => { if (toastMsg.n === n) toastMsg.text = ""; }, 3500); }
