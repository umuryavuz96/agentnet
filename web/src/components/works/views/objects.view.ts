// The Objects tab's view (design board SidekickObjects): each element of a frame and the backend field behind it. Reads again on
// an `objects` change; it has an expanded layout, so the panel shows the expand button.
import { registerView } from "./registry";
import ObjectsView from "./ObjectsView.vue";

registerView({ id: "objects", label: "Objects", icon: "braces", component: ObjectsView, part: "objects", wide: true });
