// Tests only: stand-ins for the address bar and the document, for modules that read the page as they load. Import it before them.
const g = globalThis as unknown as Record<string, unknown>;
g.location ??= new URL("http://page.test/");
g.document ??= { hidden: false, hasFocus: () => false, addEventListener() {}, removeEventListener() {}, createElement: () => ({ setAttribute() {}, style: {} }), documentElement: { dataset: {} } };
