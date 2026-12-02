// The default address of the server, typed once in defaults.json. No side effects, so code that must not load the data
// folder's env file (the update code, the CLI help) can import it. config.ts re-exports it; the desktop app reads the JSON.
import defaults from "./defaults.json";
export const DEFAULT_PORT: number = defaults.port, DEFAULT_HOST: string = defaults.host;
