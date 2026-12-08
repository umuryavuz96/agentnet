// agentnet:// links (src/core/deepLink.ts writes them): agentnet://chat/<agent>, agentnet://work/<id>,
// agentnet://goal/G<n> open in the main window. Plain Node (no Electron import), so `bun test` can load it.
const { sameOrigin } = require("./links");

// A link comes from any app, so each kind takes only its own exact form: no URL parser (it folds "..") and no decoding.
const KINDS = {
  chat: [/^[a-z0-9][a-z0-9-]{1,39}$/, (agent) => `#/agents?chat=${agent}`], // src/net/agentName.ts NAME_RE
  work: [/^[Ww]?\d{1,9}$/, (id) => `#/works?work=${id.toLowerCase()}`],
  goal: [/^[Gg]\d{1,9}$/, (id) => `#/works?work=${id.toLowerCase()}`],
};

/** The web app's address for a link, else null. */
function routeOf(url) {
  const [, kind, id] = /^agentnet:\/\/(chat|work|goal)\/([^/?#]+)\/?$/i.exec(url ?? "") ?? [];
  const [form, to] = KINDS[kind?.toLowerCase()] ?? [];
  return form?.test(id) ? to(id) : null;
}

/** The link among a second instance's arguments, else null. */
const fromArgv = (argv) => argv.find((a) => routeOf(a)) ?? null;

/** Keeps the last link until the main window shows the signed-in app of the shown server, then goes there. */
function createDeepLinks({ app, origin, getWindow, showWindow }) {
  let pending = null;

  /** `loaded`: the call is the main window's `did-finish-load`, where Electron still says the frame is loading. */
  function flush({ loaded = false } = {}) {
    const win = getWindow();
    if (!pending || !win || win.isDestroyed() || (!loaded && win.webContents.isLoadingMainFrame())) return;
    const url = win.webContents.getURL();
    if (!sameOrigin(url, origin()) || new URL(url).pathname === "/login") return;
    win.webContents.executeJavaScript(`location.hash = ${JSON.stringify(pending)}`).catch(() => {});
    pending = null;
  }

  /** True when the address is a link. Before the app is ready it waits: the first window flushes it. */
  function open(url) {
    const to = routeOf(url);
    if (!to) return false;
    pending = to;
    if (app.isReady()) { showWindow(); flush(); }
    return true;
  }

  return { flush, open };
}

module.exports = { createDeepLinks, fromArgv, routeOf };
