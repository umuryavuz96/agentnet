// G702: two spots on the Reviews page were cut at 1920. ui-check does not see them (parent clipping), so pin the rules that hold them whole.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const vue = readFileSync(new URL("./pages/Reviews.vue", import.meta.url), "utf8");

test("a Decided today row can shrink: grid with a shrinking middle column, the repo name gets the ellipsis", () => {
  expect(vue).toContain("grid-template-columns:13px minmax(0,1fr) auto auto");
  expect(vue).toContain(".rv-today .tm{grid-column:4;");
  expect(vue).toMatch(/\.rv-today \.rn\{[^}]*text-overflow:ellipsis/);
  expect(vue).toContain('<span class="rn">{{ t.repo }}</span>');
});

test("the head row is the base page's: Reviews has no head row of its own", () => {
  expect(vue).toContain("<BasePage");
  expect(vue).not.toContain("rv-top");
});

// G713: the folded rail put the version beside the dot, over the page content that starts at x=80.
test("the folded rail shows the version under the dot, inside the rail", () => {
  const side = readFileSync(new URL("./components/Sidebar.vue", import.meta.url), "utf8");
  expect(side).toMatch(/\.cdot\{display:flex;flex-direction:column;align-items:center;/);
  expect(side).toContain(".cver{font:500 10px/1 var(--mono);color:var(--muted);white-space:nowrap}");
  expect(side).not.toContain("left:calc(100% + 6px);top:50%");
});

// G713: the list was open with no review waiting while the chevron said closed.
test("the Decided today chevron, aria-expanded, list and click read one open state", () => {
  expect(vue).toContain("todayOpen = ref<boolean | null>(null)");
  expect(vue).toContain("todayShown = computed(() => todayOpen.value ?? !items.value.length)");
  expect(vue).toContain(`:aria-expanded="todayShown" @click="todayOpen = !todayShown"><Icon :name="todayShown ? 'chevron-down' : 'chevron-right'"`);
  expect(vue).toContain('<ul v-if="todayShown">');
});
