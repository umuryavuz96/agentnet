// The app's own seal. The signature lists every file in the app: one added, changed or missing file breaks it, and the
// next start ends in macOS's "damaged, move it to the Trash" (AGENT-990). The server and its agents run from inside the
// app, so a program of theirs can add a file there. An added file is taken out again, which makes the seal whole;
// a changed or missing one cannot be mended, and the owner hears of it while the app still runs.
// Plain Node (no Electron import), so `bun test` can load it.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

/** codesign's list of files that break the seal (it prints them on stdout); "" when the seal is whole. */
const verify = (app) => new Promise((resolve) => {
  execFile("/usr/bin/codesign", ["--verify", "--strict", "-vvvv", app], { timeout: 10_000, maxBuffer: 8_000_000 }, (error, out) => resolve(error ? String(out) : ""));
});
const broken = (text) => [...text.matchAll(/^file (added|modified|missing): (.+)$/gm)].map(([, how, file]) => ({ how, file }));

/** Take out what was added to the app's server folder. `removed`: those files. `damaged`: why the seal is still broken,
 *  or "" (also for an app without a signature: that is not damage). */
async function mend(app) {
  app = fs.realpathSync(app); // codesign prints real paths
  const server = path.join(app, "Contents", "Resources", "server") + path.sep;
  const removed = [];
  for (const { how, file } of broken(await verify(app))) {
    if (how !== "added" || !path.resolve(file).startsWith(server)) continue;
    try { fs.unlinkSync(file); removed.push(file); } catch { /* the second look names it */ }
  }
  const left = broken(await verify(app));
  return { removed, damaged: left.length ? `${left.length} file${left.length > 1 ? "s" : ""} in the app changed (${path.relative(app, left[0].file)})` : "" };
}

module.exports = { mend };
