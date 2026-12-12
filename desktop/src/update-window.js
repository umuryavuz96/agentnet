// The update window (update.html): one window for every state of the updater (updater.js). Check for Updates… opens it
// at once, it follows the check and the download, and a downloaded update opens it by itself. Later only closes it:
// the downloaded update installs on quit.
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const PAGE = path.join(__dirname, "update.html");
const DO = "agentnet-update:"; // the page's buttons are links
const HERE = pathToFileURL(PAGE).href;
/** The update page at any address: this window handles its own links (main.js leaves them alone). */
const isUpdatePage = (url) => url.split(/[?#]/)[0] === HERE;

/** A failure's reason in plain words; the updater's own line (`why`) shows under it. */
const PLAIN = [
  [/ERR_INTERNET_DISCONNECTED/, "This Mac is not connected to the internet."],
  [/did not answer/, "The update server did not answer. Check your network connection."],
  [/has no latest-mac\.yml/, "The update server has no update list yet. Try again later."],
  [/did not finish in time/, "The download took too long and was stopped."],
  [/code signature|code requirement|did not pass validation/i, "macOS refused the new version because its signature does not match this app. Install it once from the disk image."],
  [/sha512|checksum/i, "The downloaded file was damaged."],
  [/ENOSPC|no space/i, "This Mac does not have enough free space for the update."],
  [/^[45]\d\d |\bstatus [45]\d\d|HttpError|status code/i, "The update server answered with an error. Try again later."],
];
const plain = (why) => PLAIN.find(([pattern]) => pattern.test(why))?.[1] ?? "The update stopped with an error.";

const CLOSE = { id: "close", label: "Close" };

/** What the window shows for a state of the updater: the one source of all its screens. */
function updateView({ phase, running, version, percent = 0, notes = "", why = "", installFailed, damaged }) {
  const have = `You have version ${running}.`;
  const warning = damaged ? `This copy of agentnet is damaged: ${damaged}. It still runs, but macOS can refuse its next start. Install version ${running} or later again from the disk image.` : installFailed ? `The last install did not work: ${installFailed}.` : "";
  switch (phase) {
    case "downloading":
      return { phase, title: `Downloading version ${version}`, text: `${have} If you close this window, the download goes on.`, percent, warning, actions: [CLOSE] };
    case "ready":
      return {
        phase, key: version, title: `Version ${version} is ready`, text: `${have} If you choose Later, it installs when you quit.`,
        notesTitle: `New in version ${version}`, notes, warning, actions: [{ id: "later", label: "Later" }, { id: "install", label: "Restart to update" }],
      };
    case "current":
      return { phase, title: "agentnet is up to date", text: have, notesTitle: `New in version ${running}`, notes, warning, actions: [CLOSE] };
    case "failed":
      return { phase, title: "The update did not work", text: `You still have version ${running}.`, reason: plain(why), detail: why, warning, actions: [CLOSE, { id: "retry", label: "Try again" }] };
    default: // checking, and idle before the first look
      return { phase: "checking", title: "Checking for updates…", text: have, warning, actions: [CLOSE] };
  }
}

/** `look()` gives the window's colour and page settings; `install()` runs "Restart to update", `retry()` "Try again",
 *  `openExternal(url)` opens a link of the release notes. */
function createUpdateWindow({ BrowserWindow, look, install, retry, openExternal }) {
  let win = null, view = null, loaded = false;
  const push = () => { if (loaded) win?.webContents.executeJavaScript(`render(${JSON.stringify(view)})`).catch(() => {}); };
  /** A new state: an open window follows it, a closed one stays closed. */
  function update(state) {
    if (!win) return;
    view = updateView(state);
    push();
  }
  /** Open the window on this state, or bring the open one forward. */
  function show(state) {
    if (win) {
      update(state);
      if (win.isVisible()) win.focus();
      return;
    }
    view = updateView(state);
    win = new BrowserWindow({
      width: 560, height: 480, minWidth: 420, minHeight: 400, show: false, title: "Software Update", titleBarStyle: "hiddenInset", titleBarOverlay: true,
      minimizable: false, maximizable: false, fullscreenable: false, ...look(),
    });
    win.once("ready-to-show", () => win?.show());
    win.on("closed", () => { win = null; loaded = false; });
    // the first screen comes with the address, so the window never shows empty; what changed while it loaded follows
    win.webContents.on("did-finish-load", () => { loaded = true; push(); });
    win.webContents.on("will-navigate", (e, url) => {
      if (isUpdatePage(url)) return;
      e.preventDefault(); // the window never leaves its page
      if (url.startsWith("https://")) return openExternal(url);
      if (!url.startsWith(DO)) return;
      const action = url.slice(DO.length).replace(/\W/g, "");
      if (action === "retry") return retry();
      win?.close();
      if (action === "install") install();
    });
    win.loadFile(PAGE, { query: { view: JSON.stringify(view) } }).catch(() => {});
  }
  return { show, update };
}

module.exports = { DO, createUpdateWindow, isUpdatePage, updateView };
