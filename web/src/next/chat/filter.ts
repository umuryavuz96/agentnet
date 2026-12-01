// The chat always shows everything: the All / Messages / Terminal switch was removed (the owner never needs it in a chat).
// `filter` stays so the feed code keeps one shape; a choice stored by the old switch is ignored.
import { ref } from "vue";
import type { Filter } from "../../chatFeed";

export const filter = ref<Filter>("all");
