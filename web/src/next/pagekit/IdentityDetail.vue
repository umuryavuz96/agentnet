<script setup lang="ts">
// The pane at the right of the identities discovery page (Brains, #/brains?add=identities): what the chosen identity does, its
// author, licence and source, and its whole text as agentnet read and checked it (sha256 of the list). Only then the owner names
// it and adds it as a brain of their own (POST v1/panel/catalog/identities/<id>/add, never over an existing brain).
import { computed, ref, watch } from "vue";
import { api } from "../../ui/api";
import Icon from "../../ui/Icon.vue";
import type { IdentityCard } from "../../../../src/net/catalog/types";

const props = defineProps<{ card: IdentityCard | null; taken: readonly string[] }>();
const emit = defineEmits<{ added: [name: string] }>();

const text = ref(""), reading = ref(false), readErr = ref(""), name = ref(""), busy = ref(false), err = ref("");
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
let asked = 0;
watch(() => props.card?.id, async (id) => {
  const n = ++asked;
  text.value = ""; readErr.value = ""; err.value = ""; name.value = props.card ? slug(props.card.id) : "";
  if (!id) return;
  reading.value = true;
  try { const r = await api<{ text: string }>(`v1/panel/catalog/identities/${encodeURIComponent(id)}/text`); if (n === asked) text.value = r.text; }
  catch (e) { if (n === asked) readErr.value = (e as Error).message; }
  finally { if (n === asked) reading.value = false; }
}, { immediate: true });

const nameOk = computed(() => /^[a-z0-9][a-z0-9-]{0,39}$/.test(name.value));
const clash = computed(() => props.taken.includes(name.value));
const canAdd = computed(() => !!text.value && nameOk.value && !clash.value && !busy.value);
const hint = computed(() => (clash.value ? `A brain named ${name.value} exists. Choose another name.` : !nameOk.value ? "Use lowercase letters, digits and dashes, up to 40." : "It becomes your own brain. A later change in the list does not change it."));
async function add() {
  if (!props.card || !canAdd.value) return;
  busy.value = true; err.value = "";
  try { await api(`v1/panel/catalog/identities/${encodeURIComponent(props.card.id)}/add`, { body: { name: name.value } }); emit("added", name.value); }
  catch (e) { err.value = (e as Error).message; } finally { busy.value = false; }
}
const sourceHost = computed(() => { try { return props.card ? new URL(props.card.source).host : ""; } catch { return ""; } });
</script>

<template>
  <aside class="sx-det idd" aria-live="polite">
    <template v-if="card">
      <div class="hd">
        <h3>{{ card.label }}</h3>
        <p class="ab">{{ card.about }}</p>
        <dl class="mt">
          <dt>Author</dt><dd class="clip">{{ card.author || "Not given" }}</dd>
          <dt>Licence</dt><dd class="clip">{{ card.license || "Not given" }}</dd>
          <dt>Source</dt><dd class="clip"><a :href="card.source" target="_blank" rel="noopener noreferrer">{{ sourceHost }}<Icon name="external-link" :size="12" /></a></dd>
        </dl>
      </div>
      <div class="txt" tabindex="0" aria-label="The whole text">
        <p v-if="reading" class="wait">Reading the text…</p>
        <p v-else-if="readErr" class="bad" role="alert">agentnet could not read the text: {{ readErr }}</p>
        <pre v-else>{{ text }}</pre>
      </div>
      <form class="ft" @submit.prevent="add">
        <label class="nm"><span>Name</span><input v-model="name" type="text" autocomplete="off" spellcheck="false" maxlength="40" :aria-invalid="!nameOk || clash" aria-describedby="idd-hint" /></label>
        <button type="submit" class="sx-b pri" :disabled="!canAdd"><Icon name="plus" :size="14" />{{ busy ? "Adding…" : "Add" }}</button>
        <p id="idd-hint" class="hint" :class="{ bad: clash || !nameOk || err }" :role="err ? 'alert' : undefined">{{ err || hint }}</p>
      </form>
    </template>
    <p v-else class="empty">Choose an identity to read it whole before you add it.</p>
  </aside>
</template>

<style scoped>
/* pane 16 corner and 16 inside: its parts take --an-r-in (8, half of 16) */
.idd{gap:14px;overflow:hidden}
.hd{display:flex;flex-direction:column;gap:6px}
.ab{margin:0;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
.mt{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 14px;margin:6px 0 0;font:var(--an-font-sx-sub)}
.mt dt{color:var(--an-sx-soft)}
.mt dd{margin:0;color:var(--an-ink)}
.mt a{display:inline-flex;align-items:center;gap:4px;color:var(--an-sel);text-decoration:none}
.txt{flex:1 1 0;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px 14px;border-radius:var(--an-r-in);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge)}
.txt pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--an-font-sx-mono);color:var(--an-ink)}
.txt p{margin:0;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.txt .bad{color:var(--an-bad)}
.ft{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:end;gap:6px 10px;flex:none}
.nm{display:flex;flex-direction:column;gap:4px;min-width:0;font:var(--an-font-sx-lbl);color:var(--an-sx-soft)}
.nm input{height:32px;padding:0 10px;border:0;border-radius:var(--an-r-in);background:var(--an-sx-card);box-shadow:inset 0 0 0 1px var(--an-sx-edge-2);color:var(--an-ink);font:var(--an-font-sx-mono);outline:0}
.nm input:focus{box-shadow:inset 0 0 0 2px var(--an-sel)}
.ft .sx-b{height:32px;border-radius:var(--an-r-in)}
.hint{grid-column:1/-1;margin:0;min-height:18px;font:var(--an-font-sx-sub);color:var(--an-sx-soft)}
.hint.bad{color:var(--an-bad)}
.empty{margin:auto;max-width:260px;text-align:center;font:var(--an-font-sx-v);color:var(--an-sx-soft)}
</style>
