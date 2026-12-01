// Live-row text helpers that need net.ts (it opens streams on import, so keep pure logic in doing.ts).
import { humanDoing, type AgentRow } from "../net";
import { readableDoing } from "./doing";
export const doingLine = (a: Pick<AgentRow, "doing" | "reported">): string =>
  readableDoing(humanDoing(a.doing ?? a.reported?.doing ?? null) ?? "");
