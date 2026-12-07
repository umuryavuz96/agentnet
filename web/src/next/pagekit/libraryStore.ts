// The Library's data, shared: the page and the "$" picker read one copy. GET v1/panel/library.
import { reactive } from "vue";
import { api } from "../../ui/api";
import type { LibraryData } from "./library";

export const lib = reactive<{ data: LibraryData | null; err: string; loading: boolean }>({ data: null, err: "", loading: false });
export async function loadLibrary() {
  lib.loading = !lib.data;
  try { lib.data = await api<LibraryData>("v1/panel/library"); lib.err = ""; } catch (e) { lib.err = (e as Error).message; } finally { lib.loading = false; }
}
