// Where the page runs, read live: the desktop app or a browser, and the shown server (ui/update.ts Where).
import { computed } from "vue";
import { bridge } from "../next/desktop";
import { remoteServer, servers } from "../next/shell/servers";
import type { Where } from "./update";

export const where = computed((): Where => ({ app: !!bridge()?.update, remote: remoteServer(servers.state)?.name ?? null, appVersion: servers.state?.appVersion ?? null }));
