import { readFileSync } from "node:fs";
import { join } from "node:path";
/** The text of a repo file, by repo-relative path. */
export const read = (rel: string): string => readFileSync(join(import.meta.dir, "..", rel), "utf8");
