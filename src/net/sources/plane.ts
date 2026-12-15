// Plane, a self-hosted ticket tracker. The service reads it with the owner's own key, so a card needs no live agent.
// The settings: AGENTNET_PLANE_ENV names a file with PLANE_URL, PLANE_WORKSPACE and PLANE_API_KEY. Its values go into a
// private object only: never into process.env, the page, a log or an agent. Certificates are always checked; a
// self-hosted site may use a local CA, so the system's trust list is added for these requests.
import { getCACertificates } from "node:tls";
import type { Card } from "../../../plugin/shared/providers";
import { loadEnvFile } from "../../core/envfile";
import type { Source } from "./types";

function settings() {
  const file = process.env.AGENTNET_PLANE_ENV;
  if (!file) return null;
  const env: Record<string, string | undefined> = {};
  loadEnvFile(file, env);
  const { PLANE_URL: url = "", PLANE_WORKSPACE: ws = "", PLANE_API_KEY: key = "" } = env;
  const base = url.replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+$/.test(base) || !/^[\w-]+$/.test(ws) || !key) return null;
  return { base, ws, key, host: new URL(base).hostname.toLowerCase().replace(/^www\./, "") };
}
type Settings = NonNullable<ReturnType<typeof settings>>;

let ca: string[] | undefined;
/** `gone`: what a 404 answers; without it a 404 throws like any other failure. */
async function get(s: Settings, path: string, gone?: false): Promise<any> {
  ca ??= [...getCACertificates("default"), ...getCACertificates("system")];
  // no redirects: the key goes to the configured site only
  const r = await fetch(`${s.base}/api/v1/workspaces/${s.ws}/${path}`, { headers: { "X-API-Key": s.key }, redirect: "error", signal: AbortSignal.timeout(3_000), tls: { ca } } as RequestInit);
  if (r.status === 404 && gone === false) return gone;
  if (!r.ok) throw new Error(`the tracker answered ${r.status}`);
  return r.json();
}
const rows = (v: any): any[] => (Array.isArray(v) ? v : v?.results ?? []);
const nameOf = (m: any): string => [m?.first_name, m?.last_name].filter(Boolean).join(" ") || m?.display_name || "";
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " " };
const plain = (html: string) => html.replace(/<[^>]*>/g, (tag) => (/^<\/?(p|br|li|div|h\d|tr)\b/i.test(tag) ? " " : "")).replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITY[e]!).replace(/\s+/g, " ").trim();
const cut = (t: string, max: number) => (t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t);

export const planeSource: Source = {
  id: "plane",
  provider: "plane",
  anchors: [],
  kinds: [],
  detect: () => false, // it adds nothing to a work: only cards and key links
  siteStamp() {
    const s = settings();
    return s ? `${s.base}/${s.ws}#${Bun.hash(s.key)}` : "";
  },
  async site() {
    const s = settings();
    if (!s) return null;
    const browse = `${s.base}/${s.ws}/browse/`;
    const projects = await get(s, "projects/?per_page=100").then(rows, () => null);
    return { host: s.host, keys: projects && Object.fromEntries(projects.flatMap((p) => (/^[A-Z][A-Z0-9]{1,9}$/.test(p?.identifier) ? [[p.identifier as string, browse]] : []))) };
  },
  async card(read): Promise<Card | null | false> {
    const s = settings();
    if (!s || read.host !== s.host || read.ws !== s.ws) return null;
    const issue = await get(s, `issues/${read.key}/`, false);
    if (issue === false) return false;
    const at = `projects/${encodeURIComponent(issue.project)}`;
    const [states, members, comments] = await Promise.all([get(s, `${at}/states/`), get(s, "members/"), get(s, `${at}/issues/${encodeURIComponent(issue.id)}/comments/`)]);
    const who = new Map(rows(members).map((m) => [m.id, nameOf(m)]));
    const last = rows(comments).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map((c) => ({ by: who.get(c.actor) ?? "", text: plain(String(c.comment_html ?? "")) })).find((c) => c.text);
    const priority = String(issue.priority ?? "");
    return {
      title: String(issue.name ?? ""),
      status: rows(states).find((x) => x.id === issue.state)?.name,
      priority: priority.charAt(0).toUpperCase() + priority.slice(1),
      owner: rows({ results: issue.assignees }).map((id) => who.get(id)).filter(Boolean).join(", "),
      ...(last ? { comment: cut(last.text, 200), commentBy: last.by } : {}),
    };
  },
};
