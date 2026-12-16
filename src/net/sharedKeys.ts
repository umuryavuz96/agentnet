import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../core/config";
import { readEnvFile } from "./channels";

export const sharedKeysFile = (root = ROOT) => join(root, "config", "agent-keys.env");
export const readSharedKeys = (root = ROOT): Record<string, string> => {
  const file = sharedKeysFile(root);
  if (!existsSync(file)) return {};
  const names = new Set([...readFileSync(file, "utf8").matchAll(/^\s*(?:export\s+)?([A-Za-z_]\w*)=/gm)].map((m) => m[1]!));
  return Object.fromEntries(Object.entries(readEnvFile(file)).filter(([k]) => names.has(k)));
};
export const varsWithShared = (file?: string | null, root = ROOT): Record<string, string> => ({
  ...readSharedKeys(root), ...(file && existsSync(file) ? readEnvFile(file) : {}),
});
