// Is agentnet there? The pure part of the connection states (agentnet-mac Sources/Shell/Views.swift:471-520). Fed by
// the live stream (net.connected, staleSince) and by GET v1/health.

/** What the last health check saw. null = not asked yet. */
export type Health = "ok" | "stopped" | "failed" | "down" | null;
export type ConnectionState = "connecting" | "unreachable" | "stopped" | "failed";

/** A gap shorter than this (a first load, a quick reconnect) shows nothing, so the page never flashes. */
export const GRACE_MS = 1200;
/** A server that answers health but gives no live stream for this long has failed. */
export const STREAM_MS = 15_000;

/** Read one health answer. status null = nothing answered. A proxy's 502 to 504 = it is there, agentnet behind it is not. */
/** The one "is this agentnet?" test for a health body (spec/openapi.yaml; fixture spec/health-identity.fixture.json). */
export const isAgentnetHealth = (body: unknown): boolean => !!body && typeof body === "object" && !Array.isArray(body) && (body as { name?: unknown }).name === "agentnet";

export function readHealth(status: number | null, body: unknown): Health {
  if (status === null) return "down";
  if (status >= 502 && status <= 504) return "stopped";
  return status >= 200 && status < 300 && isAgentnetHealth(body) ? "ok" : "failed";
}

/** The state to show over the page, or null when the page can be used. `offMs`: how long the stream has not been live. */
export function connectionState(i: { connected: boolean; stale: boolean; health: Health; offMs: number }): ConnectionState | null {
  if (i.connected && !i.stale) return null;
  if (i.offMs < GRACE_MS) return null;
  if (i.health === "down") return "unreachable";
  if (i.health === "stopped" || i.health === "failed") return i.health;
  return i.health === "ok" && i.offMs >= STREAM_MS ? "failed" : "connecting";
}
