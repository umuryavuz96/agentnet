// A connector sign-in that returns to this computer. Some services (Google) send the browser back only to 127.0.0.1 or to a public
// https name. When the app shows a remote agentnet, 127.0.0.1 is this computer, where nothing answers, so the sign-in ended on a
// dead page. While a remote server is shown, the app answers at agentnet's own loopback address itself: it hands the answer of the
// service to that server (the one-time `state` in it is the proof, as on every return address) and shows the server's own page. On
// this Mac's own server nothing is caught: that server answers its loopback address itself. Plain Node, so `bun test` can load it.
const http = require("node:http");

const CALLBACK = "/connections/callback";
const ASK_MS = 20_000;

/** `remoteOrigin()`: the origin of the shown remote server, or null on this Mac's own. `done(ok)`: after a caught sign-in. */
function createSignInReturn({ port, remoteOrigin, done = () => {}, log = () => {}, fetchFn = fetch, host = "127.0.0.1" }) {
  let server = null;
  const page = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;margin:48px;max-width:560px"><h1 style="font-size:20px">${title}</h1><p>${text}</p></body>`;
  async function answer(req, res) {
    const u = new URL(req.url ?? "/", `http://${host}:${port}`), origin = remoteOrigin();
    const send = (status, body) => { res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" }); res.end(body); };
    if (req.method !== "GET" || u.pathname !== CALLBACK) return send(404, page("Not found", "Nothing answers here."));
    if (!origin) return send(404, page("Not signed in", "agentnet shows no remote server now. Start the sign-in again."));
    try {
      // only the service's own answer goes on: the query. No cookie, no header of the browser.
      const r = await fetchFn(`${origin}${CALLBACK}${u.search}`, { redirect: "error", signal: AbortSignal.timeout(ASK_MS) });
      send(r.status, await r.text());
      log(`sign-in return handed to the server: ${r.status}`); // never the query: it holds the one-time code
      done(r.ok);
    } catch { send(502, page("Not signed in", "agentnet's server did not answer. Start the sign-in again.")); done(false); }
  }
  /** Listen while a remote server is shown; let go of the port on this Mac's own server, which needs it. */
  function sync() {
    const want = !!remoteOrigin();
    if (want && !server) {
      const s = http.createServer((req, res) => { void answer(req, res); });
      s.on("error", (e) => { if (server === s) server = null; log(`sign-in return not caught: ${e.code ?? e.message}`); }); // in use: another agentnet answers here
      s.listen(port, host); server = s;
    } else if (!want && server) { const s = server; server = null; s.close(); s.closeAllConnections?.(); }
    return want;
  }
  return { sync, stop: () => { const s = server; server = null; s?.close(); s?.closeAllConnections?.(); }, listening: () => !!server?.listening };
}

module.exports = { CALLBACK, createSignInReturn };
