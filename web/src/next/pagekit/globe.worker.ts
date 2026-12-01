// Draws the agents' globes off the main thread (globe.ts), on the canvases Globe.vue hands over.
import { globeEngine, type GlobeMsg } from "./globe";

const scope = self as unknown as { onmessage: (e: MessageEvent<GlobeMsg>) => void; requestAnimationFrame?: (fn: (ms: number) => void) => number };
const handle = globeEngine(
  () => new OffscreenCanvas(1, 1),
  scope.requestAnimationFrame ? (fn) => scope.requestAnimationFrame!(fn) : (fn) => setTimeout(() => fn(performance.now()), 33),
);
scope.onmessage = (e) => handle(e.data);
