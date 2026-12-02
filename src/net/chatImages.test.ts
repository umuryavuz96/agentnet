import { describe, expect, test } from "bun:test";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IMAGE_MAX, agentRead, readableImage, sniff, storeDir, storeImage } from "./chatImages";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const tmp = () => mkdtempSync(join(tmpdir(), "chat-img-"));

describe("what counts as a picture", () => {
  test("the first bytes decide, not the name", () => {
    expect(sniff(PNG)).toBe("png");
    expect(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(sniff(new TextEncoder().encode("GIF89a...."))).toBe("gif");
    expect(sniff(new TextEncoder().encode("RIFF....WEBPVP8 "))).toBe("webp");
    expect(sniff(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeNull();
    expect(sniff(new TextEncoder().encode("<!doctype html>"))).toBeNull();
  });
});

describe("keeping a pasted picture", () => {
  test("it lands under the agent's folder with the type the bytes say", () => {
    const root = tmp(), r = storeImage("builder-1", PNG, root);
    if ("error" in r) throw new Error(r.error);
    expect(r.path.startsWith(storeDir("builder-1", root) + "/")).toBe(true);
    expect(r.path.endsWith(".png")).toBe(true);
    expect(readableImage("builder-1", r.path, null, root)?.[1]).toBe("image/png");
  });
  test("empty, too large and not-a-picture are refused", () => {
    const root = tmp();
    expect(storeImage("a", new Uint8Array(0), root)).toEqual({ error: "the picture is empty" });
    expect(storeImage("a", new Uint8Array(IMAGE_MAX + 1), root)).toEqual({ error: "picture over 10 MB" });
    expect(storeImage("a", new TextEncoder().encode("<script>alert(1)</script>"), root)).toEqual({ error: "not a PNG, JPEG, GIF or WebP picture" });
  });
});

describe("which files the page may see", () => {
  test("another agent's picture, a path with .., a relative path and a non-image name are refused", () => {
    const root = tmp(), r = storeImage("a", PNG, root) as { path: string };
    expect(readableImage("b", r.path, null, root)).toBeNull();
    expect(readableImage("a", storeDir("a", root) + "/../a/" + r.path.split("/").pop(), null, root)).toBeNull();
    expect(readableImage("a", "x.png", null, root)).toBeNull();
    const secret = join(root, "secret.txt"); writeFileSync(secret, "token");
    expect(readableImage("a", secret, null, root)).toBeNull();
  });
  test("a file named .png that is not a picture never comes out, even when the agent read it", () => {
    const root = tmp(), fake = join(root, "notes.png"), log = join(root, "t.jsonl");
    writeFileSync(fake, "secret text");
    writeFileSync(log, `{"message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":${JSON.stringify(fake)}}}]}}\n`);
    expect(agentRead(log, fake)).toBe(true);
    expect(readableImage("a", fake, log, root)).toBeNull();
  });
  test("a picture the agent read is served; one it only heard about is not", () => {
    const root = tmp(), shot = join(root, "shot.png"), other = join(root, "other.png"), log = join(root, "t.jsonl");
    writeFileSync(shot, PNG); writeFileSync(other, PNG);
    // `other` appears only inside a prompt's text, where its quotes are escaped
    writeFileSync(log, `{"message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":${JSON.stringify(shot)}}}]}}\n` + JSON.stringify({ message: { content: `"name":"Read","input":{"file_path":${JSON.stringify(other)}}` } }) + "\n");
    expect(readableImage("a", shot, log, root)?.[1]).toBe("image/png");
    expect(readableImage("a", other, log, root)).toBeNull();
    expect(readableImage("a", shot, null, root)).toBeNull();
  });
  test("a picture the agent names as the src of an image block is served", () => {
    const root = tmp(), shot = join(root, "after.png"), log = join(root, "t.jsonl"); writeFileSync(shot, PNG);
    const reply = "```ui\n" + JSON.stringify({ type: "image", src: shot }, null, 1) + "\n```";
    writeFileSync(log, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: reply }] } }) + "\n");
    expect(readableImage("a", shot, log, root)?.[1]).toBe("image/png");
    const tight = join(root, "t2.jsonl");
    writeFileSync(tight, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "```ui\n" + JSON.stringify({ type: "image", src: shot }) + "\n```" }] } }) + "\n");
    expect(readableImage("a", shot, tight, root)?.[1]).toBe("image/png");
  });
  test("a link out of the agent's folder is not one of its pictures", () => {
    const root = tmp(), outside = join(root, "outside.png"); writeFileSync(outside, PNG);
    storeImage("a", PNG, root);
    const link = join(storeDir("a", root), "link.png"); symlinkSync(outside, link);
    expect(readableImage("a", link, null, root)).toBeNull();
  });
});

