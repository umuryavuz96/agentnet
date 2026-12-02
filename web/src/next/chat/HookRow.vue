<script setup lang="ts">
// A finished hook as a row of the opened run box (design ".hk-br" and ".hk-x"): it opens to Ran, Said and Took.
import type { HookRow } from "../../chatFeed";
import Icon from "../../ui/Icon.vue";
import HookBolt from "./HookBolt.vue";
import RowShell from "./RowShell.vue";
import { hookWhen, tookText } from "./hooks";

defineProps<{ hook: HookRow; open: boolean }>();
const emit = defineEmits<{ toggle: [box: HTMLElement] }>();
const WORD = { ok: "", blocked: "said no", error: "failed", cancelled: "cancelled" } as const;
</script>

<template>
  <RowShell class="hr" :class="hook.state" grow>
    <button type="button" class="br" :aria-expanded="open" @click="emit('toggle', ($event.currentTarget as HTMLElement).parentElement!)">
      <span class="bi"><HookBolt /></span>
      <b :title="hook.name">{{ hook.name }}</b>
      <span class="w">{{ hookWhen(hook.event, hook.tool) }}<template v-if="hook.state !== 'ok'">, {{ WORD[hook.state] }}</template></span>
      <span class="grow" />
      <span v-if="hook.ms !== undefined" class="t">{{ tookText(hook.ms) }}</span>
      <Icon name="chevron-down" :size="12" class="cv" />
    </button>
    <div v-if="open" class="x">
      <p v-if="hook.command"><span class="k">Ran</span><code :title="hook.command">{{ hook.command }}</code></p>
      <p v-if="hook.said"><span class="k">Said</span><span class="said">{{ hook.said }}</span></p>
      <p v-if="hook.ms !== undefined || hook.exit !== undefined">
        <span class="k">Took</span>
        <span v-if="hook.ms !== undefined"><b>{{ tookText(hook.ms) }}</b><template v-if="hook.usualMs !== undefined">, usually {{ tookText(hook.usualMs) }}</template></span>
        <span v-else>not recorded</span>
        <span class="grow" />
        <span v-if="hook.exit !== undefined" class="exit" :class="{ no: hook.exit !== 0 }">exit {{ hook.exit }}</span>
      </p>
    </div>
  </RowShell>
</template>

<style scoped>
.hr{min-width:0}
.br{display:flex;align-items:center;gap:8px;width:100%;height:34px;margin:0;padding:0 10px;border:0;border-radius:10px;background:none;color:inherit;font:var(--an-font-small);text-align:left;cursor:pointer}
.br:hover,.br[aria-expanded="true"]{background:var(--an-ink-6)}
.bi{display:grid;place-items:center;width:15px;color:var(--an-hook)}
.blocked .bi,.error .bi{color:var(--an-bad)}
.br b{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-button)}
.w{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted)}
.grow{flex:1}
.t{flex:none;font:var(--an-font-meta);color:var(--an-muted);font-variant-numeric:tabular-nums}
.cv{flex:none;color:var(--an-muted);transform:rotate(-90deg);transition:transform var(--an-dur-fold) var(--an-ease-fold)}
.br[aria-expanded="true"] .cv{transform:none}
.x{display:flex;flex-direction:column;gap:8px;margin:4px 6px 6px 33px;padding:10px 12px;border-radius:10px;background:var(--an-ink-6);font:var(--an-font-small)}
.x p{display:flex;align-items:baseline;gap:10px;min-width:0;margin:0}
.k{flex:none;width:36px;color:var(--an-muted)}
code{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-code)}
.said{min-width:0;max-height:180px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.exit{flex:none;font:var(--an-font-code);color:var(--an-on)}
.exit.no{color:var(--an-bad)}
@media (prefers-reduced-motion:reduce){.cv{transition:none}}
</style>
