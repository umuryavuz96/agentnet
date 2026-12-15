import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pictureLink } from "../../plugin/shared/pictures";
import { useDatabase } from "../core/db";
import { tracing, type Env } from "../core/http";
import { IMAGE_MAX, readableImage, storeDir } from "./chatImages";
import { FeedParser } from "./feed";
import type { Get, Page } from "./linkMeta";
import * as rt from "./routes";
import * as st from "./store";
import { configuredHosts, toolImagePosted, toolPictures } from "./toolImages";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const LINK = "https://www.figma.com/api/mcp/asset/0000-fixture.png";
const tmp = () => mkdtempSync(join(tmpdir(), "tool-img-"));
const page = (over: Partial<Page> = {}): Page => ({ status: 200, type: "image/png", body: PNG, ...over });
/** A fetch that answers from a list and notes every address it was asked for. */
function fake(answer: (url: URL) => Page | Promise<Page> = () => page()) {
  const asked: string[] = [];
  const get: Get = async (url) => { asked.push(url.href); return answer(url); };
  return { get, asked };
}
const screenshot = (url = LINK) => [{ type: "text", text: JSON.stringify({ image_url: url, width: 800, height: 600, format: "png" }) }, { type: "text", text: "The image URL is short-lived." }];
const use = (id: string, name: string, input: Record<string, unknown> = {}) => JSON.stringify({ type: "assistant", uuid: `a-${id}`, timestamp: "2026-12-01T10:00:00Z", message: { content: [{ type: "tool_use", id, name, input }] } }) + "\n";
const answer = (id: string, content: unknown, isError = false) => JSON.stringify({ type: "user", uuid: `r-${id}`, timestamp: "2026-12-01T10:00:01Z", message: { content: [{ type: "tool_result", tool_use_id: id, content, ...(isError ? { is_error: true } : {}) }] } }) + "\n";
function parsed(lines: string, pics: ReturnType<typeof toolPictures>) {
  const file = join(tmp(), "t.jsonl"); writeFileSync(file, lines);
  const p = new FeedParser(file, "builder-1", () => null, 0, 200, pics); p.update();
  return { p, file };
}

describe("the picture link of a result", () => {
  test("image_url in a JSON text, with or without a note around it", () => {
    expect(pictureLink(screenshot())).toBe(LINK);
    expect(pictureLink(`${JSON.stringify({ image_url: LINK })}\nThe URL is short-lived.`)).toBe(LINK);
    expect(pictureLink({ content: screenshot() })).toBe(LINK);
    expect(pictureLink({ structuredContent: { image_url: LINK } })).toBe(LINK);
    expect(pictureLink({ image_url: "https://www.figma.com/api/mcp/asset/0000-fixture" })).toBe("https://www.figma.com/api/mcp/asset/0000-fixture");
  });
  test("url counts only when it names a picture; plain text, http, deep keys and other files do not count", () => {
    expect(pictureLink({ url: "https://www.figma.com/a/b.webp?x=1" })).toBe("https://www.figma.com/a/b.webp?x=1");
    expect(pictureLink({ url: "https://www.figma.com/design/abc" })).toBeNull();
    expect(pictureLink({ image_url: "https://www.figma.com/a.svg" })).toBeNull();
    expect(pictureLink({ image_url: "http://www.figma.com/a.png" })).toBeNull();
    expect(pictureLink({ results: [{ url: LINK }] })).toBeNull();
    expect(pictureLink([{ type: "text", text: `see ${LINK}` }])).toBeNull();
  });
});

describe("an image content block", () => {
  for (const [shape, block] of [
    ["transcript shape", { type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } }],
    ["MCP shape", { type: "image", mimeType: "image/png", data: PNG.toString("base64") }],
  ] as const) {
    test(`${shape}: the step gets a copy the image route serves, and a re-read keeps it`, () => {
      const root = tmp(), pics = toolPictures({ root, get: fake().get });
      const { p, file } = parsed(use("toolu_1", "mcp__chrome__computer") + answer("toolu_1", [{ type: "text", text: "Screenshot taken" }, block]), pics);
      const step = p.get("toolu_1")!;
      expect(step.img).toBe(join(storeDir("builder-1", root), "tool-toolu_1.png"));
      expect(step.out).toBe("Screenshot taken");
      expect(readableImage("builder-1", step.img!, null, root)?.[1]).toBe("image/png");
      const again = new FeedParser(file, "builder-1", () => null, 0, 200, pics); again.update();
      expect(again.get("toolu_1")!.img).toBe(step.img);
      expect(readdirSync(storeDir("builder-1", root))).toEqual(["tool-toolu_1.png"]);
    });
  }
  test("not a picture, too large, a bad call id or an error result: no img", () => {
    const root = tmp(), pics = toolPictures({ root, get: fake().get });
    const block = (data: Buffer) => [{ type: "image", source: { type: "base64", media_type: "image/png", data: data.toString("base64") } }];
    const big = Buffer.alloc(IMAGE_MAX + 1); PNG.copy(big);
    const { p } = parsed(use("t1", "mcp__x__y") + answer("t1", block(Buffer.from("<script>alert(1)</script>"))) + use("t2", "mcp__x__y") + answer("t2", block(big)) + use("../t3", "mcp__x__y") + answer("../t3", block(PNG)) + use("t4", "mcp__x__y") + answer("t4", block(PNG), true), pics);
    for (const id of ["t1", "t2", "../t3", "t4"]) expect(p.get(id)!.img).toBeUndefined();
  });
  test("a Read of an image file keeps the file's own path", () => {
    const root = tmp(), pics = toolPictures({ root, get: fake().get });
    const { p } = parsed(use("r1", "Read", { file_path: "/x/shot.png" }) + answer("r1", [{ type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } }]), pics);
    expect(p.get("r1")!.img).toBe("/x/shot.png");
  });
});

