<script setup lang="ts">
// The line that confirms an action (ui/api toast), at the bottom of the window.
import { toastMsg } from "../../ui/api";
</script>

<template>
  <Teleport to="body">
    <Transition name="an-toast"><p v-if="toastMsg.text" :key="toastMsg.n" class="an-toast an-glass an-app" role="status">{{ toastMsg.text }}</p></Transition>
  </Teleport>
</template>

<style scoped>
.an-toast{position:fixed;left:50%;bottom:24px;z-index:1100;max-width:min(560px,90vw);margin:0;padding:10px 16px;border-radius:999px;transform:translateX(-50%);background:var(--an-glass-sheen),color-mix(in srgb,var(--an-panel) 90%,transparent);box-shadow:var(--an-glass-edge),var(--an-shadow-pop);font:var(--an-font-small);overflow-wrap:anywhere}
.an-toast-enter-active,.an-toast-leave-active{transition:opacity var(--an-dur-pop) var(--an-ease-pop),transform var(--an-dur-pop) var(--an-ease-pop)}
.an-toast-enter-from,.an-toast-leave-to{opacity:0;transform:translate(-50%,8px)}
</style>
