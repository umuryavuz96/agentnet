// A small PNG codec for work pictures: decode (8-bit, not interlaced), encode, crop, resize, gray. Built on node:zlib so Sidekick
// adds no image dependency. Other picture types (JPEG, WebP, GIF) are kept as they came; they have no crop or thumbnail here.
import { deflateSync, inflateSync } from "node:zlib";

/** RGBA, 4 bytes a pixel, row by row. */
export interface Raster { w: number; h: number; data: Uint8Array }
export interface Rect { x: number; y: number; w: number; h: number }

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_PIXELS = 40_000_000;

const crcTable = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc = (b: Uint8Array) => { let c = -1; for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ -1) >>> 0; };

/** The picture a PNG holds, or null for anything else (other bit depth, interlaced, bad bytes, over 40 million pixels). */
export function decodePng(bytes: Uint8Array): Raster | null {
  if (bytes.length < 33 || !SIG.every((v, i) => bytes[i] === v)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let w = 0, h = 0, depth = 0, type = 0, interlace = 0, off = 8;
  const idat: Uint8Array[] = [];
  let palette: Uint8Array | null = null, alpha: Uint8Array | null = null;
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off), name = String.fromCharCode(...bytes.subarray(off + 4, off + 8)), body = bytes.subarray(off + 8, off + 8 + len);
    if (body.length < len) return null;
    if (name === "IHDR") { w = dv.getUint32(off + 8); h = dv.getUint32(off + 12); depth = body[8]!; type = body[9]!; interlace = body[12]!; }
    else if (name === "PLTE") palette = body;
    else if (name === "tRNS") alpha = body;
    else if (name === "IDAT") idat.push(body);
    else if (name === "IEND") break;
    off += 12 + len;
  }
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!w || !h || w * h > MAX_PIXELS || depth !== 8 || interlace !== 0 || !channels || !idat.length || (type === 3 && !palette)) return null;
  let raw: Uint8Array;
  try { raw = inflateSync(Buffer.concat(idat)); } catch { return null; }
  const stride = w * channels;
  if (raw.length < (stride + 1) * h) return null;
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!, src = y * (stride + 1) + 1, dst = y * stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? px[dst + i - channels]! : 0, b = y ? px[dst - stride + i]! : 0, c = y && i >= channels ? px[dst - stride + i - channels]! : 0, v = raw[src + i]!;
      let o: number;
      if (f === 0) o = v; else if (f === 1) o = v + a; else if (f === 2) o = v + b; else if (f === 3) o = v + ((a + b) >> 1);
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); o = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c); }
      else return null;
      px[dst + i] = o & 0xff;
    }
  }
  const data = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const o = p * 4;
    if (type === 6) data.set(px.subarray(p * 4, p * 4 + 4), o);
    else if (type === 2) data.set([px[p * 3]!, px[p * 3 + 1]!, px[p * 3 + 2]!, 255], o);
    else if (type === 0) data.set([px[p]!, px[p]!, px[p]!, 255], o);
    else if (type === 4) data.set([px[p * 2]!, px[p * 2]!, px[p * 2]!, px[p * 2 + 1]!], o);
    else { const i = px[p]!; data.set([palette![i * 3] ?? 0, palette![i * 3 + 1] ?? 0, palette![i * 3 + 2] ?? 0, alpha?.[i] ?? 255], o); }
  }
  return { w, h, data };
}

/** An RGBA PNG. */
export function encodePng(r: Raster): Uint8Array {
  const raw = new Uint8Array((r.w * 4 + 1) * r.h);
  for (let y = 0; y < r.h; y++) raw.set(r.data.subarray(y * r.w * 4, (y + 1) * r.w * 4), y * (r.w * 4 + 1) + 1);
  const chunk = (name: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length), dv = new DataView(out.buffer);
    dv.setUint32(0, body.length); out.set(new TextEncoder().encode(name), 4); out.set(body, 8);
    dv.setUint32(8 + body.length, crc(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, r.w); dv.setUint32(4, r.h); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Uint8Array.from(SIG), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}

/** The rectangle cut out, clamped to the picture; null when nothing of it is inside. */
export function cropPng(r: Raster, rect: Rect): Raster | null {
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(r.w, Math.ceil(rect.x + rect.w)), y1 = Math.min(r.h, Math.ceil(rect.y + rect.h));
  if (x1 <= x0 || y1 <= y0) return null;
  const w = x1 - x0, h = y1 - y0, data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) data.set(r.data.subarray(((y0 + y) * r.w + x0) * 4, ((y0 + y) * r.w + x1) * 4), y * w * 4);
  return { w, h, data };
}

/** Scaled to the width by averaging the source pixels of each target pixel (a box filter). Never enlarges. */
export function resizePng(r: Raster, width: number): Raster {
  if (width >= r.w) return r;
  const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round((r.h * w) / r.w)), data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const sx0 = Math.floor((x * r.w) / w), sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * r.w) / w));
    const sy0 = Math.floor((y * r.h) / h), sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * r.h) / h));
    const sum = [0, 0, 0, 0]; let n = 0;
    for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) { const i = (sy * r.w + sx) * 4; for (let c = 0; c < 4; c++) sum[c]! += r.data[i + c]!; n++; }
    for (let c = 0; c < 4; c++) data[(y * w + x) * 4 + c] = Math.round(sum[c]! / n);
  }
  return { w, h, data };
}

/** One luma byte per pixel. */
export function grayOf(r: Raster): Uint8Array {
  const g = new Uint8Array(r.w * r.h);
  for (let p = 0; p < g.length; p++) g[p] = Math.round(0.299 * r.data[p * 4]! + 0.587 * r.data[p * 4 + 1]! + 0.114 * r.data[p * 4 + 2]!);
  return g;
}
