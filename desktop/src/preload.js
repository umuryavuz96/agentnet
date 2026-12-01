// The only code that runs beside the page: the styles a window without a title bar needs, `window.agentnetDesktop`
// (menu events, menu state, the service controls, the server list, the app update) and the update notice. Sandboxed, so it cannot
// require other files; the channel names are menu.js's, service.js's, servers.js's and updater.js's.
const { contextBridge, ipcRenderer, webFrame } = require("electron");

const service = (action) => () => ipcRenderer.invoke("agentnet:service", action);
const servers = (action) => (arg) => ipcRenderer.invoke("agentnet:servers", action, arg);
const update = (action) => () => ipcRenderer.invoke("agentnet:update", action);
contextBridge.exposeInMainWorld("agentnetDesktop", {
  onMenu(cb) {
    const listener = (_e, event) => cb(event);
    ipcRenderer.on("agentnet:menu", listener);
    return () => ipcRenderer.removeListener("agentnet:menu", listener);
  },
  setMenuState: (state) => ipcRenderer.send("agentnet:menu-state", state),
  service: { status: service("status"), start: service("start"), stop: service("stop"), restart: service("restart"), openLog: service("openLog") },
  servers: {
    state: servers("state"), add: servers("add"), cancel: servers("cancel"), switch: servers("switch"), remove: servers("remove"),
    onChange(cb) {
      const listener = (_e, state) => cb(state);
      ipcRenderer.on("agentnet:servers-changed", listener);
      return () => ipcRenderer.removeListener("agentnet:servers-changed", listener);
    },
  },
  update: {
    state: update("state"), check: update("check"), restart: update("restart"),
    onChange(cb) {
      const listener = (_e, state) => cb(state);
      ipcRenderer.on("agentnet:update", listener);
      return () => ipcRenderer.removeListener("agentnet:update", listener);
    },
  },
  platform: process.platform,
});

// The traffic lights keep their size when the page zooms, so their room is divided by the zoom factor.
const px = (n) => `calc(${n}px / var(--desktop-zoom, 1))`;

webFrame.insertCSS(`
  /* drag the window by the top edge and by the sidebar's head */
  body::before { content: ""; position: fixed; z-index: 0; top: 0; left: 0; right: 0; height: ${px(14)}; pointer-events: none; -webkit-app-region: drag; }
  .side .accts, .side .head, .bar { -webkit-app-region: drag; }
  .crail::before { content: ""; position: absolute; top: 0; left: 0; width: ${px(80)}; height: ${px(44)}; -webkit-app-region: drag; }
  a, button, input, textarea, select, summary, label, [role="button"], [role="dialog"], [role="menu"], [tabindex] { -webkit-app-region: no-drag; }

  /* room for the traffic lights: grown sidebar, folded icons, and the narrow top bar when zoomed far in */
  .side .accts { padding-top: ${px(50)} !important; }
  .crail { padding-top: ${px(50)} !important; }
  @media (max-height: 860px) { .crail { --d: 32px !important; --g: 3px !important; --grp: 5px !important; } }
  @media (max-height: 720px) { .crail { --d: 28px !important; --g: 2px !important; --grp: 3px !important; } }
  @media (max-width: 760px) { .bar { padding-left: ${px(86)} !important; } }
`);

// The quiet "Update ready" notice (updater.js), over whatever page the main window shows. It floats, so nothing under
// it moves. The main process answers other windows with null.
webFrame.insertCSS(`
  .agentnet-update { position: fixed; z-index: 2147483647; top: ${px(60)}; right: ${px(16)}; display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 16px; border-radius: 14px; border: 1px solid #3a3a41; background: #1b1b1f; color: #f2f2f3; box-shadow: 0 10px 30px rgba(0,0,0,.35); font: 600 13px/1.4 -apple-system, system-ui, sans-serif; -webkit-app-region: no-drag; animation: agentnet-update-in .22s cubic-bezier(.2,.8,.2,1); transition: opacity .16s ease, transform .16s ease; }
  .agentnet-update.gone { opacity: 0; transform: translateY(-6px); pointer-events: none; }
  .agentnet-update button { min-height: 44px; padding: 0 14px; border: 0; border-radius: 10px; background: #f2f2f3; color: #16161a; font: inherit; cursor: pointer; }
  .agentnet-update button.later { background: transparent; color: #b4b4bb; }
  .agentnet-update button:focus-visible { outline: 2px solid #2fd38a; outline-offset: 2px; }
  @keyframes agentnet-update-in { from { opacity: 0; transform: translateY(-6px); } }
  @media (prefers-reduced-motion: reduce) { .agentnet-update { animation: none; transition: none; } }
`);

let notice = null;
let later = null; // the version the owner closed the notice for
function showUpdate(state) {
  const version = state?.phase === "ready" && state.version !== later ? state.version : null;
  if (notice && notice.dataset.version === version) return;
  const old = notice;
  notice = null;
  if (old) { old.classList.add("gone"); setTimeout(() => old.remove(), 160); }
  if (!version || !document.body) return;
  const button = (label, name, click) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: label, className: name });
    b.addEventListener("click", click);
    return b;
  };
  notice = Object.assign(document.createElement("div"), { className: "agentnet-update" });
  notice.dataset.version = version;
  notice.setAttribute("role", "status");
  notice.append(
    Object.assign(document.createElement("span"), { textContent: "Update ready" }),
    button("Restart", "restart", update("restart")),
    button("Later", "later", () => { later = version; showUpdate(state); }),
  );
  document.body.append(notice);
}
ipcRenderer.on("agentnet:update", (_e, state) => showUpdate(state));
addEventListener("DOMContentLoaded", () => update("state")().then(showUpdate, () => {}));

const zoom = () => document.documentElement?.style.setProperty("--desktop-zoom", String(webFrame.getZoomFactor()));
addEventListener("DOMContentLoaded", zoom);
addEventListener("resize", zoom);
