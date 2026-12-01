// The web app's start: every address that is not under "#/next" (landing.ts).
import { createApp } from "vue";
import App from "./App.vue";
import "./ui/tokens.css";
import "./ui/side-panel.css";
// the design file's page layout, on the new screens' tokens (the pages are drawn with it in both apps)
import "./next/tokens.css";
import "./next/pagekit/sx.css";
import { installPanelResize } from "./ui/panelResize";

export function start() {
  createApp(App).mount("#app");
  installPanelResize();
}