describe("an image link", () => {
  test("the parser fetches it once, sets img when it is here, keeps the raw text, and keeps the copy after the link dies", async () => {
    const root = tmp(), net = fake(), pics = toolPictures({ root, get: net.get });
    const { p, file } = parsed(use("f1", "mcp__claude_ai_Figma__get_screenshot") + answer("f1", screenshot()), pics);
    const cursor = p.cursor;
    await Bun.sleep(5);
    const step = p.get("f1")!;
    expect(step.img).toBe(join(storeDir("builder-1", root), "tool-f1.png"));
    expect(step.out).toContain(LINK);
    expect(p.changedSince(cursor).items.map((i) => i.id)).toEqual(["f1"]); // the stream sends the step again
    expect(readFileSync(step.img!).equals(PNG)).toBe(true);
    const dead = fake(() => page({ status: 404 }));
    const later = new FeedParser(file, "builder-1", () => null, 0, 200, toolPictures({ root, get: dead.get })); later.update();
    expect(later.get("f1")!.img).toBe(step.img);
    expect(dead.asked).toEqual([]);
    expect(net.asked).toEqual([LINK]);
  });
  test("a link in the output of a tool that is no MCP tool is not read", async () => {
    const root = tmp(), net = fake();
    const { p } = parsed(use("b1", "Bash", { command: "cat x" }) + answer("b1", JSON.stringify({ image_url: LINK })), toolPictures({ root, get: net.get }));
    await Bun.sleep(5);
    expect(net.asked).toEqual([]); expect(p.get("b1")!.img).toBeUndefined();
  });
  test("two askers share one read; a failed link is not read again", async () => {
    const root = tmp(), net = fake(), pics = toolPictures({ root, get: net.get });
    const [a, b] = await Promise.all([pics.keepLink("a", "c1", LINK, "figma"), pics.keepLink("a", "c1", LINK, "figma")]);
    expect(a).toBe(b!); expect(a).toBeTruthy(); expect(net.asked).toHaveLength(1);
    const dead = fake(() => page({ status: 404 })), q = toolPictures({ root, get: dead.get });
    expect(await q.keepLink("a", "c2", LINK, "figma")).toBeNull();
    expect(await q.keepLink("a", "c2", LINK, "figma")).toBeNull();
    expect(dead.asked).toHaveLength(1);
  });
});

describe("a link the plugin posts", () => {
  test("is kept for that agent and call; a tool that is no MCP tool, or a body with parts missing, is dropped", async () => {
    const root = tmp(), net = fake(), pics = toolPictures({ root, get: net.get });
    expect(await toolImagePosted("a", { tool_use_id: "c1", tool: "mcp__claude_ai_Figma__get_screenshot", url: LINK }, pics)).toBe(join(storeDir("a", root), "tool-c1.png"));
    for (const bad of [{ tool_use_id: "c2", tool: "Bash", url: LINK }, { tool: "mcp__figma__x", url: LINK }, { tool_use_id: "c3", tool: "mcp__figma__x" }, { tool_use_id: "c4", tool: "mcp__agentnet__inbox", url: LINK }, null]) expect(await toolImagePosted("a", bad, pics)).toBeNull();
    expect(net.asked).toEqual([LINK]);
  });
});

