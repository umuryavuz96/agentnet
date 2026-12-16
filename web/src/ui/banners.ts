// The window's one banner stack: what the app tells you about itself, once, at the top of the window. Pure: the
// inputs go in, the ordered list comes out (the component draws it; useBanners.ts feeds it). One banner per kind.
// Kinds: connection (lost / back), restart (the director), plugin (sessions on an old agentnet plugin), update (the
// desktop app has a new version ready), setup (what the one-time step after an update changed, G891).

/** Is the director's row restarting? Its fresh run is past the handoff (the card says "Writing handoff" until then, and no banner stands over it), or its life is stopping or starting.
 *  The run comes from the stream (src/net/agentFresh.ts), so the banner ends with the run and never waits on a poll of this window. */
export const restartOn = (row: { life?: string; fresh?: { state: string } | null } | undefined): boolean => (!!row?.fresh && row.fresh.state !== "asking") || ["stopping", "starting"].includes(row?.life ?? "");

export type BannerKind = "connection" | "restart" | "plugin" | "update" | "setup" | "setup-move";
export type BannerTone = "warn" | "info" | "ok";
export type BannerAction = "retry" | "reload" | "restart-app" | "move-director" | "preview-setup-move";

export interface Banner {
  kind: BannerKind;
  /** changes when the banner means something new, so a dismissed one comes back (e.g. the next update version) */
  key: string;
  tone: BannerTone; icon?: "info";
  title: string;
  text?: string;
  /** the rows behind a count, shown on a click on the title */
  details?: string[];
  action?: { id: BannerAction; label: string; busy?: boolean };
  dismissible: boolean;
  /** a dismiss also tells the server, so the banner stays gone after a reload */
  dismissUrl?: string; dismissLabel?: string;
}
/** What the one-time step after the update changed (GET v1/panel/post-update). */
export interface PostUpdateNotice { changes: string[]; director: { dir: string; text: string; button: string } | null }

export interface BannerInputs {
  /** the live stream has dropped, for long enough to say so (useBanners.ts holds the grace) */
  down: boolean;
  /** the stream came back a moment ago: say so briefly */
  back: boolean;
  /** when the stream was last heard, ms; 0 = never */
  lastFrameAt: number;
  /** the director is restarting */
  restarting: boolean;
  /** seconds since the restart began: the banner shows them, no countdown */
  restartingFor?: number;
  /** sessions on an old plugin: how many, how many of them Reload all can reach, one line each, a reload in flight */
  stale: { count: number; reachable: number; lines: string[]; busy: boolean; words?: { label: string; busy: string; text?: string } };
  /** the desktop app's new version, once it is ready to install; null otherwise */
  appUpdate: { version: string } | null;
  /** the notice of the step after the update; null when there is none */
  postUpdate?: PostUpdateNotice | null; setupMove?: { title: string; text: string } | null;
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
  if (i.restarting) out.push({ kind: "restart", key: "restart", tone: "info", dismissible: false, title: "Starting the director", text: `${i.restartingFor != null ? `${i.restartingFor} s. ` : ""}Chats pick up when it is back.` });
  if (i.stale.count > 0) {
    const words = i.stale.words ?? { label: "Reload all", busy: "Reloading" };
    out.push({
      kind: "plugin", key: `plugin:${i.stale.count}`, tone: "warn", dismissible: true,
      title: staleHeadline(i.stale.count), details: i.stale.lines, ...(words.text ? { text: words.text } : {}),
      ...(i.stale.reachable > 0 ? { action: { id: "reload" as const, label: i.stale.busy ? words.busy : words.label, busy: i.stale.busy } } : {}),
    });
  }
  if (i.appUpdate) {
    out.push({ kind: "update", key: `update:${i.appUpdate.version}`, tone: "info", dismissible: true, title: `agentnet ${i.appUpdate.version} is ready`, text: "It installs when you quit, or restart now.", action: { id: "restart-app", label: "Restart" } });
  }
  if (i.postUpdate) {
    const n = i.postUpdate;
    out.push({ kind: "setup", key: `setup:${n.changes.length}:${n.director?.dir ?? ""}`, tone: "info", dismissible: true, dismissUrl: "v1/panel/post-update/dismiss",
      icon: "info", title: n.changes.length ? "The update changed your setup" : "The director runs outside its own folder", ...(n.director ? { text: n.director.text } : n.changes.length === 1 ? { text: n.changes[0] } : {}), ...(n.changes.length > 1 || (n.changes.length && n.director) ? { details: n.changes } : {}),
      ...(n.director ? { action: { id: "move-director" as const, label: n.director.button } } : {}) });
  }
  if (i.setupMove) out.push({ kind: "setup-move", key: "setup-move", tone: "info", icon: "info", dismissible: true, dismissLabel: "Not now", dismissUrl: "v1/panel/setup-move/dismiss", title: i.setupMove.title, text: i.setupMove.text, action: { id: "preview-setup-move", label: "Review" } });
  return out.filter((b) => !(b.dismissible && i.dismissed.has(b.key)) && !i.hide?.includes(b.kind));
}

/** The place the stack takes in the window; null when it shows nothing. */
export interface BannerBox { left: number; right: number; bottom: number }
/** How far down something at the top of the window moves so the stack does not cover it. 8 is the stack's own gap. */
export const bannerClearance = (box: BannerBox | null, el: { left: number; right: number; top: number }): number =>
  box && box.left < el.right && box.right > el.left ? Math.max(0, Math.ceil(box.bottom + 8 - el.top)) : 0;
/** What came first keeps its place: how far down a banner moves so it does not cover a box that was there before it. */
export const bannerDrop = (kept: (BannerBox & { top: number }) | null, banner: { left: number; right: number; top: number; bottom: number }): number =>
  kept && banner.bottom > kept.top ? bannerClearance(kept, banner) : 0;
/** The box an open note keeps. `rise` takes the note back to its own top and publishes the new box at once. */
export type KeptBox = BannerBox & { top: number; rise: () => void };
interface Placed { style: { marginTop: string }; getBoundingClientRect(): { left: number; right: number; top: number; bottom: number } }
/** Holds one banner off the kept box. It only adds margin. */
export function dropBanner(kept: KeptBox | null, el: Placed): void {
  const drop = bannerDrop(kept, el.getBoundingClientRect());
  if (drop) el.style.marginTop = `${(parseFloat(el.style.marginTop) || 0) + drop}px`;
}
/** Places the whole stack again, after a banner or the note left. A note with no banner above it rises first.
 *  A banner with a margin was put under the note, and so are the ones after it; they never count as above. */
export function restack(els: readonly Placed[], kept: () => KeptBox | null): void {
  const k = kept(), low = els.findIndex((el) => el.style.marginTop);
  if (k && !els.slice(0, low < 0 ? els.length : low).some((el) => el.getBoundingClientRect().bottom <= k.top)) k.rise();
  for (const el of els) el.style.marginTop = "";
  for (const el of els) dropBanner(kept(), el);
}
/** Draw order: shown kinds keep their order, a new one goes last, so it never pushes a shown banner. */
export const arrivalOrder = (shown: readonly Banner[], now: readonly Banner[]): Banner[] => {
  const at = (b: Banner) => { const i = shown.findIndex((s) => s.kind === b.kind); return i < 0 ? shown.length : i; };
  return [...now].sort((a, b) => at(a) - at(b));
};
