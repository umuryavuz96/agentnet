<script setup lang="ts">
// Header pill for agentnet updates. Shows only when a newer release is known or an update ran in the last 10 minutes,
// and opens the update sheet. All state lives in ui/useUpdate.ts; the header just mounts this.
import { computed, ref } from "vue";
import Icon from "../ui/Icon.vue";
import { appCarriesServer, behind, behindLine, pillFor, serverName } from "../ui/update";
import { where } from "../ui/updateWhere";
import { useUpdate } from "../ui/useUpdate";
import UpdateSheet from "./UpdateSheet.vue";

const u = useUpdate();
const open = ref(false);
// The desktop app carries its own server and updates both at once (Settings, App update): no second update here. A remote
// server updates itself: when it is behind this app, one line says both versions and offers its update.
const late = computed(() => behind(where.value, u.m.value.status?.current));
const p = computed(() => (appCarriesServer(where.value) ? null : pillFor(u.m.value, u.now.value, late.value, where.value.app)));
const icon = computed(() => (p.value?.kind === "busy" ? "loader" : p.value?.kind === "bad" ? "triangle-alert" : p.value?.kind === "ok" ? "circle-check" : "circle-arrow-up") as "loader" | "triangle-alert" | "circle-check" | "circle-arrow-up");
function show() { open.value = true; void u.refresh(); if (late.value && !u.m.value.status?.available) void u.check(); } // behind, and the server has not looked yet: look now
function reload() { u.dispatch({ type: "dismiss" }); location.reload(); }
</script>

<template>
  <button v-if="p" type="button" class="up" :class="p.kind" :aria-label="(late ? behindLine(late) + ' ' : '') + p.text + ', open the update panel'" :title="late ? behindLine(late) : undefined" aria-haspopup="dialog" @click="show">
    <Icon :name="icon" :size="15" :class="{ spin: p.kind === 'busy' }" /><span>{{ p.text }}</span>
  </button>
  <UpdateSheet :open="open && !!(p || u.m.value.phase !== 'none')" :m="u.m.value" :now="u.now.value" :can-check="u.canCheck.value" :checking="u.checking.value" :name="serverName(where)" :late="late ? behindLine(late) : ''"
    @close="open = false" @ask="u.dispatch({ type: 'ask' })" @cancel="u.dispatch({ type: 'cancel' })" @start="u.start()" @check="u.check()"
    @dismiss="u.dispatch({ type: 'dismiss' })" @reload="reload" />
</template>

<style scoped>
.up{display:inline-flex;align-items:center;gap:6px;flex:none;min-height:34px;padding:0 12px;border-radius:999px;border:1px solid color-mix(in srgb,var(--on) 55%,transparent);background:var(--on-bg);color:var(--on);font:600 12.5px var(--body);white-space:nowrap;cursor:pointer;transition:background-color .15s var(--ease)}
.up:hover{background:color-mix(in srgb,var(--on) 22%,transparent)}
.up.busy{border-color:var(--line);background:var(--track);color:var(--ink)}
.up.bad{border-color:color-mix(in srgb,var(--warn) 60%,transparent);background:var(--warn-bg);color:var(--warn)}
.up:focus-visible{outline:2px solid var(--on);outline-offset:2px}
.spin{animation:upsp 1s linear infinite}@keyframes upsp{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.spin{animation:none}.up{transition:none}}
</style>
