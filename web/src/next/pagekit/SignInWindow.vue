<script setup lang="ts">
// The sign-in window step of the Connect sheet: a browser window is open on the computer where agentnet runs, and the owner signs in
// there. Every state of docs/api.md "Sign-in window" has its chip, one title, one line and the way on (connections.ts windowLook).
// The state comes from the store (the `sign-in` frame, and the route after a reload), so this part only shows it.
import { computed } from "vue";
import type { SignInView } from "../../../../src/net/browser/types";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import Loading from "../ui/Loading.vue";
import { isThisComputer, windowLook } from "./connections";
import { conn } from "./connectionsStore";

const p = defineProps<{ view: SignInView; label: string; tools: boolean; kept: boolean; typed: boolean; busy: boolean }>();
const emit = defineEmits<{ done: []; cancel: []; close: []; again: []; tools: [] }>();

const here = isThisComputer(location.hostname);
const look = computed(() => windowLook(p.view, p.label, here ? "on this computer" : `on ${p.view.computer}`, { tools: p.tools, kept: p.kept, typed: p.typed }));
/** The three steps of a window that agentnet can see the end of: 0 sign in, 1 check, 2 closed. */
const at = computed(() => (p.view.state === "open" ? 0 : p.view.state === "checking" ? 1 : 2));
const STEPS = ["You sign in, in the window", "agentnet checks the sign-in", "The window closes by itself"];
const waiting = computed(() => look.value.next === "wait");
</script>

<template>
  <div class="step win">
    <div class="mid" :aria-live="'polite'">
      <span class="pic" aria-hidden="true"><Icon name="app-window" :size="22" /></span>
      <span class="stc" :class="look.tone">{{ look.word }}</span>
      <p class="big">{{ look.title }}</p>
      <p v-if="look.note">{{ look.note }}</p>
      <ol v-if="waiting && !typed" class="three">
        <li v-for="(s, i) in STEPS" :key="s" :class="{ now: i === at, past: i < at }">
          <span class="dot"><Icon v-if="i < at" name="check" :size="12" /><Loading v-else-if="i === at" inline /></span>{{ s }}
        </li>
      </ol>
      <p v-if="view.state === 'open' && !here" class="where"><Icon name="monitor" :size="14" />The window is open on {{ view.computer }}, not on this device.</p>
      <p v-if="view.state === 'open' && !here && conn.box.ready">This account's browser lives there. To sign in from this device, connect the account again in this page, as a new account.</p>
    </div>
    <div class="act">
      <template v-if="view.state === 'open'">
        <AnButton :disabled="busy" @click="emit('cancel')">Cancel</AnButton>
        <AnButton :kind="typed ? 'primary' : 'plain'" data-first :disabled="busy" @click="emit('done')">{{ typed ? "Done" : "I have signed in" }}</AnButton>
      </template>
      <AnButton v-else-if="view.state === 'checking'" data-first @click="emit('close')">Close</AnButton>
      <template v-else-if="look.next === 'done'"><AnButton kind="primary" data-first @click="emit('close')">Done</AnButton></template>
      <template v-else>
        <AnButton @click="emit('close')">Close</AnButton>
        <AnButton v-if="look.next === 'tools'" kind="primary" data-first :disabled="busy" @click="emit('tools')">Use {{ label }}'s tools</AnButton>
        <AnButton v-else kind="primary" data-first :disabled="busy" @click="emit('again')">Try again</AnButton>
      </template>
    </div>
  </div>
</template>

<style scoped>
.step{flex:1;min-width:0;display:flex;flex-direction:column;gap:14px}
.mid{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center}
p{margin:0;font:var(--an-font-small);color:var(--an-muted);max-width:44ch;overflow-wrap:anywhere}
.mid .big{font:var(--an-font-reading);color:var(--an-ink)}
.pic{display:grid;place-items:center;width:52px;height:52px;border-radius:50%;background:var(--an-ink-6);color:var(--an-ink)}
.three{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:8px;text-align:left;font:var(--an-font-small);color:var(--an-muted)}
.three li{display:flex;align-items:center;gap:10px}
.three li.now{color:var(--an-ink);font-weight:600}
.dot{display:grid;place-items:center;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--an-ink-12, var(--an-ink-8))}
.past .dot{background:var(--an-on);box-shadow:none;color:var(--an-on-accent)}
.where{display:flex;align-items:center;gap:6px;color:var(--an-ink)}
.act{display:flex;justify-content:flex-end;gap:8px;margin-top:auto}
</style>
