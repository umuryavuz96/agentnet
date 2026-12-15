// What an adopt scan never reads: the one list. The service (src/net/adopt-safe.ts) and the Claude plugin hook (hooks/register.ts) import it.
// Pure, no imports: the plugin ships this folder alone.
/** File names that are never read, whatever the folder. Compared against the base name, case-insensitive. */
export const SCAN_DENY_NAMES: RegExp[] = [
  /^\.env(\..*)?$/i, /\.pem$/i, /\.key$/i, /\.p12$/i, /^id_rsa/i, /^id_ed25519/i, /\.kdbx$/i,
  /credentials/i, /secret/i, /token/i,
];
/** Folders (relative to home) that are never read. */
export const SCAN_DENY_DIRS = [".ssh", ".aws", ".gnupg", "Library/Keychains", ".config/gcloud"];
/** Files (relative to home) that are never read. */
export const SCAN_DENY_FILES = [".docker/config.json", ".npmrc", ".netrc"];
/** Both, relative to home: a path equal to one or under one is denied. */
export const SCAN_DENY_HOME = [...SCAN_DENY_DIRS, ...SCAN_DENY_FILES];
