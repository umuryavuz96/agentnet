<script setup lang="ts">
// The connect window of a server need (needConnect.ts), mounted once in each app: the web app and a chat's own window. It is the
// Connections page's window (ConnectSheet.vue), not a copy. After a good sign-in the agent's type gets the connection; the done step
// says so and offers Restart while the agent runs.
import { computed, reactive, ref, watch } from "vue";
import type { Moved } from "./needConnect";
import AnButton from "../ui/AnButton.vue";
import ConnectSheet from "./ConnectSheet.vue";
import type { Intent } from "./connections";
import { conn, loadConnections } from "./connectionsStore";
import { connectionOf, giveMove, givenAt, givenKey, givenLine, intentOf, needConnect } from "./needConnect";
import { directorState } from "../../director";
import { restartAgent } from "../agents/actions";
import { api } from "../../ui/api";

const open = ref(false), intent = ref<Intent | null>(null);
const give = reactive({ state: "" as "" | "busy" | "ok" | "bad", text: "" });
const need = computed(() => needConnect.need), agent = computed(() => needConnect.agent);
/** The rows are keyed by id (`name#gen`): the live one of that name. */
const live = computed(() => Object.values(directorState.agents).some((a) => a.name === agent.value && a.life === "live"));

watch(() => needConnect.n, async () => {
  const c = need.value?.connect; if (!c) return;
  Object.assign(give, { state: "", text: "" });
  if (!conn.loaded) await loadConnections();
  intent.value = intentOf(c, conn.list); open.value = true;
});
async function connected(service: string) {
  const n = need.value, c = n?.connect; if (!n || !c || give.state) return;
  give.state = "busy";
  try {
    await loadConnections();
    const name = connectionOf(service, conn.list); if (!name) throw new Error("The connection is not in the list");
    await giveMove(c, name, (p) => api(p), (p, body) => api<Moved>(p, { method: "PUT", body }));
    givenAt[givenKey(c, n.what)] = Date.now();
    Object.assign(give, { state: "ok", text: givenLine(agent.value, c.label, live.value, c.agent ? undefined : c.type) });
  } catch (e) { Object.assign(give, { state: "bad", text: (e as Error).message }); }
}
function restart() { const a = agent.value; open.value = false; void restartAgent(a); }
</script>

<template>
  <ConnectSheet :open="open" :intent="intent" @close="open = false" @connected="connected">
    <template #done>
      <p v-if="give.state === 'busy'" class="gv" role="status">{{ agent }} gets it…</p>
      <p v-else-if="give.text" class="gv" :class="{ bad: give.state === 'bad' }" :role="give.state === 'bad' ? 'alert' : 'status'">{{ give.text }}</p>
      <AnButton v-if="give.state === 'ok' && live" kind="danger" @click="restart">Restart {{ agent }}</AnButton>
    </template>
  </ConnectSheet>
</template>

<style scoped>
.gv{margin:0;max-width:38ch;font:var(--an-font-small);color:var(--an-ink);overflow-wrap:anywhere}
.gv.bad{color:var(--an-bad)}
</style>
