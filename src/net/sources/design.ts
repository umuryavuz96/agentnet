// The design source (job 3): frames of a design file, read through the design connector of a live session (no token: only what a
// connector can reach). A link to one frame tracks that frame; a link to a page with several frames suggests them ("n frames on
// this page"). Boxes come from the node tree, exactly. This is the only file that knows the connector's tool names and answers.
import { readFileSync } from "node:fs";
import { itemOf, linksIn } from "../../../plugin/shared/links";
import { pictureLink } from "../../../plugin/shared/pictures";
import { parseMetadata, treeToBoxes, type DesignNode } from "../works/boxes";
import type { PictureInfo, Ref } from "../works/model";
import { FRAME_KIND, noteRead, pictureNote, PICTURE_REF_KINDS, putVersion, setMembership } from "../works/pictures";
import type { Bytes, Source, SourceIO } from "./types";

const PROVIDER = "figma";
/** A node that holds frames rather than being one. */
const HOLDS_FRAMES = new Set(["canvas", "page", "section", "document"]);
/** "<file key>/<node id>", the node id with ":" or "-". */
const KEY = /^([A-Za-z0-9]{6,64})\/(\d+[:-]\d+)$/;

const b64 = (s: string): Bytes => Uint8Array.from(Buffer.from(s, "base64"));
/** The text of a tool answer: a string, content blocks, or {content}. */
function textOf(r: unknown): string {
  if (typeof r === "string") return r;
  const blocks = Array.isArray(r) ? r : Array.isArray((r as { content?: unknown })?.content) ? (r as { content: unknown[] }).content : [];
  return blocks.map((b) => (b && typeof b === "object" && (b as { type?: string }).type === "text" ? String((b as { text?: unknown }).text ?? "") : "")).join("\n");
}
/** The picture of a screenshot answer: an image block's bytes, or a short-lived picture link fetched through the fenced door. */
async function imageOf(r: unknown, io: SourceIO): Promise<Bytes | null> {
  const blocks = Array.isArray(r) ? r : Array.isArray((r as { content?: unknown })?.content) ? (r as { content: unknown[] }).content : [];
  for (const b of blocks as { type?: string; data?: unknown }[]) if (b?.type === "image" && typeof b.data === "string") return b64(b.data);
  const url = pictureLink(r);
  return url ? io.fetch(url) : null;
}
const metadata = async (io: SourceIO, file: string, node: string): Promise<DesignNode | null> => parseMetadata(textOf(await io.read("get_metadata", { fileKey: file, nodeId: node })));
const split = (sourceId: string) => { const i = sourceId.indexOf("/"); return { file: sourceId.slice(0, i), node: sourceId.slice(i + 1) }; };

export const designSource: Source = {
  id: "design",
  provider: PROVIDER,
  anchors: [{
    kind: FRAME_KIND,
    find: (item) => {
      // a line that is only "<file key>/<node id>" (what an agent names in work_draft link) is a frame too
      const bare = KEY.exec(item.text.trim());
      if (bare) { const node = bare[2]!.replace("-", ":"); return [{ key: `${bare[1]}/${node}`, label: "Design frame", target: { file: bare[1]!, node } }]; }
      return linksIn(item.text).flatMap((url) => {
        const r = itemOf(url);
        if (r?.provider !== PROVIDER || !r.id.file || !r.id.node) return [];
        return [{ key: `${r.id.file}/${r.id.node}`, label: "Design frame", target: { file: r.id.file, node: r.id.node, url } }];
      });
    },
  }],
  kinds: [{ id: FRAME_KIND, label: "Design frames", meaning: "a frame of a design file that belongs to this work", schema: { type: "object" }, states: ["tracked", "suggested", "removed"], extract: false, order: 50, section: false }],
  detect: () => true,
  refKinds: PICTURE_REF_KINDS,
  note: pictureNote,

  /** The frames under a link: the node itself when it is a frame, else its frame children in order. */
  async pictures(scope: Ref, io: SourceIO): Promise<PictureInfo[]> {
    // a suggestion's Yes carries only the anchor key ("<file>/<node>"), a chat link the file and node
    const { file, node } = scope.target.file ? scope.target : split(scope.target.key ?? "");
    if (!file || !node) return [];
    const tree = await metadata(io, file, node);
    if (!tree) return [];
    const frames = HOLDS_FRAMES.has(tree.type) ? tree.children.filter((c) => c.w > 0 && c.h > 0 && !HOLDS_FRAMES.has(c.type)) : [tree];
    const page = HOLDS_FRAMES.has(tree.type) ? { id: tree.id, name: tree.name || "Page", order: 0 } : undefined;
    return frames.map((f, i) => ({ sourceId: `${file}/${f.id}`, name: f.name || `Frame ${i + 1}`, ...(page ? { page } : {}), order: i, w: f.w, h: f.h }));
  },

  async frame(frame: PictureInfo, io: SourceIO) {
    const { file, node } = split(frame.sourceId);
    const tree = await metadata(io, file, node);
    const image = await imageOf(await io.read("get_screenshot", { fileKey: file, nodeId: node }), io);
    return { tree, image };
  },

  async boxes(picture, _io) {
    if (!picture.treeFile) return [];
    const tree = JSON.parse(readFileSync(picture.treeFile, "utf8")) as DesignNode;
    return treeToBoxes(tree, { w: picture.w, h: picture.h }, String(picture.pictureId));
  },

  /** A link joined a work: one frame is tracked; a page's frames are suggested, nothing tracked before the owner answers.
   *  An agent's link (`track`) tracks every frame under it. */
  async attached(workId: number, ref: Ref, io: SourceIO, opts: { track?: boolean } = {}) {
    const pictures: number[] = [];
    try {
      const frames = await this.pictures!(ref, io);
      if (!frames.length && opts.track) throw new Error("source not reachable: no frame at this link");
      for (const f of frames) {
        const c = await this.frame!(f, io);
        const { picture } = putVersion({ workId, source: this.id, sourceId: f.sourceId, name: f.name, ...(f.page ? { page: f.page } : {}), order: f.order }, { tree: c.tree as DesignNode | null, image: c.image });
        pictures.push(picture.id);
        if (frames.length === 1 || opts.track) setMembership(workId, picture.id, "tracked", opts.track ? "agent" : "source", ref);
        else setMembership(workId, picture.id, "suggested", "source", ref, `${frames.length} frames on this page`);
      }
      noteRead(workId, null);
      return { pictures, error: null };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      // an agent's link (track) gets the failure in its answer; the Design tab keeps no line about a frame it never had
      if (!opts.track) noteRead(workId, m);
      return { pictures, error: m };
    }
  },
};
