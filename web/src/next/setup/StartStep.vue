<script setup lang="ts">
// The last step: pick the director's folder, start it with the existing director routes, and show the start live (tmux
// session, Claude Code starting, its questions answered, hello). The server tracks the stages and builds every command.
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import Icon from "../../ui/Icon.vue";
import AnButton from "../ui/AnButton.vue";
import RepoConnect from "./RepoConnect.vue";
import { api } from "../../ui/api";
import type { Launch } from "../../adopt";
import { answersOf, startStages } from "./setup";

const p = defineProps<{ rootLive: boolean; home: string; mac: boolean }>();
interface Info { dir: string; dirError: string | null; session: boolean; launch?: Launch; auth?: { signedIn: boolean | null; error: string | null } | null }

const info = ref<Info | null>(null), asked = ref(false), askedAt = ref(0), tick = ref(Date.now()), busy = ref(false), err = ref("");
const launch = computed(() => (info.value?.launch && info.value.launch.state !== "idle" ? info.value.launch : null));
const failed = computed(() => !p.rootLive && !busy.value && launch.value?.state === "failed");
const running = computed(() => !p.rootLive && !failed.value && !err.value && (busy.value || (asked.value && tick.value - askedAt.value < 15_000) || launch.value?.state === "starting" || launch.value?.state === "waiting"));
const stages = computed(() => startStages(launch.value, p.rootLive, busy.value || (asked.value && tick.value - askedAt.value < 15_000)));
/** "Starting… 12 s": the seconds since the server marked the start (or since the click, until it answers) */
const startWord = computed(() => { const from = launch.value?.startedAt ?? (asked.value ? askedAt.value : 0); return from ? `Starting… ${Math.max(0, Math.floor((tick.value - from) / 1000))} s` : "Starting…"; });
const dialog = computed(() => (p.rootLive || failed.value ? null : (launch.value?.dialog ?? null)));
const answers = computed(() => answersOf(dialog.value));
const shown = computed(() => (info.value?.dir ?? "").replace(p.home, "~"));
/** Claude Code is not signed in (its own `claude auth status` says so): the director cannot start, and the page says what to do. */
const signedOut = computed(() => info.value?.auth?.signedIn === false);
const problem = computed(() => err.value || (failed.value ? launch.value?.error || "The director did not start." : signedOut.value ? (info.value?.auth?.error ?? "Claude Code is not signed in.") : ""));
const waiting = computed(() => (!problem.value && launch.value?.state === "waiting" ? (launch.value.error ?? "") : ""));
const pane = computed(() => (!p.rootLive && !dialog.value && (failed.value || waiting.value) ? (launch.value?.pane ?? "") : ""));
/** nothing to read or answer: one quiet line, no panel around it */
const calm = computed(() => !problem.value && !waiting.value && !dialog.value && !pane.value);

let lastCheck = 0;
async function load() {
  const recheck = signedOut.value && Date.now() - lastCheck > 5000; // signed out: ask Claude Code again now and then, not every second
  if (recheck) lastCheck = Date.now();
  try { info.value = await api<Info>(`v1/panel/director${recheck ? "?check=1" : ""}`); tick.value = Date.now(); if (info.value.launch && info.value.launch.state !== "idle") asked.value = false; } // the server state wins over what this page asked
  catch { /* the next tick asks again */ }
}
async function start() {
  busy.value = true; err.value = "";
  try {
    await api("v1/panel/director/start", { method: "POST", body: { restart: true } }); // no live director here: a session left from an earlier start is closed, not reported
    await load(); asked.value = true; askedAt.value = Date.now();
  } catch (e) { err.value = (e as Error).message || "Could not start the director"; await load(); }
  finally { busy.value = false; }
}
const answering = ref(false);
async function answer(option: string) {
  answering.value = true;
  try { await api("v1/panel/director/answer", { method: "POST", body: { option } }); } catch (e) { err.value = (e as Error).message; }
  finally { await load(); answering.value = false; }
}
let poll: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); poll = setInterval(load, 1000); });
onBeforeUnmount(() => clearInterval(poll));
</script>

