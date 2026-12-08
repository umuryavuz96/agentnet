// AGENT-955: the banner and the list head move only for a change on the frame already drawn, never on a first draw or a change of frame.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = readFileSync(join(import.meta.dir, "views/PictureFrame.vue"), "utf8");

test("the column animates only when the same frame loads again", () => {
  expect(src).toContain("moves.value = f.value?.picture.id === r.picture.id; f.value = r;");
  expect(src.match(/f\.value = r\b/g)).toHaveLength(1); // every answer goes through the one setter
  expect(src).toContain(`<TransitionGroup :name="moves ? 'pf-mv' : 'pf-now'" :css="moves" tag="div" class="pf-col">`);
});

// The head slides up into the banner's place. A banner that fades out there draws its text over the head's text.
test("the leaving banner is not drawn: no fade over the list head", () => {
  expect(src).toContain(".pf-mv-leave-active{display:none}");
  expect(src).not.toContain(".pf-mv-leave-to");
});
