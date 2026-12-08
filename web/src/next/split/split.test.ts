import { expect, test } from "bun:test";
import { SPLIT } from "../shell/layout";
import { DETAILS_ROOM, detailsDock, detailsMax, dragWidth, fullKey, fullOf, fullSlides, inspectorBesideSplit, keyWidth, leaves, paneWidth, splitMode, splitRoom } from "./split";

const beside = { beside: true };

test("modes at 800, 801 and 1600 of room", () => {
  expect(splitMode(null, true, 1600)).toBe("page");
  expect(splitMode(beside, true, 800)).toBe("pane");
  expect(splitMode(beside, true, 801)).toBe("both");
  expect(splitMode(beside, true, 1600)).toBe("both");
});
test("a chat that is not beside, or off the Agents page, covers the page", () => {
  expect(splitMode({ beside: false }, true, 1600)).toBe("pane");
  expect(splitMode(beside, false, 1600)).toBe("pane");
});
test("the room leaves out the icons' zone", () => {
  expect(splitRoom(1596, false, false)).toBe(1596);
  expect(splitRoom(980, true, true)).toBe(904); // 1000 wide splits, as the Mac app does
  expect(splitRoom(780, true, true)).toBe(704); // 800 wide covers
  expect(splitRoom(1900, true, false)).toBe(1836);
});
test("drag clamps at 440 and at min(1200, room - 360)", () => {
  expect(dragWidth(640, 1259, 1900, 1596)).toBe(SPLIT.min);
  expect(dragWidth(640, 1259, 0, 1596)).toBe(1200);
  expect(dragWidth(640, 500, 0, 1000)).toBe(639);
});
test("the page keeps 360 after the divider", () => {
  expect(paneWidth(640, 801)).toBe(440);
  expect(paneWidth(640, 904)).toBe(543);
  expect(paneWidth(640, 1596)).toBe(640);
});
test("keys move 16, Home resets to 640", () => {
  expect(keyWidth("ArrowLeft", 640, 1596)).toBe(656);
  expect(keyWidth("ArrowRight", 640, 1596)).toBe(624);
  expect(keyWidth("ArrowRight", 440, 1596)).toBe(440);
  expect(keyWidth("Home", 900, 1596)).toBe(640);
  expect(keyWidth("Tab", 640, 1596)).toBeNull();
});
test("a pane that goes stays for its way out: the chat beside a page, and a docked panel", () => {
  const at = (mode: "page" | "both" | "pane", details: string | null = null, docked = true) => ({ mode, details, docked });
  expect(leaves(at("both"), at("page"))).toEqual({ pane: true, panel: false });
  expect(leaves(at("both", "a"), at("both"))).toEqual({ pane: false, panel: true });
  expect(leaves(at("page", "a"), at("page"))).toEqual({ pane: false, panel: true });
  // a chat that closes with its panel: both go, on the one clock
  expect(leaves(at("both", "a"), at("page"))).toEqual({ pane: true, panel: true });
});
test("what comes in, changes in place or covers the page is at once", () => {
  const at = (mode: "page" | "both" | "pane", details: string | null = null, docked = true) => ({ mode, details, docked });
  const none = { pane: false, panel: false };
  expect(leaves(at("page"), at("both"))).toEqual(none); // the pane comes in by itself (split.css)
  expect(leaves(at("page"), at("page", "a"))).toEqual(none);
  expect(leaves(at("both", "a"), at("both", "b"))).toEqual(none); // another agent in the panel
  expect(leaves(at("pane"), at("page"))).toEqual(none); expect(leaves(at("both"), at("pane"))).toEqual(none);
  // a panel that floats over the page (no room to dock) has its own motion
  expect(leaves(at("page", "a", false), at("page", null, false))).toEqual(none);
  expect(leaves(at("page", "a"), at("page", null, false))).toEqual(none);
});
test("the inspector stays beside a split only when both still fit (AccountScreen.swift:33)", () => {
  expect(inspectorBesideSplit(1596, 1596)).toBe(true); // 1920 wide
  expect(inspectorBesideSplit(1157, 1157)).toBe(true); // 801 of split room is left
  expect(inspectorBesideSplit(1156, 1156)).toBe(false);
  expect(inspectorBesideSplit(1116, 1116)).toBe(false); // 1440 wide: no room for both
  expect(inspectorBesideSplit(915, 915)).toBe(false);
});
test("a chat is full or beside only where both fit (owner 9858)", () => {
  expect(fullOf(beside, true, 1600)).toBe(false); expect(fullOf({ beside: false }, true, 1600)).toBe(true);
  expect(fullOf({ beside: false }, true, 800)).toBeUndefined(); expect(fullOf(beside, false, 1600)).toBeUndefined();
  expect(fullOf(null, true, 1600)).toBeUndefined();
});
test("only a switch between full and beside slides, not a window that got narrow", () => {
  expect(fullSlides(false, true)).toBe(true); expect(fullSlides(true, false)).toBe(true);
  expect(fullSlides(true, true)).toBe(false); expect(fullSlides(false, undefined)).toBe(false); expect(fullSlides(undefined, true)).toBe(false);
});
test("⌘⇧F switches full chat, Esc only leaves it", () => {
  const k = (key: string, code: string, mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>> = {}) =>
    ({ key, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });
  const cmdShiftF = k("f", "KeyF", { metaKey: true, shiftKey: true });
  expect(fullKey(cmdShiftF, false)).toBe(true); expect(fullKey(cmdShiftF, true)).toBe(true);
  expect(fullKey(k("Escape", "Escape"), true)).toBe(true); expect(fullKey(k("Escape", "Escape"), false)).toBe(false);
  expect(fullKey(k("f", "KeyF", { metaKey: true }), false)).toBe(false); // the browser's find
  expect(fullKey(k("f", "KeyF", { metaKey: true, ctrlKey: true }), false)).toBe(false); // macOS full screen
});
test("the details panel docks where the page keeps 360, and beside a chat only where all three fit", () => {
  expect(detailsDock(812, false)).toBe(true); expect(detailsDock(811, false)).toBe(false);
  expect(detailsDock(1253, true)).toBe(true); expect(detailsDock(1252, true)).toBe(false);
  expect(detailsDock(1832, true)).toBe(true); // 1920 wide, icons folded
});
test("a docked panel dragged wide still leaves the page and the chat their minimum", () => {
  expect(detailsMax(812, false)).toBe(440);
  expect(detailsMax(1253, true)).toBe(440);
  const room = 1832, widest = detailsMax(room, true);
  expect(paneWidth(640, room - widest - (DETAILS_ROOM - 440))).toBe(440);
  expect(detailsDock(room - widest + 440, true)).toBe(true);
});
test("a deep link's pane stands at rest: it has no starting style and no cover fade, a later one keeps both", async () => {
  const read = (f: string) => Bun.file(new URL(f, import.meta.url)).text();
  const css = await read("./split.css"), dock = await read("../../components/ChatDock.vue");
  const entries = css.match(/@starting-style\{[^{]*\{/g)!;
  expect(entries).toHaveLength(2);
  for (const rule of entries) expect(rule).toContain(".an-slot:not([data-still])");
  expect(dock).toContain("const still = ref(!!props.agent)");
  expect(dock).toContain(':data-still="still || undefined"');
  expect(dock).toContain("> .cd-pane:not([data-still]){animation:cd-cover");
});
test("a deep link's details panel stands at rest too, and a panel that opens later slides (G759)", async () => {
  const dock = await Bun.file(new URL("../../components/ChatDock.vue", import.meta.url)).text();
  expect(dock).toContain("const stillPanel = ref(!!(props.details || route.value.query.agent || route.value.query.team))");
  expect(dock).toContain(':data-still="stillPanel || undefined"');
  expect(dock).toContain("watch([held, () => props.details], ([h, d], [was]) => { if (!d || (was && !h)) stillPanel.value = false; });");
});
