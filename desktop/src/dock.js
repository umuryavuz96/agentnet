// The Dock badge: how many asks wait for the owner (agentnet-mac Sources/Shell/Model.swift updateBadge).
const badgeText = (count) => (count > 0 ? String(count) : "");

/** `app.dock` exists on macOS only. The text, not `setBadgeCount`: it needs no notification permission. */
const createDock = (app, log = () => {}) => {
  let shown = null;
  return (count) => {
    const text = badgeText(count);
    if (text === shown) return;
    shown = text;
    app.dock?.setBadge(text);
    log(`badge=${text || 0}`);
  };
};

module.exports = { badgeText, createDock };
