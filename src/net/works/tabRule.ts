// The one rule for which tab the Sidekick panel draws: the web filters its tab row with it, and the server's answers to an agent
// name only the tabs that pass it. No import: both sides load this file.
/** A tab counted at 0 rows is not drawn; one with no figure is. */
export const drawn = (t: { rows?: number }): boolean => t.rows !== 0;
