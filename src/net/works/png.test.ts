import { describe, expect, test } from "bun:test";
import { cropPng, decodePng, encodePng, grayOf, resizePng, type Raster } from "./png";

/** A w*h picture: left half white, right half red, with a 1px black frame. */
function sample(w: number, h: number): Raster {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, edge = x === 0 || y === 0 || x === w - 1 || y === h - 1, right = x >= w / 2;
    data.set(edge ? [0, 0, 0, 255] : right ? [255, 0, 0, 255] : [255, 255, 255, 255], i);
  }
  return { w, h, data };
}

describe("png codec", () => {
  test("encode then decode returns the same pixels", () => {
    const a = sample(20, 10), b = decodePng(encodePng(a))!;
    expect(b.w).toBe(20); expect(b.h).toBe(10);
    expect(Buffer.from(b.data).equals(Buffer.from(a.data))).toBe(true);
  });
  test("decode refuses what is not a PNG", () => {
    expect(decodePng(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(decodePng(new TextEncoder().encode("<svg/>"))).toBeNull();
  });
  test("crop cuts the named rectangle and clamps to the picture", () => {
    const c = cropPng(sample(20, 10), { x: 10, y: 1, w: 5, h: 3 })!;
    expect([c.w, c.h]).toEqual([5, 3]);
    expect([...c.data.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    const edge = cropPng(sample(20, 10), { x: 18, y: 8, w: 50, h: 50 })!;
    expect([edge.w, edge.h]).toEqual([2, 2]);
    expect(cropPng(sample(20, 10), { x: 40, y: 0, w: 5, h: 5 })).toBeNull();
  });
  test("resize keeps the aspect and averages", () => {
    const r = resizePng(sample(40, 20), 20);
    expect([r.w, r.h]).toEqual([20, 10]);
    expect(resizePng(sample(10, 10), 168)).toMatchObject({ w: 10, h: 10 }); // never enlarges
  });
  test("grayOf gives one luma byte per pixel", () => {
    const g = grayOf(sample(4, 4));
    expect(g.length).toBe(16);
    expect(g[5]).toBe(255); // inside, white
    expect(g[0]).toBe(0);   // frame, black
  });
});
