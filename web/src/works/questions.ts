// The questions of a chat as every Sidekick surface reads them (home tile, Questions page, switcher): one source, so the counts
// agree. The rule is homeQuestions (works/home.ts); this reads the stores it needs.
import { pendingChecks } from "../net";
import { isDirectorName } from "../director";
import { chats } from "../next/chat/questions";
import { homeQuestions, type HomeQuestion } from "./home";

export function chatQuestions(agent: string | null): HomeQuestion[] {
  if (!agent) return [];
  return homeQuestions({ agent, director: isDirectorName(agent), choices: chats[agent]?.questions.value ?? [], checks: pendingChecks.value });
}
