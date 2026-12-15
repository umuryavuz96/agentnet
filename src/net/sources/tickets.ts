// The issue-tracker source: a ticket key (ABC-123) in a chat starts or joins a work. It names the tracker provider for its
// read-only tool; resolve reads the ticket's title and status through a live session that has the connector. It never writes
// to the tracker. A closed ticket asks the owner "Mark done?" (owner answer Q4); nothing here closes a work.
import { KEY, knownSiteKeys, TICKET_MARK, ticketKeyOk, ticketMarkOk } from "../../../plugin/shared/providers";
import type { AnchorHit, Source } from "./types";

const FIND = new RegExp(KEY.source.replace(/^\^|\$$/g, "").replace(/^/, "\\b") + "\\b", "g");
const LINK = /https:\/\/([a-z0-9-]+\.atlassian\.net)\/(?:browse\/|[^\s]*?selectedIssue=)([A-Z][A-Z0-9]{1,9}-[1-9]\d{0,6})/g;
const MARKS = new RegExp(TICKET_MARK, "g");

const str = (v: unknown) => (typeof v === "string" ? v : "");
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const ticketsSource: Source = {
  id: "tickets",
  provider: "jira",
  anchors: [{
    kind: "ticket",
    find(item) {
      const out = new Map<string, AnchorHit>(), known = knownSiteKeys();
      const add = (key: string, target?: Record<string, string>) => {
        const prefix = key.slice(0, key.indexOf("-"));
        const url = Object.hasOwn(known, prefix) ? known[prefix] + key : target?.host ? `https://${target.host}/browse/${key}` : undefined;
        if (!out.has(key)) out.set(key, { key, label: key, ...(target ? { target } : {}), ...(url ? { url } : {}) });
      };
      // a ticket marker is the writer's own word: a good one is the ticket, and a rejected one is not read again as text
      const marked: string[] = [];
      const text = item.text.replace(MARKS, (_, tracker: string, key: string, address?: string) => {
        if (ticketMarkOk(tracker, key, address)) { marked.push(key); return ` ${address ?? ""} `; }
        return " ";
      });
      for (const m of text.matchAll(LINK)) add(m[2]!, { host: m[1]! });
      for (const key of marked) add(key);
      for (const [key] of text.matchAll(FIND)) if (item.named || ticketKeyOk(key, Object.hasOwn(known, key.slice(0, key.indexOf("-"))))) add(key);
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
