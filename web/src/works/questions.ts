// The questions of a chat as every Sidekick surface reads them (home tile, Questions page, switcher): one source, so the counts
// agree. The rule is homeQuestions (works/home.ts); this reads the stores it needs.
import { pendingChecks } from "../net";
import { isDirectorName } from "../director";
import { chats } from "../next/chat/questions";
import { homeQuestions, type HomeQuestion } from "./home";

export function chatQuestions(agent: string | null): HomeQuestion[] {
  // no agent: every chat's own questions that are loaded, and every agent's owner checks
  if (!agent) return [
    ...Object.entries(chats).flatMap(([a, c]) => homeQuestions({ agent: a, director: false, choices: c.questions.value, checks: [] }).filter((q) => q.kind === "choice")),
    ...homeQuestions({ agent: "", director: true, choices: [], checks: pendingChecks.value }),
  ];
  return homeQuestions({ agent, director: isDirectorName(agent), choices: chats[agent]?.questions.value ?? [], checks: pendingChecks.value });
}
