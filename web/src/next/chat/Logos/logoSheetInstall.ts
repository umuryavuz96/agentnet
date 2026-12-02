// Adds the logo sheet (logoSheet.ts) to the page once. Imported by every surface that shows a `.cx-logo`.
import { logoRules } from "./logoSheet";

const FILES = import.meta.glob<string>("./*.svg", { query: "?url", import: "default", eager: true });
if (typeof document !== "undefined" && !document.getElementById("cx-logos")) {
  const sheet = document.createElement("style");
  sheet.id = "cx-logos"; sheet.textContent = logoRules(FILES);
  document.head.append(sheet);
}
