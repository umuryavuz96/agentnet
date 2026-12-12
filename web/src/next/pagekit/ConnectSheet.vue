<script setup lang="ts">
// "Connect" and "Sign in" of the Connections page: pick a service, sign in on its own page, come back. One size for every step, so
// nothing jumps. The service may give no client ID: then the owner makes one there and types it here. How the sign-in ended comes
// with the list (connectionsStore.ts), because the owner is on another tab at that moment.
import { computed, nextTick, reactive, ref, watch } from "vue";
import "./kit.css";
import type { Client, ConnectionView, Rights, SignInStart } from "../../../../src/net/connections/types";
import Icon from "../../ui/Icon.vue";
import { api } from "../../ui/api";
import Logo from "../chat/Logos/Logo.vue";
import AnButton from "../ui/AnButton.vue";
import Loading from "../ui/Loading.vue";
import Menu from "../ui/Menu.vue";
import Seg from "../ui/Seg.vue";
import Sheet from "./Sheet.vue";
import { freeName, isWeb, RIGHTS, sentence, statusOf, toolsText } from "./connections";
import { conn, loadConnections } from "./connectionsStore";

/** `repair`: the name of a connection to sign in to again; none starts a new one. */
const props = defineProps<{ open: boolean; repair?: string }>();
const emit = defineEmits<{ close: [] }>();

type Step = "form" | "start" | "client" | "browser" | "done";
const step = ref<Step>("form"), busy = ref(false), err = ref("");
const name = ref(""), picked = ref(""), rights = ref<Rights>("read");
const client = reactive({ id: "", secret: "" }), page = ref(""), returnTo = ref(""), address = ref(""), copied = ref(false);
const body = ref<HTMLElement | null>(null), pickBtn = ref<HTMLElement | null>(null), picking = ref(false);

const row = computed(() => conn.list.find((c) => c.name === name.value));
const service = computed(() => conn.services.find((s) => s.id === (step.value === "form" ? picked.value : row.value?.service ?? picked.value)));
const label = computed(() => service.value?.label ?? row.value?.service ?? "the service");
const title = computed(() => (step.value === "done" ? `${name.value} is connected` : step.value === "form" ? "Connect a service" : `Sign in to ${label.value}`));
const status = computed(() => (row.value ? statusOf(row.value) : null));
const items = computed(() => conn.services.map((s) => ({ label: s.label, tool: s.id, checked: s.id === picked.value, run: () => pick(s.id) })));
function pick(id: string) {
  picked.value = id;
  name.value = freeName({ id }, conn.list.map((c) => c.name));
}

const focusFirst = () => body.value?.querySelector<HTMLElement>("[data-first]")?.focus();
watch(() => props.open, async (open) => {
  Object.assign(client, { id: "", secret: "" }); // a typed secret does not outlive the sheet
  if (!open) return;
  busy.value = false; err.value = ""; address.value = ""; page.value = ""; rights.value = "read";
  if (props.repair) { name.value = props.repair; step.value = "start"; return void start(); }
  step.value = "form"; pick(conn.services[0]?.id ?? "");
  await nextTick(); focusFirst();
});

async function add() {
  if (busy.value) return;
  busy.value = true; err.value = "";
  try {
    await api("v1/panel/connections", { method: "POST", body: { service: picked.value, name: name.value.trim(), rights: rights.value } });
    name.value = name.value.trim();
    await loadConnections();
    step.value = "start";
  } catch (e) { err.value = sentence((e as Error).message); return; } finally { busy.value = false; }
  await start();
}
/** Ask for the sign-in page. `own`: the client ID that the owner made. */
async function start(own?: Client) {
  if (busy.value) return;
  busy.value = true; err.value = ""; address.value = "";
  const at = name.value;
  try {
    const r = await api<SignInStart>(`v1/panel/connections/${at}/sign-in`, { method: "POST", body: own ? { client: own } : {} });
    if (!props.open || at !== name.value) return;
    if ("needsClient" in r) { returnTo.value = r.returnTo; step.value = "client"; return; }
    if (!isWeb(r.url)) throw new Error("the sign-in page of the service has no web address");
    client.secret = "";
    page.value = r.url; returnTo.value = new URL(r.url).searchParams.get("redirect_uri") ?? returnTo.value;
    await loadConnections();
    if (row.value) row.value.signIn = null; // the end of the sign-in before this one
    step.value = "browser"; openPage();
  } catch (e) { if (at === name.value) err.value = sentence((e as Error).message); } finally { busy.value = false; }
}
const openPage = () => { window.open(page.value, "_blank", "noopener"); };
const sendClient = () => { const id = client.id.trim(), secret = client.secret.trim(); if (id) void start({ id, ...(secret ? { secret } : {}) }); };
function otherClient() { err.value = ""; Object.assign(client, { id: "", secret: "" }); step.value = "client"; }

