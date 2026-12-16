// The source registry. One entry per source file; adding a source is one file plus one line here. Core logic never reads a source's id.
import { PROVIDERS } from "../../../plugin/shared/providers";
import { db } from "../../core/db";
import { ensureWorksSchema } from "../works/schema";
import { chatSource } from "./chat";
import { codeSource } from "./code";
import { copySource } from "./copy";
import { designSource } from "./design";
import { planeSource } from "./plane";
import { ticketsSource } from "./tickets";
import type { Bytes, RunResult, Source, SourceIO } from "./types";

export const SOURCES: Source[] = [chatSource, ticketsSource, copySource, designSource, codeSource, planeSource];

/** The sources on for a project: its `project_sources` row when there is one, else the source's `detect()`, else on. */
export function sourcesFor(project: string | null, all: Source[] = SOURCES): Source[] {
  ensureWorksSchema();
  const rows = new Map((db().query("SELECT source, enabled FROM project_sources WHERE project = ?").all(project ?? "") as { source: string; enabled: number }[]).map((r) => [r.source, !!r.enabled]));
  return all.filter((s) => rows.get(s.id) ?? (s.detect ? s.detect(project, process.env) : true));
}

/** How a read-only MCP tool reaches a live session (the plugin's source read, job 3). Until a door is set, every read is refused. */
export type ReadDoor = (provider: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;
let readDoor: ReadDoor = async () => { throw new Error("source not reachable: no running agent has the connector"); };
export const setReadDoor = (f: ReadDoor | null) => { readDoor = f ?? (async () => { throw new Error("source not reachable: no running agent has the connector"); }); };

const MAX_BYTES = 15 * 1024 * 1024;
const hostIn = (host: string, list: string[]) => list.some((h) => host === h || host.endsWith("." + h));

/** The only doors a source gets: reads limited to its provider's listed tools, fetches limited to its asset hosts, runs with fixed argv. */
export function sourceIO(source: Source): SourceIO {
  const p = source.provider ? PROVIDERS.find((x) => x.id === source.provider) : undefined;
  const reads = new Set([...(p?.tools ?? []).map((t) => t.name), ...(p?.reads ?? [])]);
  return {
    async read(tool, args) {
      if (!p || !reads.has(tool)) throw new Error(`tool not allowed for this source: ${tool}`);
      return readDoor(p.id, tool, args);
    },
    async fetch(url): Promise<Bytes> {
      const u = new URL(url);
      if (u.protocol !== "https:" || !hostIn(u.hostname, p?.assetHosts ?? [])) throw new Error(`host not allowed for this source: ${u.hostname}`);
      const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`fetch failed: ${r.status}`);
      const b = new Uint8Array(await r.arrayBuffer());
      if (b.length > MAX_BYTES) throw new Error("answer too large");
      return b;
    },
    async run(argv, cwd): Promise<RunResult> {
      const pr = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
      const t = setTimeout(() => pr.kill(), 60_000);
      const [out, err] = await Promise.all([new Response(pr.stdout).text(), new Response(pr.stderr).text()]);
      await pr.exited; clearTimeout(t);
      return { status: pr.exitCode ?? -1, out, err };
    },
  };
}
