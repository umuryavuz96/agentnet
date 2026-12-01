// The new screens' start: the old tokens stay loaded for the old parts the new screens reuse, then the new tokens on
// top (docs/desktop-next/A-foundation.md).
import { createApp } from "vue";
import "../ui/tokens.css";
import "./tokens.css";
import "./pagekit/sx.css";
import NextApp from "./NextApp.vue";

export function start() {
  document.documentElement.classList.add("an-next");
  createApp(NextApp).mount("#app");
}