/** The paste field: the address of the page that did not open on the other computer. */
async function finish() {
  if (busy.value || !address.value.trim()) return;
  busy.value = true; err.value = "";
  try {
    const r = await api<{ connection: ConnectionView }>("v1/panel/connections/finish", { method: "POST", body: { address: address.value.trim() } });
    await loadConnections(); name.value = r.connection.name; step.value = "done";
  } catch (e) { err.value = sentence((e as Error).message); } finally { busy.value = false; }
}
watch(() => (step.value === "browser" ? row.value?.signIn : null), (end) => {
  if (!end) return;
  if (end.ok) { err.value = ""; step.value = "done"; } else { err.value = sentence(end.reason ?? ""); step.value = "start"; }
});
const copy = () => navigator.clipboard.writeText(returnTo.value).then(() => { copied.value = true; setTimeout(() => { copied.value = false; }, 1500); }, () => {});
</script>

<template>
  <Sheet :open="open" :width="480" :height="492" :label="title" @close="emit('close')">
    <header class="head">
      <Logo v-if="step !== 'form' && service" :server="service.id" :size="22" />
      <h2 class="an-k-title">{{ title }}</h2>
      <button type="button" class="x" aria-label="Close" @click="emit('close')"><Icon name="x" :size="16" /></button>
    </header>

    <div ref="body" class="steps">
      <Transition name="cn-step" mode="out-in" @after-enter="focusFirst">
        <form v-if="step === 'form'" key="form" class="step" @submit.prevent="add">
          <div class="f">
            <span id="cn-service">Service</span>
            <button ref="pickBtn" type="button" class="an-k-field pick" data-first aria-haspopup="menu" :aria-expanded="picking" aria-labelledby="cn-service cn-picked" @click="picking = !picking">
              <Logo v-if="service" :server="service.id" :size="18" /><span id="cn-picked">{{ label }}</span><Icon name="chevron-down" :size="14" />
            </button>
            <Menu :open="picking" :items="items" :anchor="pickBtn" :width="440" label="Service" @close="picking = false" />
          </div>
          <div class="f">
            <label for="cn-name">Name</label>
            <input id="cn-name" v-model="name" class="an-k-field" type="text" maxlength="32" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="cn-name-hint" />
            <p id="cn-name-hint">Lowercase letters, digits and dashes. With two accounts, give each its own name.</p>
          </div>
          <div class="f">
            <span>Rights</span>
            <Seg v-model="rights" :items="RIGHTS" fill label="Rights" />
            <p>{{ rights === "read" ? "Agentnet asks the service for read access only." : "Agentnet asks the service for all its rights. Agents can then change and send things." }}</p>
          </div>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
          <div class="act"><AnButton @click="emit('close')">Cancel</AnButton><AnButton kind="primary" type="submit" :disabled="busy || !service || !name.trim()">Connect</AnButton></div>
        </form>

        <div v-else-if="step === 'start'" key="start" class="step">
          <div class="mid">
            <template v-if="err && !busy"><span class="stc bad">Not signed in</span><p class="big" role="alert">{{ err }}</p></template>
            <p v-else class="wait" role="status"><Loading inline />Asking {{ label }} for its sign-in page…</p>
          </div>
          <div class="act"><AnButton @click="emit('close')">Close</AnButton><AnButton kind="primary" data-first :disabled="busy" @click="start()">Try again</AnButton></div>
        </div>

        <form v-else-if="step === 'client'" key="client" class="step" autocomplete="off" @submit.prevent="sendClient">
          <p>{{ label }} needs a client ID that you make on its site. Choose the type for a desktop app, and give it this return address.</p>
          <div v-if="returnTo" class="ret"><code>{{ returnTo }}</code><button type="button" @click="copy">{{ copied ? "Copied" : "Copy" }}</button></div>
          <a v-if="service?.clientHelp" class="lnk" :href="service.clientHelp" target="_blank" rel="noopener noreferrer">Where do I get this?<Icon name="external-link" :size="13" /></a>
          <div class="f"><label for="cn-id">Client ID</label><input id="cn-id" v-model="client.id" class="an-k-field" data-first type="text" autocomplete="off" autocapitalize="off" spellcheck="false" /></div>
          <div class="f"><label for="cn-secret">Client secret, if it gave one</label><input id="cn-secret" v-model="client.secret" class="an-k-field" type="password" autocomplete="new-password" /></div>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
          <div class="act"><AnButton @click="emit('close')">Cancel</AnButton><AnButton kind="primary" type="submit" :disabled="busy || !client.id.trim()">Continue</AnButton></div>
        </form>

        <form v-else-if="step === 'browser'" key="browser" class="step" @submit.prevent="finish">
          <div class="mid">
            <p class="wait" role="status"><Loading inline />Waiting for you to agree on the page of {{ label }}</p>
            <AnButton kind="primary" icon="external-link" data-first @click="openPage">Open the page again</AnButton>
            <div class="two"><button type="button" class="lnk" :disabled="busy" @click="start()">Start again</button><button type="button" class="lnk" :disabled="busy" @click="otherClient">Use another client ID</button></div>
          </div>
          <div class="f">
            <label for="cn-address">Did you land on a page that does not open?</label>
            <div class="paste"><input id="cn-address" v-model="address" class="an-k-field" type="text" autocomplete="off" spellcheck="false" placeholder="Paste its address" aria-describedby="cn-address-hint" /><AnButton type="submit" :disabled="busy || !address.trim()">Finish</AnButton></div>
            <p id="cn-address-hint">That happens when you sign in from another computer.</p>
          </div>
          <p class="say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err }}</p>
        </form>

        <div v-else key="done" class="step">
          <div class="mid">
            <template v-if="row && status"><span class="stc" :class="status.tone">{{ status.word }}</span><p class="big">{{ toolsText(row) }}</p><p v-if="row.reason">{{ status.note }}</p></template>
          </div>
          <div class="act"><AnButton kind="primary" data-first @click="emit('close')">Done</AnButton></div>
        </div>
      </Transition>
    </div>
  </Sheet>
