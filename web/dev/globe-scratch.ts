// DEV ONLY (never imported by the shipped app): one agent's globe on a bare page, at a tile's size and four times that,
// driven through the live store as the app drives it. scripts/globe-frames.mjs sets the agent's row and measures the
// globe frame by frame. The name is invented.
import { createApp, h, reactive } from "vue";
import "../src/next/tokens.css";
import Globe from "../src/next/pagekit/Globe.vue";
import { bearGlobes } from "../src/next/pagekit/globeHost";
import { net, type AgentRow } from "../src/net";

const NAME = "scout";
const ROWS = {
  running: { life: "live", state: "working" },
  idle: { life: "live", state: "idle" },
  stopped: { life: "gone", state: "idle" },
  born: { life: "starting", state: "idle" }, // a new agent: its session is starting
} as const;
const page = reactive({ card: false });

Object.assign(window, {
  globe: {
    /** The agent's row becomes this kind. */
    set(kind: keyof typeof ROWS) { net.agents.a = { id: "a", name: NAME, ...ROWS[kind] } as unknown as AgentRow; },
    /** The agent's card is on the page or not. */
    card(on: boolean) { page.card = on; },
    /** The card comes in `delay` ms from now, as a card that forms on the map does. */
    enter(delay: number) { bearGlobes(document.querySelector("#card")!, delay); },
  },
});

// #running, #idle or #stopped in the address: the card is there from the start, at rest in that state
const first = location.hash.slice(1);
if (first in ROWS) { net.agents.a = { id: "a", name: NAME, ...ROWS[first as keyof typeof ROWS] } as unknown as AgentRow; page.card = true; }

createApp({
  render: () => h("main", page.card ? [h("div", { id: "card" }, [h(Globe, { name: NAME, size: 34 }), h("b", { id: "label" }, NAME), h(Globe, { name: NAME, size: 136 })])] : []),
}).mount("#app");
