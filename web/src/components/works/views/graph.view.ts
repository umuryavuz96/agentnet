// The Code tab's Structure view (the core's graph renderer): changed types, neighbours, and the plan's differences.
import { registerView } from "./registry";
import GraphView from "./GraphView.vue";

registerView({ id: "graph", label: "Structure", icon: "network", component: GraphView, part: "graph" });
