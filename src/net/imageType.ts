// What kind of picture some bytes are, by their first bytes. A leaf module (no imports), so anything can read it without
// pulling in the server's routes; chatImages re-exports it for its callers.
export const IMAGE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };

/** What the first bytes say the file is: png, jpg, gif, webp, or null for anything else (SVG and HTML are never served). */
export function sniff(b: Uint8Array): keyof typeof IMAGE_TYPES | null {
  const at = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp";
  return null;
}
