// Channel C from Plane (docs/plans/work-id-spec-2026-12-06.md 3.4 plane_comment): the Plane sync script (outside this repo) reads the new
// comments of goal issues that agentnet did not write and posts them here. Each binds to its goal as a plane_comment artifact
// (key = Plane comment id). Panel auth; a POST is a root-only write (mount.ts isPanelWrite: loopback or the root token).
import type { Hono } from "hono";
import type { Env } from "../../core/http";
import { bad, body } from "../routes";
import { goalById } from "../ownerAsks";
import { bindArtifact } from "./bind";

export interface PlaneComment { goal: number; id: string; author?: string | null; text?: string | null; at?: number }
export interface PlaneIn { added: number; known: number; refused: { id: string | null; why: string }[] }

/** Bind each comment on its goal. A comment already in the index counts as known; a bad one is refused with the reason. */
export function planeCommentsIn(comments: PlaneComment[], now = Date.now()): PlaneIn {
  const out: PlaneIn = { added: 0, known: 0, refused: [] };
  for (const c of comments) {
    const id = typeof c?.id === "string" && c.id ? c.id : null, goal = Number(c?.goal);
    if (!goalById(goal)) { out.refused.push({ id, why: `no goal G${c?.goal}` }); continue; }
    try {
      const r = bindArtifact("plane_comment", { id, author: c.author ?? null, text: typeof c.text === "string" ? c.text.slice(0, 4000) : null }, { goal }, "owner", Number.isFinite(c.at) ? c.at! : now);
      if (r.added.length) out.added++; else out.known++;
    } catch (e) { out.refused.push({ id, why: (e as Error).message }); }
  }
  return out;
}

export function planeCommentRoutes(api: Hono<Env>) {
  api.post("/agentnet-panel/plane-comments", async (c) => {
    const b = await body(c as never);
    if (!Array.isArray(b.comments) || b.comments.length > 500) return bad(c as never, "comments: a list of at most 500 {goal, id, author, text, at}");
    return c.json(planeCommentsIn(b.comments as PlaneComment[]));
  });
}
