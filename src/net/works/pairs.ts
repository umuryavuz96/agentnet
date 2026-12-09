// Before/after pictures on a design frame (G871): a step's `shot:` proof is the "after" of the frame it names, on every tracked
// work of the job. The frame is named by the shot's page id, else by its file name; a "-before" shot of the same step is the "before".
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, isAbsolute } from "node:path";
import { pageOfFile, realPath } from "../artifacts/kinds";
import { IMAGE_MAX } from "../chatImages";
import { sniff } from "../imageType";
import type { Evidence } from "../jobs";
import { sourcesFor } from "../sources/index";
import { overview, savePair, summarizePairs } from "./pictures";
import { emitWork } from "./status";
import { workById } from "./store";
import { worksOfJob } from "./workJobs";

const SUMMARY_MAX = 160;
/** One plain line: the first sentence of the first line. */
export function oneLine(s: unknown): string {
  const line = typeof s === "string" ? s.trim().split("\n")[0]!.replace(/\s+/g, " ") : "";
  const first = /^.*?[.!?](?= |$)/.exec(line)?.[0] ?? line;
  return first.length > SUMMARY_MAX ? `${first.slice(0, SUMMARY_MAX - 1)}…` : first;
}
/** The bytes of a picture file, or why it is none. */
export function readImage(path: string): Uint8Array | string {
  if (!isAbsolute(path)) return "an image path is absolute";
  if (!existsSync(path) || !statSync(path).isFile()) return "no such file";
  if (statSync(path).size > IMAGE_MAX) return "picture over 10 MB";
  const b = new Uint8Array(readFileSync(path));
  return sniff(b) ? b : "not a PNG, JPEG, GIF or WebP picture";
}
const changed = (workId: number) => { const w = workById(workId); if (w) emitWork(workId, ["pictures"], sourcesFor(w.project)); };
/** A name without its version, size and theme tokens: "home-1920-dark" and "home" are one screen. */
const screen = (s: string) => (pageOfFile(s) ?? s).toLowerCase();

/** The frames that got a pair from this step's proof. */
export function attachShots(agentId: string, jobId: number, project: string | null, evidence: Evidence[], summary: unknown, by: string): { work: number; frame: number }[] {
  const shots = evidence.filter((e) => e.kind === "shot" && e.ok !== false).flatMap((e) => {
    const m = /^(\S+)(?:.*?\bpage:\s*(.+?))?\s*$/.exec(e.value.trim()), path = m ? realPath(m[1]!, project) : null;
    if (!path) return [];
    const stem = basename(path, extname(path));
    return [{ path, names: [m![2], stem].filter((x): x is string => !!x), before: /(^|[-_.])before([-_.]|$)/i.test(stem) }];
  });
  if (!shots.length) return [];
  const out: { work: number; frame: number }[] = [];
  for (const work of worksOfJob(agentId, jobId)) {
    const frames = overview(work).frames.filter((f) => f.membership.state === "tracked");
    const found = new Map<number, { before?: string; after?: string }>();
    for (const s of shots) {
      // the page id decides first; a name that fits two frames fits none
      const hit = s.names.map((n) => frames.filter((f) => screen(f.name) === screen(n))).find((l) => l.length);
      if (hit?.length === 1) found.set(hit[0]!.id, { ...found.get(hit[0]!.id), [s.before ? "before" : "after"]: s.path });
    }
    for (const [frame, pair] of found) {
      const after = pair.after ? readImage(pair.after) : null, before = pair.before ? readImage(pair.before) : null;
      if (!after || typeof after === "string") continue;
      if (savePair(frame, { before: typeof before === "string" ? null : before, after, summary: oneLine(summary), by, agentId, jobId }) === null) out.push({ work, frame });
    }
    if (out.some((x) => x.work === work)) changed(work);
  }
  return out;
}
/** The done report: a pair whose step said nothing takes the report's first sentence. */
export function fillPairs(agentId: string, jobId: number, summary: unknown): void {
  const line = oneLine(summary);
  if (line) for (const work of summarizePairs(agentId, jobId, line)) changed(work);
}
