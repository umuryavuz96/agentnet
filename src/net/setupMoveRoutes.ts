import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { setupMoveTitle, setupMoveText } from "../runtime/setupSource";
import { type Env } from "../core/http";
import { accountExists, DEFAULT_ACCOUNT } from "./accounts";
import { applyMove, hasMoveItems, moveCounts, movePaths, previewMove, undoMove, type MovePaths } from "./setupMove";

const marker = (p = movePaths()) => join(p.root, "data", "setup-move-dismissed");
export function moveOffer(p: MovePaths = movePaths(), signed = accountExists(DEFAULT_ACCOUNT)): boolean {
  if (!signed || existsSync(marker(p))) return false;
  const base = join(p.agents, "base", "setup.json");
  if (existsSync(base)) { try { const data = JSON.parse(readFileSync(base, "utf8")); if (!data || Array.isArray(data) || typeof data !== "object" || Object.keys(data).some((k) => !["description", "default"].includes(k))) return false; } catch { return false; } }
  if (existsSync(join(p.agents, "base", "rules.md"))) return false;
  return hasMoveItems(p);
}
export function setupMoveRoutes(api: Hono<Env>) {
  api.get("/setup-move/preview", (c) => c.json({ ...previewMove(), intro: setupMoveTitle, counts: moveCounts(), undo: existsSync(join(movePaths().root, "setup-move", "manifest.json")) }));
  api.get("/setup-move/offer", (c) => c.json({ offer: moveOffer(), title: setupMoveTitle, text: setupMoveText }));
  api.post("/setup-move/dismiss", (c) => { mkdirSync(join(movePaths().root, "data"), { recursive: true, mode: 0o700 }); writeFileSync(marker(), "dismissed\n", { mode: 0o600 }); return c.json({ ok: true }); });
  api.post("/setup-move/apply", async (c) => { const input = await c.req.json().catch(() => ({})), b = input && typeof input === "object" ? input : {}; const r = applyMove(movePaths(), b.id, b.items); return c.json(r.ok ? r : { ...r, detail: r.error }, r.ok ? 200 : 409); });
  api.post("/setup-move/undo", (c) => { const r = undoMove(); return c.json(r.ok ? r : { ...r, detail: r.error }, r.ok ? 200 : 409); });
}
