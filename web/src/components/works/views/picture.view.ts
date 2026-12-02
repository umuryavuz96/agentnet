// The Design tab's view (job 3): frames of the work's design, boxes over each picture. Reads again on a `pictures` change.
import { registerView } from "./registry";
import PictureView from "./PictureView.vue";

registerView({ id: "picture", label: "Design", icon: "image", component: PictureView, part: "pictures" });
