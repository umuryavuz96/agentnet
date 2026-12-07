// A chat window's start: the old tokens, then the chat's own tokens on top.
import { createApp } from "vue";
import "../ui/tokens.css";
import "../ui/side-panel.css";
import "../ui/system.css";
import "./tokens.css";
import "./pagekit/sx.css";
import ChatWindow from "./ChatWindow.vue";
import { installPanelResize } from "../ui/panelResize";

export function start() {
  document.documentElement.classList.add("an-next");
  createApp(ChatWindow).mount("#app");
  installPanelResize();
}
