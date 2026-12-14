<script setup lang="ts">
// The built-in services of Connections.vue, one section for each (bots.ts): a row for each connection, the agents linked to it as chips
// (x unlinks one), a picker that links a live agent, and the sheet that adds one account with its key and default chat. Nothing here names
// a product: the title, the noun and the logo come from the service's entry. The key is typed into one field, sent once and cleared.
import { computed, reactive, ref } from "vue";
import { net } from "../../net";
import { toast } from "../../ui/api";
import Icon from "../../ui/Icon.vue";
import Logo from "../chat/Logos/Logo.vue";
import AnButton from "../ui/AnButton.vue";
import Menu from "../ui/Menu.vue";
import Confirm from "./Confirm.vue";
import Sheet from "./Sheet.vue";
import { logoOf } from "./catalogStore";
import { conn, loadConnections } from "./connectionsStore";
import { botName, builtinServices, connectionsOf, noun, pickable, plural } from "./bots";
import { addBot, setAgents } from "./botsApi";
import { api } from "../../ui/api";
import { sentence, statusOf, toolsText } from "./connections";
import type { ConnectionView, ServiceView } from "../../../../src/net/connections/types";

const sections = computed(() => builtinServices(conn.services).map((s) => ({ s, rows: connectionsOf(conn.list, s.id) })));
const live = computed(() => Object.values(net.agents).filter((a) => a.life === "live").map((a) => a.name));

// the add sheet
const adding = ref<ServiceView | null>(null), chat = ref(""), token = ref(""), err = ref(""), busy = ref(false);
function openAdd(s: ServiceView) { adding.value = s; chat.value = ""; token.value = ""; err.value = ""; }
function closeAdd() { if (busy.value) return; adding.value = null; token.value = ""; }
async function submit() {
  const s = adding.value;
  if (!s || busy.value) return;
  busy.value = true; err.value = "";
  try {
    const c = await addBot(s, conn.list.map((x) => x.name), chat.value.trim(), token.value.trim());
    token.value = ""; adding.value = null;
    await loadConnections(); toast(`Added ${botName(c)}`);
  } catch (e) { err.value = sentence((e as Error).message); } finally { busy.value = false; }
}

// links: the whole list goes in one PATCH; the row shows the list after the answer
const pending = reactive<Record<string, boolean>>({}), rowErr = reactive<Record<string, string>>({});
async function link(name: string, agents: string[]) {
  pending[name] = true; rowErr[name] = "";
  try { await setAgents(name, agents); await loadConnections(); } catch (e) { rowErr[name] = sentence((e as Error).message); } finally { pending[name] = false; }
}
const picking = ref<{ name: string; at: HTMLElement } | null>(null);
const items = computed(() => {
  const c = picking.value && conn.list.find((x) => x.name === picking.value!.name);
  const names = c ? pickable(live.value, c.agents ?? []) : [];
  return names.length ? names.map((n) => ({ label: n, icon: "bot" as const, run: () => void link(c!.name, [...(c!.agents ?? []), n]) })) : [{ label: "No other live agent", disabled: true, run: () => {} }];
});

/** The state as the API says it: a ready bot says Ready; any other state keeps the page's words (statusOf). */
const stateOf = (c: ConnectionView, s: ServiceView) => (c.state === "ready" && !c.reason ? { tone: "ok", word: "Ready", note: toolsText(c) } : statusOf(c, s.auth, s.label));

// remove
const asked = ref<{ name: string; label: string; at: HTMLElement } | null>(null);
async function remove() {
  const a = asked.value!; asked.value = null;
  try { await api(`v1/panel/connections/${a.name}`, { method: "DELETE" }); await loadConnections(); toast(`Removed ${a.label}`); } catch (e) { toast(sentence((e as Error).message)); }
}
</script>

