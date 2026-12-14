// The owner's side of the public catalog, /v1/panel/catalog (docs/api.md "Public catalog"). Owner only, the reads too.
import { existsSync, readFileSync } from "node:fs";
import type { Context, Hono } from "hono";
import { rootOnly } from "../../core/access";
import { problem, type Env } from "../../core/http";
import { audit, logEvent } from "../../core/logger";
import { writeBrain } from "../brainsPanel";
import { siteIcon } from "../siteIcon";
import { CatalogError, iconFile, identityText, isKind, logoFile, readCatalog } from "./catalog";

const TITLE = { 400: "Bad Request", 404: "Not Found", 409: "Conflict", 422: "Can't do that", 502: "Bad Gateway" } as const;
const LOGO = /^([a-z0-9][a-z0-9-]{0,27})\.svg$/;
/** A logo is a picture that runs nothing, also when it is opened by itself. */
const LOGO_HEADERS = { "Content-Type": "image/svg+xml", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600" };
/** An icon has the headers of a logo, with its own type. */
const ICON = /^[a-z0-9][a-z0-9-]{0,27}\.(svg|png)$/, ICON_TYPE = { svg: "image/svg+xml", png: "image/png" } as const;

export function catalogRoutes(api: Hono<Env>) {
  const guarded = (run: (c: Context<Env>) => Promise<Response>) => async (c: Context<Env>) => {
    try { return await run(c); } catch (e) {
      if (e instanceof CatalogError) return problem(c, e.status, TITLE[e.status], e.message);
      logEvent("warn", "catalog request failed", { error: (e as Error).name });
      return problem(c, 500, "Internal Server Error", "the catalog request failed");
    }
  };
  const kindOf = (c: Context<Env>) => { const k = c.req.param("kind") ?? ""; if (!isKind(k)) throw new CatalogError(`there is no list of ${k.slice(0, 40)}`, 404); return k; };

  api.get("/catalog/services/logos/:file", rootOnly, (c) => {
    const m = LOGO.exec(c.req.param("file") ?? ""), f = m && logoFile(m[1]!);
    if (!f || !existsSync(f)) return problem(c, 404, "Not Found", "no logo");
    return c.body(readFileSync(f), 200, LOGO_HEADERS);
  });
  api.get("/catalog/services/icons/:file", rootOnly, (c) => {
    const file = c.req.param("file") ?? "", m = ICON.exec(file), f = m && iconFile(file);
    if (!f || !existsSync(f)) return problem(c, 404, "Not Found", "no icon");
    return c.body(readFileSync(f), 200, { ...LOGO_HEADERS, "Content-Type": ICON_TYPE[m[1] as "svg" | "png"] });
  });
  // a site's own icon, found on its home page (siteIcon.ts); the page asks only for the hosts of the owner's own rows
  api.get("/catalog/site-icons/:host", rootOnly, async (c) => {
    const r = await siteIcon((c.req.param("host") ?? "").toLowerCase());
    return r ? c.body(new Uint8Array(r.body), 200, { ...LOGO_HEADERS, "Content-Type": ICON_TYPE[r.type] }) : problem(c, 404, "Not Found", "no icon");
  });
  api.get("/catalog/:kind", rootOnly, guarded(async (c) => c.json(await readCatalog(kindOf(c)))));
  api.post("/catalog/:kind/refresh", rootOnly, guarded(async (c) => c.json(await readCatalog(kindOf(c), true))));
  api.get("/catalog/identities/:id/text", rootOnly, guarded(async (c) => c.json(await identityText(c.req.param("id") ?? ""))));
  api.post("/catalog/identities/:id/add", rootOnly, guarded(async (c) => {
    const b = await c.req.json().catch(() => null) as { name?: unknown } | null, name = typeof b?.name === "string" ? b.name.trim() : "";
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new CatalogError("the name must be 1-40 lowercase letters, digits or dashes, and start with a letter or digit", 422);
    const { identity, text } = await identityText(c.req.param("id") ?? ""); // checked against its sha256 again now
    const r = writeBrain(name, identity.about, text, `the catalog identity ${identity.id}`);
    if ("error" in r) throw new CatalogError(r.error, r.status === 400 ? 422 : r.status);
    audit("panel", "agentnet.catalog.identity.add", `${identity.id} ${name}`, "ok");
    return c.json(r, 201);
  }));
}
