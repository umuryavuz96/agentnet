<script setup lang="ts">
// The service's deprecation lines from /v1/health (step 7: AGENTNET_LOOPBACK_ROOT=on), under the page header.
// The "connection lost" line is the window's banner stack (BannerStack.vue), not drawn here.
import { onMounted, ref } from "vue";
import Icon from "./Icon.vue";
import { route } from "../router";
import { api } from "./api";

const deprecated = ref<string[]>([]);
onMounted(async () => { try { deprecated.value = (await api<{ deprecations?: string[] }>("v1/health")).deprecations ?? []; } catch { /* no line */ } });

</script>

<template>
  <!-- Settings draws these lines itself, under its tiles -->
  <div v-for="d in route.page === 'settings' ? [] : deprecated" :key="d" class="ob" role="status"><Icon name="triangle-alert" :size="16" /><b>Deprecated setting</b><span>{{ d }}</span></div>
</template>

<style scoped>
.ob{flex:none;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 12px;padding:10px 14px;border-radius:12px;background:var(--panel);box-shadow:inset 0 0 0 1px var(--warn);font-size:13px;color:var(--ink)}
.ob .icon{color:var(--warn)}.ob b{font-weight:650}.ob span{color:var(--muted);min-width:0}
.ob button{margin-left:auto;display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 12px;border:0;border-radius:10px;background:transparent;box-shadow:inset 0 0 0 1px var(--line);color:var(--ink);font:600 13px/1 var(--body);cursor:pointer}
.ob button:focus-visible{outline:2px solid var(--on);outline-offset:2px}
</style>