describe("the fence around a link", () => {
  const tryLink = async (url: string, answerWith?: (u: URL) => Page, server = "figma") => {
    const root = tmp(), net = fake(answerWith), got = await toolPictures({ root, get: net.get, hosts: (_agent, s) => (s === "pixels" ? ["api.pixels.example"] : []) }).keepLink("a", "c1", url, server);
    return { got, asked: net.asked };
  };
  test("only https on a listed host: no other host, look-alike, port, login or plain http is asked", async () => {
    for (const url of ["http://www.figma.com/a.png", "https://evil.example/a.png", "https://figma.com.evil.example/a.png", "https://notfigma.com/a.png", "https://www.figma.com:8443/a.png", "https://user:pw@www.figma.com/a.png", "https://127.0.0.1/a.png", "not a link"]) {
      expect(await tryLink(url)).toEqual({ got: null, asked: [] });
    }
    expect((await tryLink("https://figma.com/a.png")).got).toBeTruthy();
  });
  test("the host of the MCP server that gave the result is open for that server only", async () => {
    expect((await tryLink("https://api.pixels.example/a.png", undefined, "pixels")).got).toBeTruthy();
    expect((await tryLink("https://api.pixels.example/a.png", undefined, "other")).asked).toEqual([]);
    expect((await tryLink("https://cdn.pixels.example/a.png", undefined, "pixels")).asked).toEqual([]);
  });
  test("a redirect stays on its host; one to another host or to http is not followed", async () => {
    const to = (location: string) => (u: URL) => (u.pathname === "/a.png" ? page({ status: 302, location }) : page());
    expect((await tryLink("https://www.figma.com/a.png", to("/b.png"))).asked).toEqual(["https://www.figma.com/a.png", "https://www.figma.com/b.png"]);
    for (const location of ["https://evil.example/b.png", "http://www.figma.com/b.png", "https://static.figma.com/b.png"]) {
      const r = await tryLink("https://www.figma.com/a.png", to(location));
      expect(r.got).toBeNull(); expect(r.asked).toHaveLength(1);
    }
    expect((await tryLink("https://www.figma.com/a.png", () => page({ status: 302, location: "/a.png" }))).asked.length).toBeLessThanOrEqual(4);
  });
  test("only picture content types with picture bytes, 10 MB at most", async () => {
    const url = "https://www.figma.com/a.png", big = Buffer.alloc(IMAGE_MAX + 1); PNG.copy(big);
    for (const bad of [page({ type: "text/html" }), page({ type: "image/svg+xml" }), page({ body: Buffer.from("<html>") }), page({ body: big }), page({ status: 500 })]) {
      expect((await tryLink(url, () => bad)).got).toBeNull();
    }
  });
  test("a read that hangs is given up at the time limit", async () => {
    const get: Get = (_u, _max, signal) => new Promise((_res, rej) => signal.addEventListener("abort", () => rej(new Error("timeout"))));
    expect(await toolPictures({ root: tmp(), get, timeoutMs: 10 }).keepLink("a", "c1", LINK, "figma")).toBeNull();
  });
});

describe("the hosts of an agent's MCP servers", () => {
  test("from the user, project and .mcp.json files, by the server's name; local commands and http add none", () => {
    const dir = tmp(), user = join(dir, ".claude.json"), project = join(dir, "proj");
    writeFileSync(user, JSON.stringify({ mcpServers: { "my pixels": { url: "https://api.pixels.example/mcp" }, local: { command: "x" }, plain: { url: "http://plain.example/mcp" } }, projects: { [project]: { mcpServers: { boards: { url: "https://boards.example/mcp" } } } } }));
    const files = [user];
    expect(configuredHosts(files, project, "my_pixels")).toEqual(["api.pixels.example"]);
    expect(configuredHosts(files, project, "boards")).toEqual(["boards.example"]);
    expect(configuredHosts(files, "/elsewhere", "boards")).toEqual([]);
    expect(configuredHosts(files, project, "local")).toEqual([]);
    expect(configuredHosts(files, project, "plain")).toEqual([]);
    appendFileSync(join(dir, "other.json"), JSON.stringify({ mcpServers: { shared: { url: "https://shared.example/sse" } } }));
    expect(configuredHosts([...files, join(dir, "other.json"), join(dir, "missing.json")], null, "shared")).toEqual(["shared.example"]);
  });
});

describe("POST /agentnet/tool-image", () => {
  test("needs an agent token and answers at once", async () => {
    useDatabase(new Database(":memory:")); st._reset();
    const api = new Hono<Env>(); api.use("*", tracing); rt.agentnetRoutes(api);
    const token = rt.createAgent({ name: "pic-1", boss: "root", job: "t", by: "test", project: "/work/pic" }).token;
    const call = (t: string) => api.request("/agentnet/tool-image", { method: "POST", headers: { authorization: `Bearer ${t}`, "content-type": "application/json" }, body: JSON.stringify({ tool_use_id: "c1", tool: "mcp__x__y", url: "https://unlisted.example/a.png" }) });
    expect((await call("nope")).status).toBe(401);
    expect((await call(token)).status).toBe(204);
  });
});
