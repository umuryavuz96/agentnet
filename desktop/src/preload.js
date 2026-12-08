// The only code that runs beside the page: the styles a window without a title bar needs, `window.agentnetDesktop`
// (menu events, menu state, the service controls, the server list, the app update). Sandboxed, so it cannot
// require other files; the channel names are menu.js's, service.js's, servers.js's, updater.js's and notify.js's.
const { contextBridge, ipcRenderer, webFrame } = require("electron");

const service = (action) => () => ipcRenderer.invoke("agentnet:service", action);
const servers = (action) => (arg) => ipcRenderer.invoke("agentnet:servers", action, arg);
const update = (action) => () => ipcRenderer.invoke("agentnet:update", action);
const notify = (action) => () => ipcRenderer.invoke("agentnet:notify", action);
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
  notify: { state: notify("state"), test: notify("test"), set: (kind, on) => ipcRenderer.invoke("agentnet:notify", `${on ? "on" : "off"}:${kind}`) },
  platform: process.platform,
});

// The traffic lights keep their size when the page zooms. env(titlebar-area-*) (Window Controls Overlay) already
// follows the zoom; a number of our own, also its fallback in full screen, is divided by the zoom factor.
const px = (n) => `calc(${n}px / var(--desktop-zoom, 1))`;

webFrame.insertCSS(`
  /* drag the window by the top edge and by the sidebar's head */
  body::before { content: ""; position: fixed; z-index: 0; top: 0; left: 0; right: 0; height: ${px(14)}; pointer-events: none; -webkit-app-region: drag; }
  .side .accts, .side .head, .bar { -webkit-app-region: drag; }
  .crail::before { content: ""; position: absolute; top: 0; left: 0; width: env(titlebar-area-x, ${px(80)}); height: env(titlebar-area-height, ${px(44)}); -webkit-app-region: drag; }
  a, button, input, textarea, select, summary, label, [role="button"], [role="dialog"], [role="menu"], [tabindex] { -webkit-app-region: no-drag; }

  /* room for the traffic lights: grown sidebar, folded icons, and the narrow top bar when zoomed far in */
  .side .accts { padding-top: env(titlebar-area-height, ${px(50)}) !important; }
  .crail { padding-top: env(titlebar-area-height, ${px(50)}) !important; }
  @media (max-height: 860px) { .crail { --d: 32px !important; --g: 3px !important; --grp: 5px !important; } }
  @media (max-height: 720px) { .crail { --d: 28px !important; --g: 2px !important; --grp: 3px !important; } }
  @media (max-width: 760px) { .bar { padding-left: env(titlebar-area-x, ${px(86)}) !important; } }
`);

const zoom = () => document.documentElement?.style.setProperty("--desktop-zoom", String(webFrame.getZoomFactor()));
addEventListener("DOMContentLoaded", zoom);
addEventListener("resize", zoom);