<template>
  <section v-for="{ s, rows } in sections" :key="s.id" class="sx-sec" :aria-labelledby="`bt-h-${s.id}`" :data-service="s.id">
    <div class="hd">
      <h2 :id="`bt-h-${s.id}`" class="sx-h">{{ plural(s.label) }}<span class="cnt2">{{ rows.length }}</span></h2>
      <button type="button" class="sx-b" :aria-label="`Add ${noun(s.label)}`" @click="openAdd(s)"><Icon name="plus" :size="14" />Add {{ noun(s.label) }}</button>
    </div>
    <div v-if="!rows.length" class="sx-card msg"><span>No {{ noun(s.label) }} yet. Add one and link the agents that may use it.</span></div>
    <div v-else class="sx-card" role="list">
      <div v-for="c in rows" :key="c.name" class="sx-r row" role="listitem" :aria-label="botName(c)">
        <div class="who">
          <Logo :server="s.id" :size="32" v-bind="logoOf(s)" />
          <div>
            <b>{{ botName(c) }}</b>
            <span class="s">{{ c.chat ? `Default chat ${c.chat}` : "No default chat" }}</span>
          </div>
        </div>
        <div class="ag">
          <span v-for="n in c.agents ?? []" :key="n" class="agc"><span class="nm">{{ n }}</span><button type="button" class="rx" :disabled="pending[c.name]" :aria-label="`Unlink ${n}`" @click="link(c.name, (c.agents ?? []).filter((x) => x !== n))"><Icon name="x" :size="12" /></button></span>
          <span v-if="!(c.agents ?? []).length" class="s">No agent yet</span>
          <button type="button" class="lnk" :disabled="pending[c.name]" :aria-label="`Link an agent to ${botName(c)}`" @click="picking = { name: c.name, at: $event.currentTarget as HTMLElement }"><Icon name="user-plus" :size="13" />Link agent</button>
          <span v-if="rowErr[c.name]" class="er" role="alert">{{ rowErr[c.name] }}</span>
        </div>
        <div class="st"><span class="stc" :class="stateOf(c, s).tone" :title="stateOf(c, s).note">{{ stateOf(c, s).word }}</span></div>
        <div class="do"><button type="button" class="sx-b rm" :aria-label="`Remove ${botName(c)}`" @click="asked = { name: c.name, label: botName(c), at: $event.currentTarget as HTMLElement }">Remove</button></div>
      </div>
    </div>
  </section>

  <Menu :open="!!picking" :items="items" :anchor="picking?.at" label="Link an agent" @close="picking = null" />
  <Confirm :open="!!asked" :anchor="asked?.at" :title="`Remove ${asked?.label ?? ''}?`" note="Its token is deleted. The linked agents lose it at their next start." action="Remove" danger @yes="remove" @close="asked = null" />

  <Sheet :open="!!adding" :width="480" :height="460" fit :label="`Add ${adding ? noun(adding.label) : ''}`" @close="closeAdd">
    <form v-if="adding" class="add" autocomplete="off" @submit.prevent="submit">
      <header class="head"><Logo :server="adding.id" :size="22" v-bind="logoOf(adding)" /><h2>Add {{ noun(adding.label) }}</h2><button type="button" class="x" aria-label="Close" @click="closeAdd"><Icon name="x" :size="16" /></button></header>
      <label class="fld"><span>Token</span><input v-model="token" class="sx-in" type="password" name="bot-token" autocomplete="off" spellcheck="false" placeholder="123456:ABC-…" aria-label="Token" :disabled="busy" required /></label>
      <label class="fld"><span>Default chat</span><input v-model="chat" class="sx-in" type="text" name="bot-chat" autocomplete="off" spellcheck="false" placeholder="-100123456 or @name" aria-label="Default chat" :disabled="busy" required /></label>
      <p class="hint">agentnet tests the token, keeps it and never shows it again.</p>
      <p v-if="err" class="er" role="alert">{{ err }}</p>
      <footer class="act"><AnButton :disabled="busy" @click="closeAdd">Cancel</AnButton><AnButton type="submit" kind="primary" data-first :disabled="busy || !token.trim() || !chat.trim()">{{ busy ? "Testing…" : `Add ${noun(adding.label)}` }}</AnButton></footer>
    </form>
  </Sheet>
</template>

<style scoped>
.hd{display:flex;align-items:center;justify-content:space-between;gap:12px}
.row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr) 110px 100px;gap:20px;align-items:center;min-height:84px;padding:12px 14px 12px 16px;font:var(--an-font-sx-v)}
.who{display:flex;align-items:center;gap:14px;min-width:0}
.who>div{display:flex;flex-direction:column;gap:3px;min-width:0;overflow-wrap:anywhere}
.who>div b{font:var(--an-font-sx-kb)}
.who :deep(.letter){border-radius:var(--an-r-in)}
.s{color:var(--an-sx-soft)}
.ag{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}
/* a chip in a card: the card's inner radius, never a pill (sx.css concentric rule) */
.agc{display:inline-flex;align-items:center;gap:4px;max-width:100%;height:26px;padding:0 3px 0 9px;font:var(--an-font-chip);background:var(--an-sx-fill);color:var(--an-sx-soft2)}
.agc .nm{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rx{display:grid;place-items:center;width:20px;height:20px;padding:0;border:0;border-radius:var(--an-r-in);background:none;color:inherit;cursor:pointer}
.rx:hover{background:var(--an-ink-8)}
.rx:disabled{opacity:.5;pointer-events:none}
.lnk{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0;border:0;background:none;color:var(--an-sel);font:var(--an-font-sx-v);cursor:pointer;white-space:nowrap}
.lnk:hover{text-decoration:underline}
.lnk:disabled{opacity:.5;pointer-events:none}
.do{display:flex;justify-content:flex-end}
.rm{min-width:84px}
.msg{padding:16px;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.er{margin:0;font:var(--an-font-sx-v);color:var(--an-bad)}
.add{display:flex;flex-direction:column;gap:12px}
.head{--an-r:var(--an-radius-sheet);--an-inset:20px;display:flex;align-items:center;gap:10px;min-height:32px}
.head :deep(.letter){border-radius:var(--an-r-in)}
.head h2{flex:1;min-width:0;margin:0;font:var(--an-font-card-title-lg);color:var(--an-ink)}
.x{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink-8);color:var(--an-ink);cursor:pointer}
.fld{display:flex;flex-direction:column;gap:6px;font:var(--an-font-small);color:var(--an-ink)}
.fld .sx-in{flex:none;height:36px;width:100%;border-radius:var(--an-r-in)}
.hint{margin:0;font:var(--an-font-small);color:var(--an-sx-soft)}
.act{display:flex;justify-content:flex-end;gap:8px}
</style>
