// Marking a picture that has no node tree (docs/plans/sidekick-plan.md 3.1): one light model call looks at the picture and answers
// rectangles on a 0 to 1000 grid with a kind and a short name; code snaps each side to the nearest strong edge and drops boxes that
// overlap by more than half. The answer is approximate and drawn as such. Tokens go to the one ledger (lightModel.ts).
import { readFileSync } from "node:fs";
import { askLight } from "../lightModel";
import { parseScreen, parseVision, snapRect, type Marked } from "./boxes";
import { decodePng, grayOf } from "./png";

export const VISION_SYSTEM = `You mark the interface elements on a screenshot of an app or web page.
Read the picture file you are given. Answer only JSON, no prose: {"screen": "", "boxes": [{"x": 0, "y": 0, "w": 0, "h": 0, "kind": "text", "name": "", "confidence": 0.0}]}.
Coordinates are on a 0 to 1000 grid of the picture's width and height (x, y the top left corner).
kind is one of text, button, field, image, group. name is a short label (the visible text, or what the element is), at most 6 words.
screen says what this screen shows and in what state, in plain words, at most 8 words.
One box per text line or text block, button, input field, image or icon, and card or list row (group). Leave out the status bar and the system keyboard.
confidence is 0 to 1: how sure you are this is one element. At most 60 boxes.`;

/** The boxes of one picture file, snapped to its edges; null when the model call failed. */
export async function markPicture(file: string, workId?: number): Promise<Marked | null> {
  const bytes = readFileSync(file), raster = decodePng(bytes);
  if (!raster) return null;
  const a = await askLight({ feature: "works-vision", system: VISION_SYSTEM, input: "Mark the elements of this picture.", image: file, workId });
  if (!a) return null;
  const gray = grayOf(raster);
  const boxes = parseVision(a.text, { w: raster.w, h: raster.h }).map((b) => ({ ...b, ...snapRect(gray, raster.w, raster.h, b) }));
  return Object.assign(boxes, { screen: parseScreen(a.text) });
}
