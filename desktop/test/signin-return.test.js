// A sign-in that returns to 127.0.0.1 while the app shows a remote server: the app hands the service's answer to that server.
import { afterAll, expect, test } from "bun:test";
import { createSignInReturn } from "../src/signin-return.js";

const seen = [];
const remote = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(q) {
  const u = new URL(q.url); seen.push({ path: u.pathname + u.search, cookie: q.headers.get("cookie") });
  return u.searchParams.get("state") === "good" ? new Response("<h1>Signed in</h1>", { headers: { "content-type": "text/html" } }) : new Response("<h1>Not signed in</h1>", { status: 422 });
} });
const freePort = () => { const s = Bun.serve({ port: 0, fetch: () => new Response("") }), p = s.port; s.stop(true); return p; };
const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await Bun.sleep(10); };
afterAll(() => remote.stop(true));

test("on a remote server the app answers the loopback address and hands the query on; on this Mac's own server it lets go", async () => {
  const port = freePort(), done = []; let origin = `http://127.0.0.1:${remote.port}`;
  const r = createSignInReturn({ port, remoteOrigin: () => origin, done: (ok) => done.push(ok) });
  expect(r.sync()).toBe(true); await until(() => r.listening());
  const ok = await fetch(`http://127.0.0.1:${port}/connections/callback?code=abc&state=good`, { headers: { cookie: "session=secret" } });
  expect(ok.status).toBe(200); expect(await ok.text()).toContain("Signed in");
  expect(seen.at(-1)).toEqual({ path: "/connections/callback?code=abc&state=good", cookie: null }); // the query only, no cookie of the browser
  const bad = await fetch(`http://127.0.0.1:${port}/connections/callback?code=abc&state=old`);
  expect(bad.status).toBe(422); expect(done).toEqual([true, false]);
  expect((await fetch(`http://127.0.0.1:${port}/api/v1/anything`)).status).toBe(404); // nothing else is passed on
  origin = null; expect(r.sync()).toBe(false); await until(() => !r.listening());
  expect(await fetch(`http://127.0.0.1:${port}/connections/callback?state=good`).then(() => "answered", () => "closed")).toBe("closed"); // the port is free for this Mac's own server
});

test("a port another program holds is left alone, and a server that does not answer says so", async () => {
  const held = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("own agentnet") }), logs = [];
  const r = createSignInReturn({ port: held.port, remoteOrigin: () => "http://127.0.0.1:9", log: (l) => logs.push(l) });
  r.sync(); await until(() => logs.length > 0);
  expect(logs[0]).toContain("EADDRINUSE"); expect(r.listening()).toBe(false);
  expect(await (await fetch(`http://127.0.0.1:${held.port}/connections/callback`)).text()).toBe("own agentnet");
  held.stop(true);
  const port = freePort(), r2 = createSignInReturn({ port, remoteOrigin: () => "http://127.0.0.1:9" });
  r2.sync(); await until(() => r2.listening());
  expect((await fetch(`http://127.0.0.1:${port}/connections/callback?state=x`)).status).toBe(502);
  r2.stop();
});
