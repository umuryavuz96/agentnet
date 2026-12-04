// Loads every view: each `<id>.view.ts` beside this file registers itself, so a new view is one new file and no edit here.
import.meta.glob("./*.view.ts", { eager: true });
export { tabsFor, viewOf, type Tab, type ViewDef, type ViewProps, type ViewSay } from "./registry";
