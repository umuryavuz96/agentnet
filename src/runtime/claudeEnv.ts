// The name of the environment variable that tells Claude Code where its config folder is. A leaf file: it imports nothing, so any caller may take it.
export const CONFIG_DIR_ENV = "CLAUDE_CONFIG_DIR";
/** Claude Code's folder for its login (keychain item name), when it is not CLAUDE_CONFIG_DIR: an agent on a normal sign-in borrows its account's login. */
export const SECURE_STORAGE_ENV = "CLAUDE_SECURESTORAGE_CONFIG_DIR";
