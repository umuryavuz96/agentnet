// Library page API: skills read from the account's folders, prompts stored here. Writes are root only (access.ts).
import type { Context, Hono } from "hono";
import { problem, type Env } from "../core/http";
import { rootOnly } from "../core/access";
import { setupLibrary } from "./standing";
import { deletePrompt, importSkills, listPrompts, listSkills, savePrompt, usePrompt } from "./library";

const idOf = (s: string) => (/^\d{1,9}$/.test(s) ? Number(s) : 0);

export function libraryRoutes(api: Hono<Env>) {
  api.get("/library", (c) => c.json({ skills: listSkills().map(({ path, ...s }) => ({ ...s, path: path.replace(process.env.HOME ?? "\0", "~") })), prompts: listPrompts(), setup: setupLibrary() })); // setup: what a standing agent or identity can add (standing.ts)
  const save = (id: number | null) => async (c: Context<Env>) => {
    const b = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!b || typeof b !== "object") return problem(c, 400, "Bad Request", "JSON body needed");
    const r = savePrompt(id, b);
    return "error" in r ? problem(c, r.status, r.status === 409 ? "Conflict" : r.status === 404 ? "Not Found" : "Bad Request", r.error) : c.json(r.prompt, id == null ? 201 : 200);
  };
  api.post("/library/prompts", rootOnly, save(null));
  api.put("/library/prompts/:id", rootOnly, (c) => save(idOf(c.req.param("id")) || -1)(c));
  api.delete("/library/prompts/:id", rootOnly, (c) => deletePrompt(idOf(c.req.param("id"))) ? c.json({ ok: true }) : problem(c, 404, "Not Found", "no such prompt"));
  api.post("/library/prompts/:id/use", rootOnly, async (c) => usePrompt(idOf(c.req.param("id")), (await c.req.json().catch(() => ({}))) ?? {}) ? c.json({ ok: true }) : problem(c, 404, "Not Found", "no such prompt"));
  api.post("/library/sources", rootOnly, async (c) => {
    const r = importSkills(((await c.req.json().catch(() => ({}))) as { path?: unknown } | null)?.path);
    return "error" in r ? problem(c, 400, "Bad Request", r.error) : c.json(r, 201);
  });
}
