import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TEXT_MAX, parseRange, readChatFile } from "./chatFiles";
import { redactText } from "./feed";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
function fixture() {
  const out = mkdtempSync(join(tmpdir(), "chat-file-")), base = join(out, "proj"), other = join(out, "other");
  mkdirSync(join(base, "src"), { recursive: true }); mkdirSync(other);
  writeFileSync(join(base, "src", "a.ts"), "one\ntwo\nthree\nfour\n");
  writeFileSync(join(base, "shot.png"), PNG);
  writeFileSync(join(base, ".env"), "TOKEN=abc\n");
  writeFileSync(join(base, "notes.pem"), "x");
  writeFileSync(join(base, "app.sqlite"), "x");
  mkdirSync(join(base, "Library")); writeFileSync(join(base, "Library", "p.json"), "{}");
  mkdirSync(join(base, ".claude")); writeFileSync(join(base, ".claude", "s.json"), "{}");
  writeFileSync(join(base, "bin.json"), new Uint8Array([123, 0, 125]));
  writeFileSync(join(base, "fake.png"), "not a picture");
  writeFileSync(join(other, "secret.ts"), "leak\n");
  symlinkSync(join(other, "secret.ts"), join(base, "link.ts"));
  symlinkSync(other, join(base, "dir"));
  return { base, other };
}

describe("reading a file for the chat", () => {
  const { base, other } = fixture();
  test("a relative and an absolute path inside the project read; lines cut a range", () => {
    expect(readChatFile(base, "src/a.ts")).toMatchObject({ kind: "text", total: 4, from: 1, to: 4, text: "one\ntwo\nthree\nfour" });
    expect(readChatFile(base, join(base, "src/a.ts"), "2-3")).toMatchObject({ from: 2, to: 3, text: "two\nthree", total: 4 });
    expect(readChatFile(base, "src/a.ts", "9-12")).toMatchObject({ from: 4, to: 4 });
  });
  test("a picture streams with the type its bytes say; a fake one is refused", () => {
    expect(readChatFile(base, "shot.png")).toMatchObject({ kind: "image", type: "image/png" });
    expect(readChatFile(base, "fake.png")).toBeNull();
  });
  test("outside the folder is refused: dotdot, absolute, symlinked file and symlinked folder", () => {
    expect(readChatFile(base, "../other/secret.ts")).toBeNull();
    expect(readChatFile(base, join(other, "secret.ts"))).toBeNull();
    expect(readChatFile(base, "link.ts")).toBeNull();
    expect(readChatFile(base, "dir/secret.ts")).toBeNull();
  });
  test("secrets, binary, unknown types, missing files and no project are refused", () => {
    expect(readChatFile(base, ".env")).toBeNull();
    expect(readChatFile(base, "notes.pem")).toBeNull();
    expect(readChatFile(base, "app.sqlite")).toBeNull();
    expect(readChatFile(base, "Library/p.json")).toBeNull();
    expect(readChatFile(base, ".claude/s.json")).toBeNull();
    expect(readChatFile(base, "bin.json")).toBeNull();
    expect(readChatFile(base, "src/none.ts")).toBeNull();
    expect(readChatFile(base, "a.exe")).toBeNull();
    expect(readChatFile(null, "src/a.ts")).toBeNull();
  });
  test("a big text file is cut at the limit and says so", () => {
    writeFileSync(join(base, "big.log"), ("x".repeat(99) + "\n").repeat(3000));
    const r = readChatFile(base, "big.log");
    expect(r).toMatchObject({ kind: "text", truncated: true });
    if (r?.kind === "text") expect(r.text.length).toBeLessThanOrEqual(TEXT_MAX);
  });
});

