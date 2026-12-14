<script setup lang="ts">
// The Connections page's row for the fixed return address (returnAddress.ts): agentnet's own https address, where every service sends
// the browser back after a sign-in, from any device. Empty: the address the page is open on when that is https, else this computer.
import { onMounted, ref } from "vue";
import { api } from "../../ui/api";
import { sentence } from "./connections";
import { originFrom, saveReturn } from "./returnAddress";

const saved = ref<string | null>(null), text = ref(""), busy = ref(false), err = ref(""), loaded = ref(false);
/** The page's own https origin: the address to offer when none is saved. */
const here = location.protocol === "https:" ? location.origin : "";
onMounted(async () => {
  try { saved.value = (await api<{ address: string | null }>("v1/panel/connections/return")).address; text.value = saved.value ?? here; loaded.value = true; }
  catch (e) { err.value = sentence((e as Error).message); }
});
const same = () => (originFrom(text.value) ?? text.value.trim()) === (saved.value ?? "");
async function save(clear = false) {
  if (busy.value) return;
  busy.value = true; err.value = "";
  // the tab opens in the click itself, so no blocker stops it; it goes to the address once the server gave its words
  const tab = !clear && originFrom(text.value) ? window.open("", "_blank") : null;
  try { saved.value = await saveReturn(clear ? "" : text.value, api, (u) => { if (!tab) return false; tab.location.href = u; return true; }); text.value = saved.value ?? ""; }
  catch (e) { err.value = sentence((e as Error).message); tab?.close(); }
  finally { busy.value = false; }
}
</script>

<template>
  <section class="sx-sec" aria-labelledby="cn-h-ret">
    <h2 id="cn-h-ret" class="sx-h">Return address</h2>
    <form class="sx-card ret" @submit.prevent="save()">
      <label for="cn-ret" class="s">After a sign-in, every service sends you back here. Give agentnet's own https address, so a sign-in on your phone comes back by itself.</label>
      <div class="line">
        <input id="cn-ret" v-model="text" class="sx-in" type="text" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://agentnet.example" :disabled="!loaded" :aria-invalid="!!err" aria-describedby="cn-ret-say" />
        <button type="submit" class="sx-b pri" :disabled="busy || !loaded || !text.trim() || same()">{{ busy ? "Checking in a tab…" : "Save" }}</button>
        <button v-if="saved" type="button" class="sx-b" :disabled="busy" @click="save(true)">Clear</button>
      </div>
      <p id="cn-ret-say" class="s say" :class="{ bad: err }" :role="err ? 'alert' : undefined">{{ err || (saved ? `Every sign-in returns to ${saved}.` : "Not set: a sign-in returns to the https address you have agentnet open on, else to this computer.") }}</p>
    </form>
  </section>
</template>

<style scoped>
.ret{display:flex;flex-direction:column;gap:10px;padding:14px 16px;font:var(--an-font-sx-v)}
.line{display:flex;gap:8px}
.line .sx-in{flex:1;min-width:0}
.s{color:var(--an-sx-soft)}
.say{margin:0;min-height:20px;overflow-wrap:anywhere}
.say.bad{color:var(--an-bad)}
</style>
