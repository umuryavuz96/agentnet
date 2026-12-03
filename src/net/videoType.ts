// What kind of video some bytes are, by their first bytes. A leaf module, like imageType.ts: the file service (chatFiles.ts) and the
// secret filter (feed.ts) both read the one list of video endings from here.
export const VIDEO_TYPES: Record<string, string> = { mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
/** A video ending as a regex part, `mp4|webm|mov`. */
export const VIDEO_EXT_RE = Object.keys(VIDEO_TYPES).join("|");
/** Bigger videos are not served. */
export const VIDEO_MAX = 2 * 1024 * 1024 * 1024;

/** The type the first bytes say: an MP4 or MOV box file ("ftyp" at byte 4; brand "qt  " is QuickTime), a WebM/Matroska file (EBML mark), else null. */
export function sniffVideo(b: Uint8Array): string | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return at(8, 0x71, 0x74, 0x20, 0x20) ? VIDEO_TYPES.mov! : VIDEO_TYPES.mp4!;
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return VIDEO_TYPES.webm!;
  return null;
}
