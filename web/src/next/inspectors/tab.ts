// The agent inspector's open tab: kept while the selection moves between agents, and set by "Show Trail" links.
import { ref } from "vue";
export type AgentTab = "now" | "trail" | "messages" | "usage" | "mcp" | "questions";
export const tab = ref<AgentTab>("now");
