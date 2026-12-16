import { ref } from "vue";
import { api } from "./api";
export interface MoveItem { id: string; kind: string; name: string; canMove: boolean; why?: string; keys?: string[] }
export interface MovePreview { id: string; items: MoveItem[]; undo: boolean; intro: string; counts: Record<string, number> | null }
export const moveOpen = ref(false), movePreview = ref<MovePreview | null>(null), moveError = ref(""), moveBusy = ref(false), moveSelected = ref<string[]>([]), moveOffer = ref<{ title: string; text: string } | null>(null), moveKept = ref<string[]>([]), moveBackup = ref<string | undefined>();
export async function refreshMoveOffer() { try { const r = await api<{ offer: boolean; title: string; text: string }>("v1/panel/setup-move/offer"); moveOffer.value = r.offer ? { title: r.title, text: r.text } : null; } catch { moveOffer.value = null; } }
async function readMove(keep: boolean) {
  moveError.value = ""; if (!keep) movePreview.value = null;
  try { const p = await api<MovePreview>("v1/panel/setup-move/preview"); movePreview.value = p; moveSelected.value = p.items.filter((i) => i.canMove).map((i) => i.id); }
  catch (e) { moveError.value = (e as Error).message; }
}
export async function openMove() { moveOpen.value = true; moveKept.value = []; moveBackup.value = undefined; await readMove(false); }
export async function applyMove() {
  if (!movePreview.value || moveBusy.value) return; moveBusy.value = true; moveError.value = ""; moveKept.value = []; moveBackup.value = undefined;
  try { await api("v1/panel/setup-move/apply", { body: { id: movePreview.value.id, items: moveSelected.value } }); await readMove(true); await refreshMoveOffer(); }
  catch (e) { moveError.value = (e as Error).message; } finally { moveBusy.value = false; }
}
export async function undoMove() {
  if (moveBusy.value) return; moveBusy.value = true; moveError.value = "";
  try { const r = await api<{ kept: string[]; backup?: string }>("v1/panel/setup-move/undo", { body: {} }); await readMove(true); moveKept.value = r.kept; moveBackup.value = r.backup; await refreshMoveOffer(); }
  catch (e) { moveError.value = (e as Error).message; } finally { moveBusy.value = false; }
}
