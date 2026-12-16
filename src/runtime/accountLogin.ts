// The normal sign-in of an account, for code outside src/runtime (no provider name there). One source: claudeLogin.ts.
import { bin } from "./claudeStart";
import { CONFIG_DIR_ENV } from "./claudeEnv";
import { loginDir, serviceEnv } from "./claudeLogin";
export * from "./claudeLogin";
/** The CLI's own sign-in command for an account folder (its env: loginEnv). */
export const loginArgv = (env: Record<string, string | undefined> = process.env): string[] => [bin(env), "auth", "login", "--claudeai"];
/** The command that says if an account is signed in, for the owner to run. */
export const loginStatusCommand = (account: string): string => `${CONFIG_DIR_ENV}='${loginDir(account).replaceAll("'", "'\\''")}' claude auth status`;
/** Only the variable that names the default account's sign-in folder; {} without one. Load src/runtime/index.ts first: it names the account folders. */
export const serviceLogin = (): Record<string, string> => { const dir = serviceEnv()[CONFIG_DIR_ENV]; return dir ? { [CONFIG_DIR_ENV]: dir } : {}; };
