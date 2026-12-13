<script setup lang="ts">
// "Make it changeable": a standing agent on the setup of its type gets its own file, so its setup opens here (adopt, docs/api.md
// "Standing agents and identities"). The window first shows the dry run: what is made and what is different at the next start.
// Only Yes writes. The agent does not stop: the change counts at its next start. When it cannot be done, the reason shows and no Yes.
import { ref, watch } from "vue";
import Sheet from "../pagekit/Sheet.vue";
import AnButton from "../ui/AnButton.vue";
import { sentence } from "../pagekit/connections";
import { adopt, readAdopt } from "../pagekit/standingStore";
import type { AdoptView } from "../pagekit/standing";
import "./setup.css";

const p = defineProps<{ name: string }>();
const emit = defineEmits<{ close: []; done: [name: string] }>();
const view = ref<AdoptView | null>(null), err = ref(""), busy = ref(false);

watch(() => p.name, async (n) => {
  view.value = null; err.value = ""; busy.value = false;
  if (!n) return;
  try { const v = await readAdopt(n); if (p.name === n) view.value = v; }
  catch (e) { if (p.name === n) err.value = sentence((e as Error).message); }
}, { immediate: true });

async function yes() {
  busy.value = true; err.value = "";
  try { await adopt(p.name); emit("done", p.name); }
  catch (e) { err.value = sentence((e as Error).message); }
  finally { busy.value = false; }
}
</script>

<template>
  <Sheet :open="!!name" fit :width="600" :height="640" :label="`Make ${name} changeable`" @close="emit('close')">
    <header class="hd">
      <h2>Make {{ name }} changeable</h2>
      <p class="s">Today {{ name }} runs on the setup of its type, so its setup cannot be changed here. After this it has a file of its own, and you change it here. It does not stop: the change counts at its next start.</p>
    </header>
    <div class="bd">
      <p v-if="!view && !err" class="s" role="status">Reading what changes…</p>
      <template v-if="view">
        <section v-if="view.ok && view.makes.length" class="as-card">
          <h3 class="as-h">What is made</h3>
          <ul class="ls"><li v-for="m in view.makes" :key="m">{{ m }}</li></ul>
        </section>
        <section v-if="view.ok" class="as-card">
          <h3 class="as-h">What is different at its next start</h3>
          <div v-if="view.differs.length" class="as-rows">
            <div v-for="d in view.differs" :key="d.what" class="df">
              <b>{{ d.what }}</b>
              <span class="lb">Today</span><span class="v">{{ d.before || "nothing" }}</span>
              <span class="lb">After</span><span class="v">{{ d.after || "nothing" }}</span>
            </div>
          </div>
          <p v-else class="as-none">Nothing. It gets the same skills, connections, programs and rules as today.</p>
        </section>
        <p v-if="!view.ok" class="as-bad" role="alert">It cannot be made changeable: {{ view.reason || "the server gave no reason" }}</p>
      </template>
      <p v-if="err" class="as-bad" role="alert">{{ err }}</p>
    </div>
    <footer class="ft">
      <AnButton @click="emit('close')">{{ view?.ok ? "Cancel" : "Close" }}</AnButton>
      <AnButton v-if="view?.ok" kind="primary" :disabled="busy" @click="yes">{{ busy ? "Making it changeable…" : "Yes, make it changeable" }}</AnButton>
    </footer>
  </Sheet>
</template>

<style scoped>
/* the sheet is 26 with 20 inside, so a card in it takes 13 (setup.css .as-card) */
.hd{display:flex;flex-direction:column;gap:6px}
.hd h2{margin:0;font:var(--an-font-sx-det);color:var(--an-ink);overflow-wrap:anywhere}
.s{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.bd{display:flex;flex-direction:column;gap:12px;min-height:0;overflow:auto;overscroll-behavior:contain}
.ls{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font:var(--an-font-sx-v);color:var(--an-ink);overflow-wrap:anywhere}
.df{display:grid;grid-template-columns:56px minmax(0,1fr);gap:2px 10px;padding:8px 0;border-top:1px solid var(--an-sx-edge);font:var(--an-font-sx-sub)}
.df:first-child{border-top:0;padding-top:0}
.df b{grid-column:1 / -1;font:var(--an-font-sx-k);color:var(--an-ink)}
.df .lb{color:var(--an-sx-soft)}
.df .v{color:var(--an-ink);overflow-wrap:anywhere}
.ft{display:flex;justify-content:flex-end;gap:8px;flex:none}
</style>
