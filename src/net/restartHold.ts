// Agents whose session agentnet is restarting (agentRestart.ts). Until the new process says hello, the old one gets no
// mail, its goodbye is not taken and the sweep does not call the agent gone. No imports: routes and liveness read this.
const held = new Map<string, number>(); // agent id -> pid of the process being replaced

export const holdAgent = (id: string, oldPid: number): void => { held.set(id, oldPid); };
export const isHeld = (id: string): boolean => held.has(id);
/** A hello from any other process than the old one ends the hold: the restarted agent is back. */
export const helloFrom = (id: string, pid: number | null): void => { if (held.has(id) && held.get(id) !== pid) held.delete(id); };
export const releaseHold = (id: string): void => { held.delete(id); };
export const _reset = (): void => { held.clear(); };
