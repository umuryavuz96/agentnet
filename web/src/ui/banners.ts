// The window's one banner stack: what the app tells you about itself, once, at the top of the window. Pure: the
// inputs go in, the ordered list comes out (the component draws it; useBanners.ts feeds it). One banner per kind.
// Kinds: connection (lost / back), restart (the director), plugin (sessions on an old agentnet plugin), update (the
// desktop app has a new version ready).

export type BannerKind = "connection" | "restart" | "plugin" | "update";
export type BannerTone = "warn" | "info" | "ok";
export type BannerAction = "retry" | "reload" | "restart-app";

export interface Banner {
  kind: BannerKind;
  /** changes when the banner means something new, so a dismissed one comes back (e.g. the next update version) */
  key: string;
  tone: BannerTone;
  title: string;
  text?: string;
  /** the rows behind a count, shown on a click on the title */
  details?: string[];
  action?: { id: BannerAction; label: string; busy?: boolean };
  dismissible: boolean;
}

export interface BannerInputs {
  /** the live stream has dropped, for long enough to say so (useBanners.ts holds the grace) */
  down: boolean;
  /** the stream came back a moment ago: say so briefly */
  back: boolean;
  /** when the stream was last heard, ms; 0 = never */
  lastFrameAt: number;
  /** the director is restarting */
  restarting: boolean;
  /** sessions on an old plugin: how many, how many of them Reload all can reach, one line each, a reload in flight */
  stale: { count: number; reachable: number; lines: string[]; busy: boolean };
  /** the desktop app's new version, once it is ready to install; null otherwise */
  appUpdate: { version: string } | null;
  /** banner keys the owner closed */
  dismissed: ReadonlySet<string>;
  /** kinds a surface covers itself right now (the page's full "agentnet is not answering" state) */
  hide?: readonly BannerKind[];
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
export const staleHeadline = (n: number): string => `${n} ${n === 1 ? "session uses" : "sessions use"} the old agentnet plugin`;

/** The banners to show, in this order, at most one per kind. */
export function bannerList(i: BannerInputs): Banner[] {
  const out: Banner[] = [];
  if (i.down) {
    out.push({
      kind: "connection", key: "connection:lost", tone: "warn", dismissible: false,
      title: "No connection to the agentnet service",
      text: `${i.lastFrameAt ? `Lost at ${clock(i.lastFrameAt)}. ` : ""}What you see is as of the last update. It comes back by itself.`,
      action: { id: "retry", label: "Retry now" },
    });
  } else if (i.back) {
    out.push({ kind: "connection", key: "connection:back", tone: "ok", dismissible: false, title: "Connection is back" });
  }
  if (i.restarting) out.push({ kind: "restart", key: "restart", tone: "info", dismissible: false, title: "The director is restarting", text: "It writes its handoff, then starts again. Chats pick up when it is back." });
  if (i.stale.count > 0) {
    out.push({
      kind: "plugin", key: `plugin:${i.stale.count}`, tone: "warn", dismissible: true,
      title: staleHeadline(i.stale.count), details: i.stale.lines,
      ...(i.stale.reachable > 0 ? { action: { id: "reload" as const, label: i.stale.busy ? "Reloading" : "Reload all", busy: i.stale.busy } } : {}),
    });
  }
  if (i.appUpdate) {
    out.push({ kind: "update", key: `update:${i.appUpdate.version}`, tone: "info", dismissible: true, title: `agentnet ${i.appUpdate.version} is ready`, text: "It installs when you quit, or restart now.", action: { id: "restart-app", label: "Restart" } });
  }
  return out.filter((b) => !(b.dismissible && i.dismissed.has(b.key)) && !i.hide?.includes(b.kind));
}

/** The place the stack takes in the window; null when it shows nothing. */
export interface BannerBox { left: number; right: number; bottom: number }
/** How far down something at the top of the window moves so the stack does not cover it. 8 is the stack's own gap. */
export const bannerClearance = (box: BannerBox | null, el: { left: number; right: number; top: number }): number =>
  box && box.left < el.right && box.right > el.left ? Math.max(0, Math.ceil(box.bottom + 8 - el.top)) : 0;
