// Part "install" (AGENT-1068, 1069): add, list and remove a pack. The contract: docs/plans/team-packs-2026-12-12.md, part 6.
import type { Context, Hono } from "hono";
import { bearer, problem, type Env } from "../core/http";
import { audit } from "../core/logger";
import { agentByToken, body } from "../net/routes";
import { installPack, PackRefused, refusal, removePack, withPack } from "./install";
import { safe } from "./installCli";
import { installedPack, installedPacks, missingNeeds } from "./load";
import type { Installed, PackBrings, PackCard } from "./types";

const P = "/agentnet-panel/packs";
/** Each command on one line, so no page and no terminal can show a part of it as a line of its own. */
const shown = (b: PackBrings): PackBrings => ({ servers: b.servers.map((s) => ({ ...s, runs: safe(s.runs), ...(s.note ? { note: safe(s.note) } : {}) })), skills: b.skills, hooks: b.hooks.map((h) => ({ ...h, command: safe(h.command) })) });
const view = (p: Installed) => ({
  name: p.name, version: p.version, description: p.description, good_at: p.good_at, flows: p.flows.map((f) => f.name), needs: p.needs, source: p.record.source, installed: true,
  brings: shown(p.brings), hooks_ok: p.record.hooks_ok, changed: p.changed, missing: missingNeeds(p), commit: p.record.commit, accepted_at: p.record.accepted_at,
} satisfies PackCard & Record<string, unknown>);

export function packRoutes(api: Hono<Env>) {
  const did = (c: Context<Env>, what: string, name: string, more = {}) => audit(c.get("actor"), `agentnet.pack-${what}`, name, "ok", c.get("trace"), more);
  const refused = (c: Context, e: unknown) => { if (!(e instanceof PackRefused)) throw e; return problem(c, e.status, e.status === 404 ? "Not Found" : "Can't do that", e.message, e.faults ? { faults: e.faults } : {}); };
  /** The director's token passes the panel rules, and a pack is the owner's yes: so an agent is refused here. `command`: what the owner types. */
  const agentAsks = (c: Context, command: string) => (agentByToken(bearer(c)) ? problem(c, 403, "Forbidden", `Only the owner adds or removes a pack. The owner types in a terminal: agentnet team ${command}`) : null);
  const wrong = (c: Context, field: string) => problem(c, 422, "Can't do that", `${field} is missing or wrong.`, { field });

  api.get(P, (c) => c.json({ packs: installedPacks().map(view) }));
  api.post(`${P}/check`, async (c) => {
    const { source } = await body(c); if (typeof source !== "string") return wrong(c, "source");
    try {
      return c.json(await withPack(source, (x) => { const { dir: _, ...pack } = x.pack; return { pack: { ...pack, brings: shown(pack.brings) }, missing: missingNeeds(x.pack), installed: installedPack(pack.name)?.record.version ?? null, commit: x.commit, refused: refusal(x) }; }));
    } catch (e) { return refused(c, e); }
  });
  api.post(P, async (c) => {
    const b = await body(c), plain = typeof b.source === "string" && /^[\w.~/:@%+-]+$/.test(b.source); // the owner copies this line into a shell
    const no = agentAsks(c, `add ${plain ? b.source : "<git url | folder>"}`); if (no) return no;
    const bad = ["source", "digest"].find((f) => typeof b[f] !== "string") ?? (typeof b.hooks !== "boolean" ? "hooks" : undefined); if (bad) return wrong(c, bad);
    try { const p = await installPack(b as Parameters<typeof installPack>[0]); did(c, "add", p.name, { source: p.record.source, digest: p.record.digest, hooks: p.record.hooks_ok }); return c.json({ pack: view(p) }, 201); } catch (e) { return refused(c, e); }
  });
  api.delete(`${P}/:name{[a-z0-9][a-z0-9-]{0,39}}`, (c) => {
    const name = c.req.param("name"), no = agentAsks(c, `remove ${name}`); if (no) return no;
    try { removePack(name); did(c, "remove", name); return c.json({ removed: name }); } catch (e) { return refused(c, e); }
  });
}
