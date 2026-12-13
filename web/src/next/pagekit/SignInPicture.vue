<script setup lang="ts">
// A sign-in in the page (docs/api.md "Browser in a box"): the box's screen as a live picture in the large sheet, and the owner's clicks
// and keys into it (RemotePage, the same part as Take over; only the two addresses differ). Chrome's own address bar is in the picture,
// and it is the true address: the line above the picture says to read it before a password. What the owner types goes to the box only.
// The picture route answers 409 until the box runs (the first box makes its image first, for minutes): the sheet says so and asks again.
// Closing the sheet keeps the sign-in open: the row of the account shows it again, and a reload of the page opens it again.
import { onBeforeUnmount, ref, watch } from "vue";
import type { SignInView } from "../../../../src/net/browser/types";
import RemotePage from "../../components/browser/RemotePage.vue";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import Loading from "../ui/Loading.vue";
import Sheet from "./Sheet.vue";
import { loadConnections } from "./connectionsStore";

const p = defineProps<{ view: SignInView; label: string; typed: boolean; busy: boolean }>();
const emit = defineEmits<{ done: []; cancel: []; close: [] }>();

const base = (s: string) => `v1/panel/browsers/${encodeURIComponent(s)}/sign-in`;
const live = ref(false), turn = ref(0);
let again: ReturnType<typeof setTimeout> | undefined;
/** No picture yet, or the line broke: read the sign-in again (it may have ended), then a new picture. */
function gone() {
  live.value = false; clearTimeout(again);
  again = setTimeout(async () => { await loadConnections(); turn.value++; }, 3000);
}
watch(() => p.view.started, () => { live.value = false; turn.value++; });
onBeforeUnmount(() => clearTimeout(again));
</script>

<template>
  <Sheet :open="true" :width="1440" :height="1000" :label="`Sign in to ${label}`" @close="emit('close')">
    <header class="head">
      <Icon name="globe" :size="18" />
      <h2 class="an-k-title">Sign in to {{ label }}</h2>
      <span class="stc info">Signing in</span>
      <button type="button" class="x" aria-label="Close. The sign-in stays open" @click="emit('close')"><Icon name="x" :size="16" /></button>
    </header>
    <p class="line"><Icon name="lock" :size="14" /><span><b>Look at the address at the top of the picture before you type a password.</b> What you type goes to that site only. agentnet keeps none of it. A passkey does not work here: use a password, a code or your phone.</span></p>
    <figure class="pic">
      <RemotePage :key="turn" :picture="`${base(view.browser)}/picture`" :input="`${base(view.browser)}/input`" :alt="`The sign-in to ${label}`" @live="live = true" @gone="gone" />
      <div v-if="!live" class="wait" role="status">
        <p><Loading inline />Chrome starts.</p>
        <p class="late">The first time, agentnet gets Google Chrome for Linux (about 150 MB): that takes some minutes. You can close this. The row of {{ label }} opens it again.</p>
      </div>
    </figure>
    <div class="act">
      <AnButton :disabled="busy" @click="emit('cancel')">Cancel</AnButton>
      <AnButton :kind="typed ? 'primary' : 'plain'" data-first :disabled="busy" @click="emit('done')">{{ typed ? "Done" : "I have signed in" }}</AnButton>
    </div>
  </Sheet>
</template>

<style scoped>
.late{opacity:0;animation:late .2s ease 2.5s forwards}@keyframes late{to{opacity:1}}
.head{--an-r:var(--an-radius-sheet);--an-inset:20px;display:flex;align-items:center;gap:10px;flex:none;min-height:32px}
.head h2{flex:1;min-width:0;overflow-wrap:anywhere}
.x{flex:none;display:grid;place-items:center;width:32px;height:32px;padding:0;border:0;border-radius:50%;background:var(--an-ink-8);cursor:pointer}
.line{display:flex;align-items:center;gap:8px;margin:0;flex:none;font:var(--an-font-small);color:var(--an-ink)}
.line .icon{flex:none;color:var(--an-sel)}
/* the box's screen fills the rest; its top, with Chrome's address bar, is never cut (object-fit: contain) */
.pic{position:relative;flex:1;min-height:0;display:flex;margin:0;border:1px solid var(--an-ink-12);border-radius:calc(var(--an-radius-sheet) / 2);overflow:hidden;background:var(--an-sx-fill)} /* in the sheet: 26 - 0 border - 20 padding = 6, under half of 26, so half */
.wait{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;text-align:center;background:var(--an-sx-fill)}
.wait p{display:flex;align-items:center;gap:8px;margin:0;max-width:52ch;font:var(--an-font-small);color:var(--an-muted)}
.wait p:first-child{font:var(--an-font-reading);color:var(--an-ink)}
.act{display:flex;justify-content:flex-end;gap:8px;flex:none}
</style>