describe("a picture the owner sent through a channel (Telegram inbox)", () => {
  const tag = (p: string) => `<channel source="plugin:telegram:telegram" chat_id="1" message_id="2" user="1" ts="2026-12-02T10:00:00.000Z" image_path="${p}">\nwhat is this ?\n</channel>`;
  const userLine = (content: unknown) => JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
  test("the path of a channel message in the agent's transcript is served, string or text-block content", () => {
    const root = tmp(), inbox = join(root, "inbox"), pic = join(inbox, "a.jpg"), pic2 = join(inbox, "b.png"), log = join(root, "t.jsonl");
    require("node:fs").mkdirSync(inbox);
    writeFileSync(pic, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])); writeFileSync(pic2, PNG);
    writeFileSync(log, userLine(tag(pic)) + userLine([{ type: "text", text: tag(pic2) }]));
    expect(readableImage("a", pic, log, root)?.[1]).toBe("image/jpeg");
    expect(readableImage("a", pic2, log, root)?.[1]).toBe("image/png");
    expect(readableImage("a", pic, null, root)).toBeNull();
  });
  test("a channel tag that only appears in an assistant reply or a tool result does not open a file", () => {
    const root = tmp(), pic = join(root, "secret.png"), log = join(root, "t.jsonl");
    writeFileSync(pic, PNG);
    writeFileSync(log,
      JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: tag(pic) }] } }) + "\n" +
      userLine([{ type: "tool_result", tool_use_id: "x", content: tag(pic) }]) +
      userLine("please look at " + tag(pic) + " later"));
    expect(readableImage("a", pic, log, root)).toBeNull();
  });
  test("a non-picture named in a channel tag is still refused", () => {
    const root = tmp(), f = join(root, "notes.jpg"), log = join(root, "t.jsonl");
    writeFileSync(f, "secret text"); writeFileSync(log, userLine(tag(f)));
    expect(readableImage("a", f, log, root)).toBeNull();
  });
});

describe("a channel picture still queued (not yet a user line of the transcript)", () => {
  const tag = (p: string) => `<channel source="plugin:telegram:telegram" chat_id="1" message_id="2" user="1" ts="2026-12-02T10:00:00.000Z" image_path="${p}">\nwhat is this ?\n</channel>`;
  const enqueue = (content: string) => JSON.stringify({ type: "queue-operation", operation: "enqueue", content }) + "\n";
  const queuedAttachment = (prompt: string) => JSON.stringify({ type: "attachment", attachment: { type: "queued_command", prompt } }) + "\n";
  const setup = (log: (pic: string) => string) => {
    const root = tmp(), pic = join(root, "q.jpg"), t = join(root, "t.jsonl");
    writeFileSync(pic, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])); writeFileSync(t, log(pic));
    return { root, pic, t };
  };
  test("an enqueue line of the transcript names the picture: served while the turn has not picked it up", () => {
    const { root, pic, t } = setup((p) => enqueue(tag(p)));
    expect(readableImage("a", pic, t, root)?.[1]).toBe("image/jpeg");
  });
  test("a queued_command attachment names it too", () => {
    const { root, pic, t } = setup((p) => queuedAttachment(tag(p)));
    expect(readableImage("a", pic, t, root)?.[1]).toBe("image/jpeg");
  });
  test("a miss now is not remembered: the same call answers once the line is written", () => {
    const { root, pic, t } = setup(() => "");
    expect(readableImage("a", pic, t, root)).toBeNull();
    writeFileSync(t, enqueue(tag(pic)));
    expect(readableImage("a", pic, t, root)?.[1]).toBe("image/jpeg");
  });
  test("a tag quoted inside another line, an assistant line, or another agent's transcript is refused", () => {
    const { root, pic, t } = setup((p) => enqueue("see " + tag(p) + " ok") + JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: tag(p) }] } }) + "\n");
    expect(readableImage("a", pic, t, root)).toBeNull();
    const other = setup(() => "");
    expect(readableImage("a", pic, other.t, root)).toBeNull();
    expect(readableImage("a", pic, null, root)).toBeNull();
  });
});
