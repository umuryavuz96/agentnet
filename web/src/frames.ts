// Stream events other parts of the page take for themselves (the Sidekick works, web/src/works/store.ts). net.ts opens the
// one stream and hands each frame whose name is registered here to its handler; nothing else about the stream changes.
export const frames = new Map<string, (d: Record<string, unknown>) => void>();
/** Set at load time. `listen` is net.ts's hook that adds the name to a stream that is already open. */
let listen: ((event: string) => void) | null = null;
export function registerFrame(event: string, fn: (d: Record<string, unknown>) => void) { frames.set(event, fn); listen?.(event); }
export function onNewFrame(fn: (event: string) => void) { listen = fn; }
