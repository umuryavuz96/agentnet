// The picture a tool result points at: a JSON answer (or text answer) whose own `image_url` or `url` is an https picture.
// Shared by the plugin, which hands the link to the service as the result arrives (such links are short-lived), and by the
// service's feed, which reads the same result in the transcript. Which hosts may be read is the service's call
// (src/net/toolImages.ts).
type Json = Record<string, unknown>;
const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;

/** `url` must name a picture; `image_url` may also have no ending at all (the content type decides when it is read). */
function ofObject(v: unknown): string | null {
  if (!v || typeof v !== "object") return null;
  for (const key of ["image_url", "url"] as const) {
    const raw = (v as Json)[key];
    if (typeof raw !== "string") continue;
    let u: URL;
    try { u = new URL(raw); } catch { continue; }
    if (u.protocol !== "https:") continue;
    const last = u.pathname.split("/").pop() ?? "";
    if (PICTURE.test(last) || (key === "image_url" && !last.includes("."))) return raw;
  }
  return null;
}
function ofText(text: string): string | null {
  // the JSON may be followed by a note in the same text
  const json = /^\s*\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) return null;
  try { return ofObject(JSON.parse(json)); } catch { return null; }
}
/** The first picture link of a result: a string, a list of content blocks, or an object that holds either; null without one. */
export function pictureLink(result: unknown): string | null {
  if (typeof result === "string") return ofText(result);
  if (Array.isArray(result)) {
    for (const b of result as Json[]) {
      const found = b?.type === "text" && typeof b.text === "string" ? ofText(b.text) : null;
      if (found) return found;
    }
    return null;
  }
  if (!result || typeof result !== "object") return null;
  const r = result as Json;
  return ofObject(r.structuredContent) ?? (Array.isArray(r.content) ? pictureLink(r.content) : ofObject(r));
}
