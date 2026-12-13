<script setup lang="ts">
// Connect a repo: pick or type the folder of a git repo. The server refuses the home folder and any folder that is not a repo, with a plain
// sentence that shows here. A connected repo is a repo team on the map; its job agents run in their own worktrees (docs/director.md).
import { onMounted, ref } from "vue";
import AnButton from "../ui/AnButton.vue";
import { api } from "../../ui/api";
import { toHash } from "../../router";

const props = defineProps<{ mac?: boolean }>();
const emit = defineEmits<{ changed: [] }>();
interface Repo { id: string; path: string; name: string; team: string }
const found = ref(0), repos = ref<Repo[]>([]), path = ref(""), busy = ref(false), err = ref(""), picking = ref(false);
async function load() { try { repos.value = (await api<{ repos: Repo[] }>("v1/panel/repos")).repos; } catch { /* the next open asks again */ } }
/** Agent files the connected repos already have; the Brains page lets the user accept them as brains. */
async function look() { try { found.value = (await api<{ proposals: { exists: boolean }[] }>("v1/panel/brains/scan")).proposals.filter((p) => !p.exists).length; } catch { found.value = 0; } }
async function connect() {
  if (!path.value.trim()) { err.value = "Pick the folder of a git repo."; return; }
  busy.value = true; err.value = "";
  try { await api("v1/panel/repos", { method: "POST", body: { path: path.value } }); path.value = ""; await load(); emit("changed"); await look(); }
  catch (e) { err.value = (e as Error).message || "Could not connect this folder."; }
  finally { busy.value = false; }
}
async function remove(id: string) {
  try { await api("v1/panel/repos", { method: "POST", body: { remove: id } }); await load(); emit("changed"); } catch (e) { err.value = (e as Error).message; }
}
async function pick() {
  picking.value = true; err.value = "";
  try { const r = await api<{ dir: string | null }>("v1/panel/director/pick-folder", { method: "POST", body: {} }); if (r.dir) path.value = r.dir; }
  catch (e) { err.value = (e as Error).message; }
  finally { picking.value = false; }
}
onMounted(load);
defineExpose({ load, props });
</script>

<template>
  <div class="rc">
    <label class="field">
      <span>Connect a git repo</span>
      <span class="line">
        <input v-model="path" type="text" spellcheck="false" autocomplete="off" placeholder="/Users/you/projects/my-repo" @keydown.enter.prevent="connect">
        <AnButton v-if="mac" icon="folder-open" :disabled="picking || busy" @click="pick">Choose</AnButton>
        <AnButton kind="primary" :disabled="busy" @click="connect">Connect</AnButton>
      </span>
    </label>
    <p v-if="err" class="bad" role="alert">{{ err }}</p>
    <p v-if="found" class="hint" role="status">{{ found }} agent {{ found === 1 ? "file" : "files" }} found in your repos. <a :href="toHash({ page: 'agents', query: { tab: 'identities' } })">Review them as brains</a></p>
    <ul v-if="repos.length" class="list" aria-label="Connected repos">
      <li v-for="r in repos" :key="r.id"><b>{{ r.name }}</b><code :title="r.path">{{ r.path }}</code><button type="button" class="rm" :aria-label="`Disconnect ${r.name}`" @click="remove(r.id)">Disconnect</button></li>
    </ul>
    <small v-else>No repo yet. A repo shows on the map as a team. Its agents work in their own git worktrees.</small>
  </div>
</template>

<style scoped>
.rc{display:flex;flex-direction:column;gap:8px;min-height:0}
.field{display:flex;flex-direction:column;gap:6px;font:var(--an-font-button-sm)}
.line{display:flex;gap:8px}
input{flex:1;min-width:0;height:36px;padding:0 12px;border:0;border-radius:var(--an-radius-field);background:var(--an-bg);box-shadow:inset 0 0 0 .75px var(--an-ink-14);color:var(--an-ink);font:var(--an-font-cell-mono)}
small{font:var(--an-font-small);color:var(--an-muted)}
.hint{margin:0;font:var(--an-font-small);color:var(--an-muted)}.hint a{color:var(--an-ink)}
.bad{margin:0;font:var(--an-font-small);color:var(--an-bad);overflow-wrap:anywhere}
.list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;overflow-y:auto}
.list li{display:flex;align-items:center;gap:10px;min-width:0;font:var(--an-font-small)}
.list code{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted);font:var(--an-font-cell-mono)}
.rm{border:0;background:none;padding:0;font:var(--an-font-small);color:var(--an-muted);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
</style>
