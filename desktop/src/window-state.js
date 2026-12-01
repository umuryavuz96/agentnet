// Window size and place, kept between launches in <userData>/window.json.
const fs = require("node:fs");

const DEFAULT = { width: 1440, height: 900 };
const MIN = { width: 900, height: 660 };

/** Saved bounds still reachable: at least 120 x 80 of the window's top part lies on a screen. */
function onScreen(b, areas) {
  return areas.some((a) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= 120
    && b.y >= a.y - 20 && b.y <= a.y + a.height - 80);
}

/** The options for a new window from the file's text. Anything odd falls back to the default size, centred. */
function restore(text, areas) {
  try {
    const s = JSON.parse(text), b = s.bounds;
    if (![b.x, b.y, b.width, b.height].every(Number.isFinite)) throw new Error("bounds");
    const size = { width: Math.max(MIN.width, b.width), height: Math.max(MIN.height, b.height) };
    return { ...(onScreen(b, areas) ? { x: b.x, y: b.y } : {}), ...size, maximized: !!s.maximized };
  } catch { return { ...DEFAULT, maximized: false }; }
}

const read = (file) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } };

function save(file, win) {
  try { fs.writeFileSync(file, JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })); }
  catch { /* the next launch uses the default */ }
}

module.exports = { MIN, onScreen, restore, read, save };
