// The lists a connector's logo is read from are asked for once for the whole page, by the first tool call that shows one.
let asked = false;
export function askOnce(load: () => void): void { if (asked) return; asked = true; load(); }
