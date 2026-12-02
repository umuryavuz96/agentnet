// The reference an agent gets from the agentnet_chat_guide tool: the two public chat docs, read from disk, so the text
// lives in the repo once. Parts between `<!-- guide:skip -->` and `<!-- guide:end -->` are for people who work on the
// chat and are left out. The desktop bundle carries both files (desktop/scripts/bundle-server.sh).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kindsGuide } from "../core/chatKinds";

export const CHAT_GUIDE_FILES = ["docs/CHAT-UI-BLOCKS.md", "docs/CHAT-TEXT-MARKERS.md"];
const SKIP = /<!-- guide:skip -->[\s\S]*?<!-- guide:end -->\n?/g;

export const chatGuide = (root = join(import.meta.dir, "..", "..")): string =>
  [kindsGuide().trim(), ...CHAT_GUIDE_FILES.map((f) => readFileSync(join(root, f), "utf8").replace(SKIP, "").trim())].join("\n\n") + "\n";
