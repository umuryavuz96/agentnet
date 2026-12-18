// A service's version text as the pages show it: a release is its number; a dev build ("0.8.23-dev+0d28de2a", src/core/config.ts
// versionText) is the number, a "dev" mark and its commit. Pure.
export interface VerParts { num: string; dev: boolean; commit: string | null }
export function verParts(ver: string | undefined | null): VerParts | null {
  if (!ver) return null;
  const m = /^(.*?)-dev(?:\+([0-9a-f]+))?$/.exec(ver);
  return m ? { num: m[1]!, dev: true, commit: m[2] ?? null } : { num: ver, dev: false, commit: null };
}
