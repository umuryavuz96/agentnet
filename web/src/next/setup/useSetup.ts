// The checklist's state shared by the Agents page (which owns the modal) and the director card (which reopens it):
// whether it is open, and the server's view, asked again while it is open so rows turn green by themselves.
import { onBeforeUnmount, reactive, watch } from "vue";
import { api, toast } from "../../ui/api";
import { mergeRows, opensByItself, type RowId, type SetupRow, type SetupView } from "./setup";

export const setup = reactive({
  open: false,
  /** the server's view; rows are merged, so one the page has shown stays listed */
  view: null as SetupView | null,
  rows: [] as SetupRow[],
  /** a request for this row is on its way */
  sending: null as RowId | null,
  /** the last check did not answer */
  lost: false,
});
/** Closed by hand: it does not open by itself again until the page is loaded anew. */
let dismissed = false;

export async function check(): Promise<boolean> {
  try {
    const v = await api<SetupView | { available: false }>("v1/panel/setup");
    if (!("rows" in v)) { setup.lost = true; return false; } // another machine: the server says so with a 200
    setup.view = v; setup.rows = mergeRows(setup.rows, v.rows); setup.lost = false;
    return true;
  } catch { setup.lost = true; return false; }
}

/** Open the checklist. False where it cannot be used (another machine: the server answers `available: false`), so the caller shows the old sheet. */
export async function openSetup(): Promise<boolean> {
  if (!(await check())) return false;
  setup.open = true;
  return true;
}
export function closeSetup(byHand = false) { if (byHand) dismissed = true; setup.open = false; }

export async function installRow(id: RowId) {
  setup.sending = id;
  try { await api("v1/panel/setup/install", { method: "POST", body: { id } }); }
  catch (e) { toast((e as Error).message || "Could not start the install"); }
  finally { await check(); setup.sending = null; }
}

/** The owner of the modal: opens it by itself on a first run and keeps the rows fresh while it shows. */
export function useSetupPolling(rootLive: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined, gone = false;
  const next = () => {
    clearTimeout(timer);
    if (gone || !setup.open) return;
    timer = setTimeout(async () => { await check(); next(); }, setup.rows.some((r) => r.state === "installing") ? 1000 : 3000);
  };
  watch(() => [setup.open, setup.rows.some((r) => r.state === "installing")], next, { immediate: true });
  void check().then((ok) => { if (ok && !gone && !dismissed && opensByItself(setup.view, rootLive())) setup.open = true; });
  onBeforeUnmount(() => { gone = true; clearTimeout(timer); setup.open = false; });
}
