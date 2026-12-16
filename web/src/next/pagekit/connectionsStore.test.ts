// AGENT-1107: the list is read again when a connection changes and when the stream is back, and only while the page is open.
// AGENT-1113: the browsers come with it; a `browser` frame reads again, a `sign-in` frame is kept per browser.
import { expect, test } from "bun:test";

test("a frame and a hello read the list again while the page is open; the last answer wins", async () => {
  // net.ts takes `document` once, and one test process shares it between all files: the page runs in a process of its own
  if (!process.env.CONNECTIONS_PAGE) {
    const page = Bun.spawnSync([process.execPath, "test", "./connectionsStore.test.ts"], { cwd: import.meta.dir, env: { ...process.env, CONNECTIONS_PAGE: "1" } });
    const out = page.stderr.toString();
    expect(page.exitCode, out).toBe(0);
    expect(out).toContain("1 pass");
    return;
  }
  const answers: ((v: Response) => void)[] = [], watched: string[] = [];
  Object.assign(globalThis, {
    document: { hidden: true, createElement: () => ({}), addEventListener() {}, removeEventListener() {} },
    location: { href: "http://127.0.0.1/", hash: "" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: (u: string) => { watched.push(String(u)); return String(u).endsWith("/browsers") ? Promise.resolve(Response.json({ browsers: [] })) : new Promise<Response>((r) => answers.push(r)); },
  });
  const { frames, helloed } = await import("../../frames");
  const { conn, showConnections } = await import("./connectionsStore");
  const reply = async (i: number, name: string) => { answers[i]!(Response.json({ connections: [{ name }], services: [] })); await Bun.sleep(1); };

  frames.get("connection")!({ name: "a", state: "new" });
  expect(answers.length).toBe(0); // the page is not open
  const stop = showConnections();
  expect(watched).toEqual(["/v1/panel/connections", "/v1/panel/browsers"]);
  await reply(0, "first"); expect(conn.list.map((c) => c.name)).toEqual(["first"]);

  frames.get("connection")!({ name: "a", state: "ready" }); helloed();
  expect(answers.length).toBe(3);
  await reply(2, "newest"); await reply(1, "late"); // an older answer that comes late changes nothing
  expect(conn.list.map((c) => c.name)).toEqual(["newest"]);

  frames.get("connection")!({ name: "a", state: null });
  answers[3]!(Response.json({ detail: "down" }, { status: 500 })); await Bun.sleep(1);
  expect([conn.err, conn.list.length]).toEqual(["down", 1]); // a failed read keeps the list
  frames.get("browser")!({ name: "main", removed: false });
  expect(answers.length).toBe(5);
  const run = { browser: "main", service: "shop", connection: null, onePress: false, state: "open", reason: null, started: 1, ended: null, computer: "this-mac" };
  frames.get("sign-in")!({ signIn: run });
  expect(conn.signIns.main?.state).toBe("open");
  stop(); helloed(); frames.get("browser")!({ name: "main", removed: false });
  expect(answers.length).toBe(5);
});