<template>
  <div class="su-start">
    <div class="field">
      <span>The director works in its own folder</span>
      <code class="dirline" :title="info?.dir">{{ shown }}</code>
      <small>Your home folder and your ~/.claude stay untouched. Connect a repo later from the map.</small>
    </div>
    <RepoConnect :mac="mac" />
    <ol class="stages" aria-label="Start progress" aria-live="polite">
      <li v-for="(s, i) in stages" :key="s.id" :class="s.state" :data-stage="s.id" :data-state="s.state">
        <span class="mark" aria-hidden="true">
          <Icon v-if="s.state === 'done'" name="check" :size="13" />
          <Icon v-else-if="s.state === 'bad'" name="x" :size="13" />
          <Icon v-else-if="s.state === 'now'" class="spin" name="loader" :size="15" />
          <i v-else />
        </span>
        <span>{{ s.label }}</span>
        <span v-if="i < stages.length - 1" class="wire" aria-hidden="true"><i /></span>
      </li>
    </ol>
    <section class="more" :class="{ calm }" aria-label="Details">
      <p v-if="problem" class="bad" role="alert">{{ problem }}</p>
      <p v-if="signedOut">Open a terminal and run <code>claude auth login</code>, or set <code>CLAUDE_CODE_OAUTH_TOKEN</code>. This page checks again by itself.</p>
      <p v-if="failed && launch?.hint">{{ launch.hint }}</p>
      <p v-if="waiting">{{ waiting }}</p>
      <template v-if="dialog">
        <b>{{ dialog.title }}</b>
        <div class="answers"><AnButton v-for="a in answers" :key="a.id" small :disabled="answering" @click="answer(a.id)">{{ a.label }}</AnButton></div>
      </template>
      <pre v-if="pane" tabindex="0" aria-label="Last lines of the director terminal">{{ pane }}</pre>
      <p v-if="calm" class="quiet">{{ rootLive ? "It is on the map now." : running ? "agentnet answers Claude Code's first questions for you." : "Everything is ready. This starts Claude Code in the director folder, in its own terminal session." }}</p>
    </section>
    <div class="go"><AnButton kind="primary" :disabled="running || rootLive || signedOut" @click="start">{{ rootLive ? "Director is live" : running ? startWord : failed || err ? "Retry" : "Start director" }}</AnButton></div>
  </div>
</template>

<style scoped>
.su-start{display:flex;flex-direction:column;gap:14px;min-height:0;overflow-y:auto}
.field{display:flex;flex-direction:column;gap:6px;flex:none;font:var(--an-font-button-sm)}
.dirline{display:block;padding:9px 12px;border-radius:var(--an-radius-field);background:var(--an-bg);box-shadow:inset 0 0 0 .75px var(--an-ink-14);font:var(--an-font-cell-mono);overflow-wrap:anywhere}
small{font:var(--an-font-small);color:var(--an-muted)}
.stages{flex:none;margin:0;padding:0;list-style:none}
.stages li{position:relative;display:flex;align-items:center;gap:12px;height:44px;padding:0 10px;font:var(--an-font-who)}
.stages li.todo{color:var(--an-muted)}
.mark{position:relative;z-index:1;flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--an-ink-20);color:var(--an-muted)}
.mark i{width:6px;height:6px;border-radius:50%;background:var(--an-ink-20)}
.done .mark{background:var(--an-on);box-shadow:none;color:var(--an-bg);animation:su-pop var(--an-dur-spring) var(--an-ease-spring) both}
.bad .mark{background:var(--an-bad);box-shadow:none;color:var(--an-bg)}
.now .mark{box-shadow:none;color:var(--an-sel)}
.spin{animation:su-spin .9s linear infinite}
.wire{position:absolute;left:21px;top:calc(50% + 14px);width:2px;height:16px;background:var(--an-ink-11)}
.wire i{display:block;width:100%;height:100%;background:var(--an-on);transform:scaleY(0);transform-origin:top;transition:transform var(--an-dur-bar) var(--an-ease-bar)}
.done .wire i{transform:scaleY(1)}
.more{flex:1;display:flex;flex-direction:column;gap:8px;min-height:96px;overflow-y:auto;padding:12px;border-radius:var(--an-radius-tool);background:var(--an-bg);box-shadow:inset 0 0 0 .75px var(--an-ink-12);font:var(--an-font-small)}
.more.calm{background:none;box-shadow:none;padding:0 10px}
.more p{margin:0;overflow-wrap:anywhere}
.more .bad{color:var(--an-bad)}
.more .quiet{color:var(--an-muted)}
.answers{display:flex;flex-wrap:wrap;gap:8px}
pre{flex:1;min-height:64px;margin:0;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--an-font-code);color:var(--an-muted);user-select:text}
.go{display:flex;justify-content:flex-end;flex:none}
.go :deep(.an-btn){min-width:148px;height:44px}
@keyframes su-pop{from{transform:scale(.55);opacity:0}to{transform:scale(1);opacity:1}}
@keyframes su-spin{to{transform:rotate(1turn)}}
@media (prefers-reduced-motion:reduce){.done .mark,.spin{animation:none}.wire i{transition:none}}
</style>
