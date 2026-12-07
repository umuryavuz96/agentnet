<script setup lang="ts">
// The one toast of a window (ui/api.ts toast; its look is .toast in tokens.css).
import { runToastAction, toastMsg } from "./api";
</script>

<template>
  <Transition name="toast"><div v-if="toastMsg.text" class="toast" role="status">{{ toastMsg.text }}<button v-if="toastMsg.action" type="button" class="toast-act" @click="runToastAction">{{ toastMsg.action.label }}</button></div></Transition>
</template>
