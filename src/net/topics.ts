// Watch topics of the panel stream (stream.ts): a page says what it shows with POST /agentnet/watch {cid, topic, on}, and the
// stream runs that topic for it while it is on. A topic is `<kind>` or `<kind>:<arg>` ("trails", "hooks", "feed:backend-1").
// A part of the service adds its kind here; the stream knows no kind by name. One stream per page then carries the map, the hooks
// and every chat it shows: HTTP/1.1 gives a browser profile only 6 connections per host (G549). A repeat "on" restarts a run.
import type { Env } from "../core/http";

export interface TopicCtx {
  /** The panel stream this run belongs to. */
  cid: string;
  /** The credential of the stream's request (access.ts panelCred). */
  auth: Env["Variables"]["auth"];
  /** Put one frame on the stream. */
  write: (event: string, data: Record<string, unknown>) => void;
}
/** Starts a run of the topic for one stream; returns the function that stops it. */
export type TopicStart = (arg: string, ctx: TopicCtx) => () => void;

const kinds = new Map<string, { start: TopicStart; valid: (arg: string) => boolean }>();

/** Add a kind. `valid` says which args it takes; the default takes none (a bare `<kind>`). */
export function topicKind(kind: string, start: TopicStart, valid: (arg: string) => boolean = (arg) => arg === "") {
  kinds.set(kind, { start, valid });
}

/** Start a topic: `stop` on success, 404 for an unknown kind, 422 for an arg the kind refuses. */
export function startTopic(topic: string, ctx: TopicCtx): { stop: () => void } | { status: 404 | 422 } {
  const i = topic.indexOf(":"), kind = i < 0 ? topic : topic.slice(0, i), arg = i < 0 ? "" : topic.slice(i + 1);
  const k = kinds.get(kind);
  if (!k) return { status: 404 };
  if (!k.valid(arg)) return { status: 422 };
  return { stop: k.start(arg, ctx) };
}
