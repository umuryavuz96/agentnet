// The issue-tracker source: a ticket key (ABC-123) in a chat starts or joins a work. It names the tracker provider for its
// read-only tool; resolve reads the ticket's title and status through a live session that has the connector. It never writes
// to the tracker. A closed ticket asks the owner "Mark done?" (owner answer Q4); nothing here closes a work.
import { KEY } from "../../../plugin/hooks/providers";
import type { AnchorHit, Source } from "./types";

const FIND = new RegExp(KEY.source.replace(/^\^|\$$/g, "").replace(/^/, "\\b") + "\\b", "g");
const LINK = /https:\/\/([a-z0-9-]+\.atlassian\.net)\/(?:browse\/|[^\s]*?selectedIssue=)([A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6})/g;
/** Prefixes that are encodings, standards or versions, never a ticket project. */
const NOT_A_PROJECT = new Set(["UTF", "ISO", "SHA", "RFC", "GPT", "HTTP", "ES", "MD", "TLS", "SSL", "IEEE", "CVE", "COVID", "MP", "AES", "RSA", "X", "IPV", "PEP", "ECMA", "TCP", "UDP", "WCAG", "BS", "EN", "DIN"]);

const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const ticketsSource: Source = {
  id: "tickets",
  provider: "jira",
  anchors: [{
    kind: "ticket",
    find(item) {
      const out = new Map<string, AnchorHit>();
      for (const m of item.text.matchAll(LINK)) if (!out.has(m[2]!)) out.set(m[2]!, { key: m[2]!, label: m[2]!, target: { host: m[1]! } });
      for (const m of item.text.matchAll(FIND)) {
        const key = m[0], project = key.slice(0, key.indexOf("-"));
        if (!out.has(key) && !NOT_A_PROJECT.has(project)) out.set(key, { key, label: key });
      }
      return [...out.values()];
    },
  }],
  kinds: [],
  async resolve(ref, io) {
    const key = ref.target.key ?? "", host = ref.target.host;
    if (!host) return { available: false, reason: "no tracker host is known for this key" };
    try {
      const f = obj(obj(await io.read("getJiraIssue", { cloudId: host, issueIdOrKey: key })).fields);
      return { available: true, title: str(f.summary), status: str(obj(f.status).name), url: `https://${host}/browse/${key}` };
    } catch (e) { return { available: false, reason: (e as Error).message }; }
  },
};
