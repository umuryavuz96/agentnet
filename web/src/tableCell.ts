// The layout of a chat table's cell (design: Tables), made from the cell's rendered HTML. Pure.
// A cell that starts with pull request, issue or ticket chips puts them in a row of short refs, with the words after them
// (else the chip's own title) as plain text under the row. A cell that starts with a state chip keeps the chip first and
// puts the words after it on a muted line under it. Any other cell stays as it is.

const REF = '<a class="cx-chip cx-ref" [^>]*?data-ref="(?:jira|pr|issue)"[^>]*>[\\s\\S]*?</a>';
const GAP = "(?:\\s|·|,|\\||<br>)*";
const REFS = new RegExp(`^\\s*(?:${REF}${GAP})+`);
const TITLE = /<span class="cx-lt">([\s\S]*?)<\/span>/;
const STATE = /^\s*(<span class="cx-chip cx-(?:ok|warn|bad|info|skip)">(?:(?!<\/?span)[\s\S])*<\/span>)(?:\s|·|,|:|—|<br>)*/;

export function splitCell(html: string): string {
  const refs = REFS.exec(html);
  if (refs) {
    const chips = refs[0].match(new RegExp(REF, "g"))!;
    const rest = html.slice(refs[0].length).trim();
    const title = rest || chips.map((c) => TITLE.exec(c)?.[1]).find(Boolean);
    if (!title) return html;
    return `<div class="refs">${chips.map((c) => c.replace(TITLE, "")).join("")}</div><span class="ttl2">${title}</span>`;
  }
  const state = STATE.exec(html);
  if (!state) return html;
  const rest = html.slice(state[0].length).trim();
  return rest ? `${state[1]}<span class="sub">${rest}</span>` : html;
}
