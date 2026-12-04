<script setup lang="ts">
// The pairing sheet: an app's "Approve on agentnet" link (#/<page>?pair=<code>) opens it over the current page. The code,
// who asks, Approve and Deny (decidePair, as Settings > Devices does). Closing drops `pair` from the address.
import { computed, ref } from "vue";
import "./kit.css";
import Sheet from "./Sheet.vue";
import Icon from "../../ui/Icon.vue";
import { toast } from "../../ui/api";
import { route, toHash } from "../../router";
import { pairRequests } from "../../pairs";
import { decideOn, pairCode, pairView } from "./pairSheet";

const code = computed(() => pairCode(route.value.query));
const now = ref(Date.now());
const view = computed(() => pairView(code.value, pairRequests.value, now.value));
const busy = ref(false);
function close() {
  const { pair: _p, ...query } = route.value.query;
  location.hash = toHash({ page: route.value.page, query });
}
async function decide(op: "approve" | "deny") {
  if (busy.value) return; busy.value = true;
  const r = await decideOn(view.value.code, op, view.value.name); busy.value = false;
  toast(r.text); if (r.ok) close();
}
</script>

<template>
  <Sheet :open="!!code" :width="420" :height="300" label="Pairing request" @close="close">
    <template v-if="view.found">
      <h2 class="ph">{{ view.name }} wants access to agentnet.</h2>
      <p class="soft">Check that this code matches the one the app shows. It expires in {{ view.left }}.</p>
      <p class="code" aria-label="Pairing code">{{ view.code }}</p>
      <div class="acts"><button type="button" class="sx-b pri tall grow" :disabled="busy" @click="decide('approve')"><Icon name="check" :size="14" />Approve</button><button type="button" class="sx-b dng tall" :disabled="busy" @click="decide('deny')">Deny</button></div>
      <p class="soft">Approve gives this app its own key with the same access as you. You can revoke it under Settings, Devices.</p>
    </template>
    <template v-else>
      <h2 class="ph">No pairing request for {{ code }}.</h2>
      <p class="soft">It may have expired, or it was already answered. Ask the app to try again.</p>
      <div class="acts"><button type="button" class="sx-b tall grow" @click="close">Close</button></div>
    </template>
  </Sheet>
</template>

<style scoped>
.ph{margin:0;font:var(--an-font-pair-title)}
.soft{margin:0;color:var(--an-ink-60)}
.code{margin:0;font:var(--an-font-pair-code);letter-spacing:.08em;text-align:center}
.acts{display:flex;gap:8px}
.grow{flex:1}
</style>
