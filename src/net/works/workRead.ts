// work_draft get on a tracked work: what the attached agent needs to build from its design (owner, 4 Dec: "how agent easily take
// this into account when tracking of the job started ?"). Each tracked frame with a picture path the agent can Read, its boxes,
// what changed since the version before, and the latest code plan. Names no product: a frame is whatever a source gave.
import { db } from "../../core/db";
import { latestPlan } from "./graph";
import { frameView, imageFile, overview } from "./pictures";
import type { Rect } from "./pictureTypes";
import { Refused } from "./status";
import { workById } from "./store";
import { designLine } from "./link";
import { markingOf, type Marking } from "./marking";
import { COPY_SHOWS, panelShows, type PanelShows } from "./panelShows";

export interface ReadFrame {
  id: number; name: string; source: string; page: string | null; state: string;
  /** an absolute path on this machine: open it with Read */ picture: string | null;
  size: { w: number; h: number }; version: string;
  /** "marking": the boxes are not drawn yet, `boxes` is [] for now; "marked": the boxes are final; "failed": marking failed, the owner presses Mark again */ marking: Marking;
  compare: { percent: number | null; stale: boolean };
  change: { changed: number; gone: number; added: number; noticedAt: number } | null;
  boxes: { key: string; name: string; kind: string; text: string; rect: Rect; origin: string; changed: boolean; ignored: boolean }[];
}
export interface ReadAnswer {
  work: { id: number; title: string; status: string };
  design: { frames: ReadFrame[]; shows: string };
  code: { rev: number; approved: boolean; graph: unknown } | null;
  shows: PanelShows;
  next: string;
}

export const attached = (workId: number, agentId: string) => !!db().query("SELECT 1 FROM work_chats WHERE work_id = ? AND agent_id = ?").get(workId, agentId);

/** work_draft {op: "get", id} on a tracked work. Only an agent whose chat is attached may read it. */
export function readWork(who: { id: string }, id: number): ReadAnswer {
  const w = workById(id);
  if (!w) throw new Refused("no such work", 404);
  if (!attached(w.id, who.id)) throw new Refused("your chat is not attached to this work: track it first (op track)", 403);
  const frames: ReadFrame[] = overview(w.id).frames.filter((f) => f.membership.state === "tracked").map((f) => {
    const v = frameView(w.id, f.id)!;
    return {
      id: f.id, name: f.name, source: v.picture.source, page: f.page?.name ?? null, state: f.membership.state,
      picture: imageFile(f.id, f.version.id), size: f.size, version: f.version.id, marking: markingOf(f.id),
      compare: { percent: f.percent, stale: f.stale },
      change: v.change ? { changed: v.change.changed, gone: v.change.gone, added: v.change.added, noticedAt: v.change.noticedAt } : null,
      boxes: v.boxes.map((b) => ({ key: b.key, name: b.name, kind: b.kind, text: b.text, rect: { x: b.x, y: b.y, w: b.w, h: b.h }, origin: b.origin, changed: b.changed, ignored: b.ignored })),
    };
  });
  const p = latestPlan(w.id);
  return {
    work: { id: w.id, title: w.title, status: w.state },
    design: { frames, shows: designLine(w.id, 0) },
    code: p ? { rev: p.rev, approved: !!p.approvedAt, graph: p.graph } : null,
    shows: panelShows(w.id),
    next: `${frames.length ? "Read each picture path with Read. Box rects are in picture pixels. Build to the approved plan." : "No frame yet: link one with op link."} ${COPY_SHOWS}`,
  };
}
