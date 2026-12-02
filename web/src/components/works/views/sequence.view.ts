// The Code tab's Flow view (the core's sequence renderer): one action as numbered steps through the same types.
import { registerView } from "./registry";
import SequenceView from "./SequenceView.vue";

registerView({ id: "sequence", label: "Flow", icon: "arrow-right", component: SequenceView, part: "graph" });
