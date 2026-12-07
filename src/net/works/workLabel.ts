// The one id a work shows: its goal G<n>, else W<n>. The server's answers, the Works row and the Sidekick title all use it.
// No import: both sides load this file.
export const workLabel = (w: { id: number; goalId?: number | null }): string => (w.goalId ? `G${w.goalId}` : `W${w.id}`);
