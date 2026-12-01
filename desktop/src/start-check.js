// The start check: with AGENTNET_DESKTOP_START_CHECK=<folder> the app starts as always, keeps its user data in that
// folder, and quits. Exit 0 once a window has loaded the server's app; exit 1 with the reason on stderr for what would
// stop a start, instead of Electron's blocking error dialog. scripts/start-check.js runs it before a publish.
// Plain Node (no Electron import: start.js passes `app` in).
const fs = require("node:fs");
const { sameOrigin } = require("./links");
const { originOf } = require("./server");

const HEALTHY = "agentnet-start-check: healthy";

function arm(app, userData, proc = process, write = fs.writeSync) {
  let done = false;
  const end = (code, line) => {
    if (done) return;
    done = true;
    write(code ? 2 : 1, `${line}\n`); // synchronous: `app.exit` does not wait for a stream
    app.exit(code);
  };
  const fail = (what, e) => end(1, `agentnet-start-check: ${what}: ${e?.stack ?? e}`);
  // Electron shows its dialog only while it is the one listener
  proc.on("uncaughtException", (e) => fail("uncaught exception", e));
  proc.on("unhandledRejection", (e) => fail("unhandled rejection", e));
  // before main.js asks for the single instance lock, which belongs to this folder: the owner's running app keeps its own
  fs.mkdirSync(userData, { recursive: true });
  app.setPath("userData", userData);
  app.commandLine.appendSwitch("use-mock-keychain"); // no Keychain entry and no Keychain prompt
  app.on("web-contents-created", (_e, contents) => {
    let status = 0;
    contents.on("did-navigate", (_event, _url, code) => { status = code; });
    contents.on("preload-error", (_event, file, e) => fail(`preload ${file}`, e));
    contents.on("render-process-gone", (_event, { reason }) => fail("the page's process ended", reason));
    contents.on("did-finish-load", () => {
      const url = contents.getURL();
      if (sameOrigin(url, originOf())) return status < 400 ? end(0, HEALTHY) : fail("the server's page", `HTTP ${status}`);
      // the app's own status page: "down" is final, the other states move on
      const query = url.startsWith("file:") ? new URL(url).searchParams : null;
      if (query?.get("state") === "down") fail(query.get("title") ?? "the server is down", query.get("detail"));
    });
  });
}

module.exports = { HEALTHY, arm };
