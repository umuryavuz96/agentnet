<script setup lang="ts">
// The owner's messages the service holds while the agent's turn runs: one sheet of the shelf, last before the box. A message
// leaves it when the agent takes it (it is then a bubble in the chat), or at once by Send now (ends the turn, this one goes in)
// or Cancel (gone for good: the agent never gets it). A message already handed to the agent (`entering`) goes in at its next step:
// Send now still cuts the turn so it is read at once, and there is no Cancel, since it cannot be taken back. Its pictures (the `[image: ...]` lines the agent reads) stand as small
// thumbnails stacked on the row's left, at most STACK of them and a count past that; a tap opens one as the chat does.
import { inject } from "vue";
import Icon from "../../ui/Icon.vue";
import { splitImages, type FeedItem } from "../../chatFeed";
import { chatCtx } from "./ctx";

defineProps<{ items: FeedItem[]; busy: ReadonlySet<string>; error: string }>();
const emit = defineEmits<{ now: [nonce: string]; cancel: [nonce: string] }>();
const ctx = inject(chatCtx, null);
const STACK = 3;
const pics = (t: string | undefined) => (ctx ? splitImages(t ?? "").images : []);
const words = (t: string) => { const p = splitImages(t); return p.text.replace(/\s+/g, " ").trim() || (p.images.length ? `${p.images.length} picture${p.images.length > 1 ? "s" : ""}` : ""); };
</script>

<template>
  <div class="queue" role="region" aria-label="Queued messages">
    <p class="head"><span>Queued · {{ items.length }}</span><span class="why">{{ items.every((i) => i.entering) ? "goes in at the agent's next step" : "goes in when the agent's turn ends" }}</span></p>
    <p v-if="error" class="bad" role="alert">{{ error }}</p>
    <ul>
      <li v-for="i in items" :key="i.nonce" :class="{ busy: busy.has(i.nonce!), pics: pics(i.text).length > 0 }">
        <span v-if="pics(i.text).length" class="stack">
          <a v-for="p in pics(i.text).slice(0, STACK)" :key="p" :href="ctx!.picUrl(p)" target="_blank" rel="noopener" role="button" aria-haspopup="dialog" :title="p" @click="ctx!.openPicture($event, ctx!.picUrl(p), p)"><img :src="ctx!.picUrl(p)" alt="Picture queued with this message" loading="lazy" /></a>
          <span v-if="pics(i.text).length > STACK" class="count" :aria-label="`${pics(i.text).length} pictures`">+{{ pics(i.text).length - STACK }}</span>
        </span>
        <span class="t" :title="splitImages(i.text ?? '').text">{{ words(i.text ?? "") }}</span>
        <button type="button" aria-label="Send now: end the turn and send this message" title="Send now" :disabled="busy.has(i.nonce!)" @click="emit('now', i.nonce!)"><Icon name="arrow-up" :size="14" /></button>
        <button v-if="!i.entering" type="button" aria-label="Cancel: remove this message, the agent never gets it" title="Cancel" :disabled="busy.has(i.nonce!)" @click="emit('cancel', i.nonce!)"><Icon name="x" :size="14" /></button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
/* sheet 18, padding 6: a row is 12 (18 - 6); its buttons sit 4 inside it: 8 (12 - 4) */
.queue{display:flex;flex-direction:column;gap:6px;min-width:0}
.head{display:flex;align-items:baseline;gap:8px;margin:0;font:var(--an-font-small);color:var(--an-ink)}
.why{color:var(--an-muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bad{margin:0;color:var(--an-bad);font:var(--an-font-small)}
ul{display:flex;flex-direction:column;gap:4px;max-height:152px;margin:0;padding:0;list-style:none;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin}
li{display:flex;align-items:center;gap:4px;min-width:0;min-height:40px;padding:4px 4px 4px 12px;border-radius:12px;background:var(--an-ink-11);transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
li.busy{opacity:.55}
/* a row with pictures: the stack sits 4 inside the row, so a thumbnail's corner is 8 (12 - 4); each next one covers the last but 12 */
li.pics{padding-left:4px}
.stack{position:relative;display:flex;flex:none;margin-right:8px}
.stack a{display:block;flex:none;width:32px;height:32px;border-radius:8px;overflow:hidden;box-shadow:inset 0 0 0 1px var(--an-ink-14),0 0 0 1.5px var(--an-panel);transition:transform var(--an-dur-hover) var(--an-ease-hover)}
.stack a + a{margin-left:-20px}
.stack a:hover{transform:translateY(-1px)}
.stack a:focus-visible{outline:2px solid var(--an-sel);outline-offset:1px}
.stack img{display:block;width:100%;height:100%;object-fit:cover}
.count{position:absolute;right:-4px;bottom:-2px;min-width:18px;padding:0 4px;border-radius:9px;background:color-mix(in srgb,var(--an-shade) 68%,transparent);color:var(--an-on-accent);font:var(--an-font-badge);line-height:16px;text-align:center;pointer-events:none}
.t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-chat);color:var(--an-ink)}
button{display:grid;place-items:center;flex:none;width:32px;height:32px;padding:0;border:0;border-radius:8px;background:transparent;color:var(--an-muted);cursor:pointer;transition:background var(--an-dur-hover) var(--an-ease-hover),color var(--an-dur-hover) var(--an-ease-hover)}
button:hover:not(:disabled){background:var(--an-ink-9);color:var(--an-ink)}
button:disabled{opacity:.5;cursor:default}
button:focus-visible{outline:2px solid var(--an-sel);outline-offset:-2px}
</style>
