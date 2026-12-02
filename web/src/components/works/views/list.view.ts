// The Status tab's view (the core's list renderer).
import { registerView } from "./registry";
import ListView from "./ListView.vue";

registerView({ id: "list", label: "Status", icon: "clipboard-list", component: ListView, part: "items" });
