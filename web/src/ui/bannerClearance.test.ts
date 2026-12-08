// G778: the plugin-reload banner drew over the prompt triage tip. The stack publishes its box; what sits under it moves down.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { arrivalOrder, bannerClearance, bannerDrop, restack, type BannerKind, type KeptBox } from "./banners";

const tip = { left: 90, right: 1822, top: 56 };
const read = (f: string) => readFileSync(join(import.meta.dir, "..", f), "utf8");

test("a banner over the tip: move down to 8 px under the stack", () => {
  expect(bannerClearance({ left: 660, right: 1260, bottom: 122 }, tip)).toBe(74);
});
test("no banner, a stack above, or a stack beside: no move", () => {
  expect(bannerClearance(null, tip)).toBe(0);
  expect(bannerClearance({ left: 660, right: 1260, bottom: 40 }, tip)).toBe(0);
  expect(bannerClearance({ left: 660, right: 1260, bottom: 122 }, { left: 1300, right: 1822, top: 56 })).toBe(0);
});
test("the stack publishes its box and the tip uses it, with no page between them", () => {
  expect(read("ui/BannerStack.vue")).toContain("bannerBox.value =");
  expect(read("components/TriageTip.vue")).toContain("bannerClearance(bannerBox.value");
  expect(read("pages/Agents.vue")).not.toContain("bannerBox");
});

// G801: a banner that comes after the tip is open must not move it. The later arrival takes the free place.
const kept = { left: 90, right: 1822, top: 56, bottom: 114 };

test("a late banner over the open tip drops to 8 px under it", () => {
  expect(bannerDrop(kept, { left: 660, right: 1260, top: 64, bottom: 122 })).toBe(58);
});
test("no tip, a banner above, beside or already under the tip: no drop", () => {
  const banner = { left: 660, right: 1260, top: 64, bottom: 122 };
  expect(bannerDrop(null, banner)).toBe(0);
  expect(bannerDrop({ ...kept, top: 130, bottom: 188 }, banner)).toBe(0);
  expect(bannerDrop({ ...kept, left: 1300 }, banner)).toBe(0);
  expect(bannerDrop(kept, { ...banner, top: 122, bottom: 180 })).toBe(0);
});
test("banners draw in arrival order: a new kind goes last, a new key of a shown kind keeps its place", () => {
  const b = (kind: BannerKind, key: string = kind) => ({ kind, key, tone: "info" as const, title: key, dismissible: true });
  const first = arrivalOrder([], [b("plugin", "plugin:2")]);
  const second = arrivalOrder(first, [b("connection"), b("plugin", "plugin:3")]);
  expect(second.map((x) => x.key)).toEqual(["plugin:3", "connection"]);
  expect(arrivalOrder(second, [b("connection")]).map((x) => x.key)).toEqual(["connection"]);
});
test("the open tip does not watch the stack; it publishes its box and the stack takes the free place", () => {
  const tip = read("components/TriageTip.vue"), stack = read("ui/BannerStack.vue");
  expect(tip).not.toMatch(/watch\([^)\n]*bannerBox/);
  expect(tip).toContain("keptBox.value =");
  expect(stack).toContain("dropBanner(keptBox.value");
  expect(stack).toContain('@enter="');
  expect(stack).toContain('@after-leave="');
  expect(stack).toContain("arrivalOrder(");
});
// G778 rework: on the first open the tip takes its place under the stack at once, never through it.
test("an opening tip has no margin-top transition; only a closing one glides back", () => {
  const css = read("components/TriageTip.vue").split("<style scoped>")[1];
  expect(css.match(/(?:^|\n)\.tt\{[^}]*?transition:([^;}]*)/)?.[1]).not.toContain("margin-top");
  expect(css).not.toMatch(/\.tt\.open\{[^}]*margin-top/);
  expect(css).not.toContain(".settled");
});

test("reduced motion: the closing tip has no transition either", () => {
  const css = read("components/TriageTip.vue").split("<style scoped>")[1];
  expect(css).toContain("@media (prefers-reduced-motion:reduce){.tt,.tt:not(.open){transition:none}}");
});

// G801 round 2: the margin a banner got for the tip must not outlive the tip, and a tip must not stay low under nothing.
// A fake stack: a flex column that starts at 64 with an 8 px gap, as BannerStack draws it.
function column(...heights: number[]) {
  const els = heights.map((h, i) => ({
    style: { marginTop: "" },
    getBoundingClientRect() {
      const top = els.slice(0, i).reduce((y, e, j) => y + (parseFloat(e.style.marginTop) || 0) + heights[j] + 8, 64) + (parseFloat(this.style.marginTop) || 0);
      return { left: 660, right: 1260, top, bottom: top + h };
    },
  }));
  return els;
}
const tops = (els: ReturnType<typeof column>) => els.map((e) => e.getBoundingClientRect().top);
// an open tip of 54 px: its own top is 56, `shift` is how far under a banner it opened
function openTip(shift: number) {
  let box: KeptBox;
  const rise = () => { box = { left: 90, right: 1822, top: 56, bottom: 110, rise }; };
  box = { left: 90, right: 1822, top: 56 + shift, bottom: 110 + shift, rise };
  return () => box;
}

test("the tip is gone: every banner goes back to its home place", () => {
  const els = column(54, 54);
  els[0].style.marginTop = "54px";
  restack(els, () => null);
  expect(els.map((e) => e.style.marginTop)).toEqual(["", ""]);
  expect(tops(els)).toEqual([64, 126]);
});
test("no banner is above a lowered tip any more: the tip rises to its own top", () => {
  const kept = openTip(74);
  restack([], kept);
  expect(kept().top).toBe(56);
});
test("the banner above goes: the tip rises and the banner under it stays 8 px under it", () => {
  const kept = openTip(74), els = column(58);
  els[0].style.marginTop = "132px";
  restack(els, kept);
  expect(kept().top).toBe(56);
  expect(tops(els)).toEqual([118]);
});
test("a banner still fits above the lowered tip: the tip stays", () => {
  const kept = openTip(74), els = column(54);
  restack(els, kept);
  expect(kept().top).toBe(130);
  expect(tops(els)).toEqual([64]);
});
test("the stack restacks when the tip lets go, and the tip holds its box until the close ends", () => {
  const tip = read("components/TriageTip.vue"), stack = read("ui/BannerStack.vue");
  expect(stack).toContain("watch(() => !keptBox.value");
  expect(stack).toContain("restack(");
  expect(tip).toContain('@transitionend.self="keep"');
  expect(tip).toContain("getAnimations()");
  // a page change: the old page fades after the unmount, so the box is free only when the tip is out of the DOM
  expect(tip).toContain("el?.isConnected");
});