describe("reading a folder for the chat", () => {
  const { base } = fixture();
  test("a folder lists its content: folders first, secrets hidden, an unreadable type marked", () => {
    writeFileSync(join(base, "a.bin"), "x");
    const r = readChatFile(base, "./");
    if (r?.kind !== "dir") throw new Error("not a folder");
    const names = r.entries.map((e) => e.name);
    expect(names.slice(0, 1)).toEqual(["src"]);
    for (const s of [".env", "notes.pem", "app.sqlite", "Library", ".claude"]) expect(names).not.toContain(s);
    expect(r.entries.find((e) => e.name === "shot.png")).toEqual({ name: "shot.png", dir: false, open: true });
    expect(r.entries.find((e) => e.name === "a.bin")?.open).toBe(false);
    expect(readChatFile(base, "src/")).toMatchObject({ kind: "dir", path: join(base, "src"), entries: [{ name: "a.ts" }] });
  });
  test("a folder outside, a linked folder and a secret folder are refused", () => {
    for (const p of ["..", "dir", ".claude", "Library", "/"]) expect(readChatFile(base, p)).toBeNull();
  });
});

describe("a video for the chat", () => {
  const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4]);
  const MOV = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 1, 2, 3, 4]);
  const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3, 4]);
  const out = mkdtempSync(join(tmpdir(), "chat-video-")), base = join(out, "proj"), other = join(out, "other");
  mkdirSync(base); mkdirSync(other);
  writeFileSync(join(base, "a.mp4"), MP4); writeFileSync(join(base, "b.mov"), MOV); writeFileSync(join(base, "c.webm"), WEBM);
  writeFileSync(join(base, "fake.mp4"), "this is only text, not a video at all");
  writeFileSync(join(base, "tiny.mp4"), new Uint8Array([1, 2]));
  writeFileSync(join(other, "out.mp4"), MP4); symlinkSync(join(other, "out.mp4"), join(base, "link.mp4"));
  mkdirSync(join(base, ".git")); writeFileSync(join(base, ".git", "x.mp4"), MP4);
  test("mp4, mov and webm are served by the type their bytes say, with the size and no bytes read", () => {
    expect(readChatFile(base, "a.mp4")).toMatchObject({ kind: "video", type: "video/mp4", size: MP4.length });
    expect(readChatFile(base, join(base, "b.mov"))).toMatchObject({ kind: "video", type: "video/quicktime" });
    expect(readChatFile(base, "c.webm")).toMatchObject({ kind: "video", type: "video/webm" });
  });
  test("a text file renamed .mp4, a stub, a symlink out, a secret folder and an outside path are refused", () => {
    for (const p of ["fake.mp4", "tiny.mp4", "link.mp4", ".git/x.mp4", join(other, "out.mp4"), "../other/out.mp4", "none.mp4"]) expect(readChatFile(base, p)).toBeNull();
  });
  test("Range: first bytes, open end, the tail, and what cannot be met", () => {
    expect(parseRange(null, 100)).toBe("all");
    expect(parseRange("bytes=0-", 100)).toEqual([0, 99]);
    expect(parseRange("bytes=10-19", 100)).toEqual([10, 19]);
    expect(parseRange("bytes=90-500", 100)).toEqual([90, 99]);
    expect(parseRange("bytes=-10", 100)).toEqual([90, 99]);
    expect(parseRange("bytes=100-", 100)).toBeNull();
    expect(parseRange("bytes=50-10", 100)).toBeNull();
    expect(parseRange("bytes=-0", 100)).toBeNull();
    expect(parseRange("items=1-2", 100)).toBe("all");
  });
  test("the secret filter keeps a video path whole, as it keeps a picture path", () => {
    const p = "/Users/someone/projects/agentnet-video-2026-12/remotion/promo/out/v3/draft5.mp4";
    expect(redactText(p)).toBe(p);
    expect(redactText(`see ${p}\nnext`)).toBe(`see ${p}\nnext`);
    expect(redactText("/Users/me/out/report-2026.pdf")).toBe("/Users/me/out/report-2026.pdf");
    expect(redactText("/tmp/sk-abcdefghijklmnopqrstuvwxyz0123456789ABCD/x.log")).toBe("/tmp/•••/x.log"); // a token that is a whole segment is still hidden
  });
});
