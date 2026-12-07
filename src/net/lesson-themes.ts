// Lesson themes and the project-specific flag (docs/internal/SPEC-brain-evals.md 15.4, 15.6). Used by propose_lesson
// (src/net/proposals.ts) and by the lesson migration (scripts/evals/migrate-lessons.ts). Keyword rules only, no model call.

/** The default theme list; a brain's frontmatter `themes:` overrides it. */
export const DEFAULT_THEMES = ["proof", "layout", "scope", "numbers", "process", "tooling", "communication", "other"];
export const THEMES: [string, RegExp][] = [
  ["proof", /\b(proof|screenshot|evidence|quote|"?0 failures"?|PASS line|not tested|verified?|re-?run)\b/i],
  ["layout", /\b(ui-check|layout|1920|390|scroll|shots?|viewport|cut[- ]?off|overflow)\b/i],
  ["numbers", /\b(numbers?|measured|figures?|sum|count|total|percent|USD)\b/i],
  ["scope", /\b(scope|exactly|only what|extra|brief|acceptance criteria|restate)\b/i],
  ["process", /\b(plan|step|status|report|commit|despawn|checkpoint|close)\b/i],
  ["tooling", /\b(test|build|typecheck|lint|install|restart|server|port)\b/i],
  ["communication", /\b(ask|question|send|message|reply|options?)\b/i],
];
export const themeOf = (t: string) => THEMES.find(([, re]) => re.test(t))?.[0] ?? "other";
/** A lesson that names a project, a file path, a file name or a version string is project specific: it stays out of the brain text. */
export function projectSpecific(t: string, projects: string[]) {
  return /\b(3d office|fault \d+|desk-facing)\b/i.test(t) || projects.some((p) => p.length > 3 && new RegExp(`\\b${p.replace(/[^a-z0-9]+/gi, "[ -]?")}\\b`, "i").test(t)) || /\b[\w.-]+\/[\w./-]+|\b[\w-]+\.(ts|vue|js|css|md|json|sh|py)\b/.test(t) || /\bv\d+\.\d+(\.\d+)?\b/i.test(t);
}