</template>

<style scoped>
.head{--an-r:var(--an-radius-sheet);--an-inset:20px;display:flex;align-items:center;gap:10px;flex:none;min-height:32px}
.head :deep(.letter){border-radius:var(--an-r-in)}
.head h2{flex:1;min-width:0;overflow-wrap:anywhere}
.x{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink-8);cursor:pointer}
.steps{flex:1;min-height:0;display:flex}
.step{flex:1;min-width:0;display:flex;flex-direction:column;gap:14px;margin:0}
.f{display:flex;flex-direction:column;gap:6px;min-width:0;font:var(--an-font-card-title)}
p{margin:0;font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere}
.pick{display:flex;align-items:center;gap:8px;cursor:pointer;text-align:left}
.pick>span:nth-last-child(2){flex:1}
.pick>.icon{color:var(--an-muted)}
/* a message keeps its two lines, so the buttons stay in their place */
.say{min-height:35px}
.say.bad{color:var(--an-bad)}
.act{display:flex;justify-content:flex-end;gap:8px;margin-top:auto}
.mid{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center}
.mid .big{font:var(--an-font-reading);color:var(--an-ink);max-width:38ch}
.wait{display:flex;align-items:center;gap:8px;color:var(--an-ink)}
.two{display:flex;gap:16px}
.lnk{display:inline-flex;align-items:center;gap:5px;align-self:flex-start;min-height:24px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-small);text-decoration:none;cursor:pointer}
.lnk:hover{text-decoration:underline}
.lnk:disabled{opacity:.5;pointer-events:none}
.ret{display:flex;align-items:center;gap:8px;min-height:36px;padding:0 4px 0 12px;border-radius:var(--an-radius-field);background:var(--an-ink-6);--an-r:var(--an-radius-field);--an-inset:4px}
.ret code{flex:1;min-width:0;font:var(--an-font-sx-mono);overflow-wrap:anywhere;user-select:all}
.ret button{height:28px;min-width:64px;padding:0 10px;border:0;border-radius:var(--an-r-in);background:var(--an-ink-8);font:var(--an-font-button-sm);cursor:pointer}
.paste{display:flex;gap:8px}
.paste .an-k-field{flex:1;width:auto;min-width:0}
.cn-step-enter-active,.cn-step-leave-active{transition:opacity var(--an-dur-page) var(--an-ease-page)}
.cn-step-enter-from,.cn-step-leave-to{opacity:0}
</style>
