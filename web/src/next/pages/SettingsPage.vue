<script setup lang="ts">
// Settings (agentnet-mac Sources/Screens/Admin/SettingsScreen.swift): two grouped forms. Updates, appearance and the
// service on the left; the director, the Claude account, pairing and the danger zone on the right. In the desktop app
// a second scope, This Mac, shows part G's form.
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch, type Component } from "vue";
import "../pagekit/kit.css";
import PageFrame from "./PageFrame.vue";
import Toast from "../pagekit/Toast.vue";
import FormSection from "../pagekit/FormSection.vue";
import FormRow from "../pagekit/FormRow.vue";
import Sheet from "../pagekit/Sheet.vue";
import Confirm from "../pagekit/Confirm.vue";
import Chips from "../pagekit/Chips.vue";
import Seg from "../ui/Seg.vue";
import Pill from "../ui/Pill.vue";
import AnButton from "../ui/AnButton.vue";
import Icon from "../../ui/Icon.vue";
import UpdateNotes from "../../components/UpdateNotes.vue";
import ClaudeAccount from "../../components/AgentnetImportAccount.vue";
import { api, toast } from "../../ui/api";
import { useUpdate } from "../../ui/useUpdate";
import { STEP_LABEL } from "../../ui/update";
import { themePref, setThemePref, type ThemePref } from "../../theme";
import { officeBlur, setOfficeBlur } from "../../office3d/prefs";
import { net } from "../../net";
import { nextRoute, pageHash } from "../router"; // G:
import { settingsScope } from "./settings/service"; // G:
import { openChat } from "../pagekit/open";
import { directorState, finished, folderText, headText, releaseLine, resultText, triageText, updating, vee, type Director, type Health } from "../pagekit/settings";

// This Mac exists only in the desktop app, and its form is part G's file
type Load = () => Promise<{ default: Component }>;
const mac = Object.values(import.meta.glob<{ default: Component }>("./settings/ThisMac.vue"))[0] as Load | undefined;
const ThisMac = mac && "agentnetDesktop" in window ? defineAsyncComponent(mac) : null;
const SCOPES = [["server", "agentnet"], ["mac", "This Mac"]] as const;
const scope = ref<"server" | "mac">("server");
// G: ⌘, and the app menu ask for a scope with ?scope=, used once so the same ask works again
watch(nextRoute, (r) => { const want = settingsScope(r, !!ThisMac); if (want) { scope.value = want; history.replaceState(history.state, "", pageHash("settings")); } }, { immediate: true });
const THEMES = [["system", "System"], ["light", "Light"], ["dark", "Dark"]] as const;
const ONOFF = [["on", "On"], ["off", "Off"]] as const;

const u = useUpdate();
const st = computed(() => u.m.value.status), phase = computed(() => u.m.value.phase);
const health = ref<Health | null>(null), dir = ref<Director | null>(null);
const loadDir = () => api<Director>("v1/panel/director").then((d) => { dir.value = d; }, () => {});
onMounted(() => { api<Health>("v1/health").then((h) => { health.value = h; }, () => {}); void loadDir(); });
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { timer = setInterval(() => { if (!document.hidden) void loadDir(); }, 15_000); });
onBeforeUnmount(() => clearInterval(timer));

const whyNoCheck = computed(() => (!u.canCheck.value ? "Checking works only from the machine agentnet runs on, or from the root agent." : st.value && !st.value.checkEnabled ? "The release check is off (AGENTNET_UPDATE_CHECK=0)." : ""));
const notesOpen = ref(false);
const releaseUrl = computed(() => (st.value?.releaseUrl?.startsWith("https://") ? st.value.releaseUrl : ""));
const updateBtn = ref<HTMLElement | null>(null);
async function startUpdate() { await u.start(); }
const resetBtn = ref<HTMLElement | null>(null), askReset = ref(false), resetting = ref(false);
async function reset() {
  askReset.value = false;
  if (resetting.value) return;
  resetting.value = true;
  try { await api("v1/panel/director/reset", { method: "POST" }); toast("Director reset. Set it up again on the Agents page."); location.hash = "#/agents"; }
  catch (e) { toast((e as Error).message || "Could not reset the director"); }
  finally { resetting.value = false; }
}
const tools = computed(() => Object.entries(dir.value?.tools ?? {}).filter(([, ok]) => ok).map(([k]) => k).sort());
const reload = () => location.reload();
const host = location.host;
</script>

<template>
  <PageFrame title="Settings">
    <template #summary><template v-if="scope === 'server' && st"><b class="an-num">{{ vee(st.current) }}</b> · {{ headText(st) }}</template><template v-else-if="scope === 'mac'">This Mac</template></template>
    <template v-if="ThisMac" #actions><Seg v-model="scope" :items="SCOPES" label="Scope" /></template>
    <component :is="ThisMac" v-if="scope === 'mac' && ThisMac" />
    <div v-else class="cols">
      <div class="form an-glass">
        <FormSection title="Updates" icon="rotate-ccw">
          <div class="head"><b class="an-num">{{ vee(st?.current) }}</b><span>{{ releaseLine(st, net.now) }}</span><Pill v-if="st" :tone="st.available ? 'warn' : 'ok'">{{ st.available ? `${vee(st.latest)} available` : "Up to date" }}</Pill></div>
          <FormRow label="Check for new releases" code="AGENTNET_UPDATE_CHECK"><span class="an-k-muted">{{ st ? (st.checkEnabled ? "On" : "Off") : "–" }}</span></FormRow>
          <FormRow label="Update by itself" :code="st?.auto?.enabled ? `AGENTNET_AUTO_UPDATE, at ${String(st.auto.hour).padStart(2, '0')}:00` : 'AGENTNET_AUTO_UPDATE'"><span class="an-k-muted">{{ st ? (st.auto?.enabled ? "On" : "Off") : "–" }}</span></FormRow>
          <FormRow label="Runs as" hint="How agentnet restarts after an update"><code>{{ st?.mode ?? "–" }}</code></FormRow>
          <div v-if="updating(phase) || finished(phase)" class="run" role="status">
            <ol><li v-for="s in u.m.value.steps" :key="s.id" :class="s.state"><Icon :name="s.state === 'ok' ? 'circle-check' : s.state === 'failed' ? 'circle-x' : s.state === 'running' ? 'loader' : 'circle'" :size="12" :class="{ spin: s.state === 'running' }" />{{ STEP_LABEL[s.id] }}</li></ol>
            <code v-if="u.m.value.log">{{ u.m.value.log }}</code>
            <p v-if="phase === 'restarting'">Waiting for agentnet to come back.</p>
            <p v-if="phase === 'lost'" class="an-k-bad">agentnet has not answered for 90 s. Check the service on the server.</p>
            <p v-if="finished(phase)"><b>{{ resultText(phase, u.m.value.to, u.m.value.result?.reason) }}</b> {{ u.m.value.result?.hint }}</p>
          </div>
          <p v-if="u.m.value.error || st?.error" class="an-k-muted an-k-bad err" role="alert">{{ u.m.value.error || `Last check failed: ${st?.error}` }}</p>
          <p v-if="whyNoCheck || (st?.available && st.web.blocked)" class="an-k-muted err">{{ whyNoCheck || st?.web.blocked?.hint }}</p>
          <div class="act">
            <AnButton small icon="file-text" :disabled="!st || (!st.notes && !releaseUrl)" @click="notesOpen = true">Release Notes</AnButton>
            <span class="an-k-grow" />
            <template v-if="finished(phase)"><AnButton v-if="phase === 'done'" small kind="primary" @click="reload">Reload</AnButton><AnButton small @click="u.dispatch({ type: 'dismiss' })">Dismiss</AnButton></template>
            <AnButton small :disabled="u.checking.value || !!whyNoCheck" @click="u.check()">{{ u.checking.value ? "Checking…" : "Check Now" }}</AnButton>
            <span v-if="phase === 'available' || phase === 'confirm' || phase === 'blocked'" ref="updateBtn"><AnButton small kind="primary" :disabled="phase === 'blocked'" @click="u.dispatch({ type: 'ask' })">Update to {{ vee(st?.latest) }}…</AnButton></span>
          </div>
          <template #note>These come from the service's environment; changing them needs a restart.</template>
        </FormSection>
        <FormSection title="Appearance" icon="sliders">
          <FormRow label="Theme"><Seg :model-value="themePref" :items="THEMES" label="Theme" @update:model-value="setThemePref($event as ThemePref)" /></FormRow>
          <FormRow label="3D office blur" hint="Soft blur at the top and bottom of the 3D office"><Seg :model-value="officeBlur ? 'on' : 'off'" :items="ONOFF" label="3D office blur" @update:model-value="setOfficeBlur($event === 'on')" /></FormRow>
          <FormRow label="Motion"><span class="an-k-muted">Follows Reduce Motion</span></FormRow>
          <a class="row" href="#/old/office"><span><span>3D office</span><small>Opens on the old screens</small></span><Icon name="arrow-up-right" :size="14" /></a>
          <template #note>Saved on this device.</template>
        </FormSection>
        <FormSection title="Service" icon="cpu">
          <FormRow label="Version" :hint="health?.api != null ? `API ${health.api}, works with clients from API ${health.minClientApi ?? health.api}` : ''"><span class="an-num">{{ vee(health?.version) }}</span></FormRow>
          <FormRow label="Address"><code>{{ host }}</code></FormRow>
          <FormRow label="Data folder" code="AGENTNET_HOME"><code class="path">{{ health?.home ?? "–" }}</code></FormRow>
          <FormRow v-if="health?.features?.length" :label="`Features on (${health.features.length})`"><Chips :items="health.features" /></FormRow>
          <template #note>Read only. Nothing secret is shown here.</template>
        </FormSection>
      </div>
      <div class="form an-glass">
        <FormSection title="Director" icon="user">
          <FormRow label="Runs in" :code="[folderText(dir?.dir, dir?.home), dir?.sessionName ? `tmux session ${dir.sessionName}` : ''].filter(Boolean).join(' · ')"><Pill v-if="dir" :tone="directorState(dir).tone">{{ directorState(dir).text }}</Pill></FormRow>
          <FormRow label="Prompt triage" hint="Sorts each request before work starts"><b :class="{ on: dir?.triage === 'ok' || dir?.triage === 'on' }">{{ dir ? triageText(dir.triage) : "–" }}</b></FormRow>
          <FormRow label="Repos it can see" hint="Folders with a git repo under its folder"><span class="an-num">{{ dir?.precheck?.repos ?? "–" }}</span></FormRow>
          <FormRow v-if="tools.length" label="Tools on this machine"><Chips :items="tools" /></FormRow>
          <p v-if="dir?.dirError || (dir && !dir.root && dir.launch?.error)" class="an-k-muted an-k-bad err" role="alert">{{ dir.dirError || dir.launch?.error }}</p>
          <div class="act"><span class="an-k-grow" /><a class="link" href="#/agents?setup=1">Set Up Again</a><AnButton small :disabled="!dir?.root" @click="openChat('root')">Open Its Window</AnButton></div>
        </FormSection>
        <FormSection title="Claude account" icon="lock">
          <div class="account"><ClaudeAccount /></div>
        </FormSection>
        <FormSection title="Pairing and devices" icon="plug">
          <a class="row" href="#/old/asks/pairing"><span><span>Approve a new app</span><small>Pairing requests, on the old screens</small></span><Icon name="arrow-up-right" :size="14" /></a>
          <a class="row" href="#/old/settings/devices"><span><span>Paired devices</span><small>Revoke an app, on the old screens</small></span><Icon name="arrow-up-right" :size="14" /></a>
        </FormSection>
        <FormSection v-if="health?.deprecations?.length" title="Deprecated setting" icon="triangle-alert">
          <FormRow v-for="d in health.deprecations" :key="d" :label="d" />
        </FormSection>
        <FormSection title="Danger zone" icon="trash" danger>
          <FormRow label="Reset director" hint="Stops the director if it runs, forgets its folder and session, and shows the first-run setup again. Agents, teams, tasks and scores are kept. Conversation files stay on disk.">
            <span ref="resetBtn"><AnButton small kind="danger" :disabled="resetting" @click="askReset = true">Reset Director…</AnButton></span>
          </FormRow>
        </FormSection>
      </div>
    </div>
    <Confirm :open="askReset" :anchor="resetBtn" title="Reset the director?" note="The director stops, its folder and session are forgotten, and setup starts again on Agents." action="Reset Director" danger @yes="reset" @close="askReset = false" />
    <Confirm :open="phase === 'confirm'" :anchor="updateBtn" :title="`Update the server to ${vee(st?.latest)}?`" note="The server restarts at the end; agents keep running." action="Update" @yes="startUpdate" @close="u.dispatch({ type: 'cancel' })" />
    <Sheet :open="notesOpen" :width="560" :height="480" label="Release notes" @close="notesOpen = false">
      <h2 class="an-k-title">Release notes {{ vee(st?.latest ?? st?.current) }}</h2>
      <div class="notes"><UpdateNotes :md="st?.notes ?? ''" /></div>
      <div class="act"><a v-if="releaseUrl" class="link" :href="releaseUrl" target="_blank" rel="noopener noreferrer">Open on the Web</a><span class="an-k-grow" /><AnButton kind="primary" @click="notesOpen = false">Done</AnButton></div>
    </Sheet>
    <Toast />
  </PageFrame>
</template>

<style scoped>
.cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:var(--an-space-gap);flex:1;min-width:0;min-height:0}
/* each form scrolls inside itself when the window is short; the head never moves */
.form{display:flex;flex-direction:column;gap:16px;min-height:0;padding:16px;overflow:auto;overscroll-behavior:contain;border-radius:var(--an-radius-card)}
.head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;padding:10px 0;border-bottom:1px solid var(--an-ink-8)}
.head b{font:700 22px/1.2 var(--an-sans)} /* SettingsScreen.swift updatesSection */
.head span:not(:last-child){flex:1 1 180px;font:var(--an-font-note);color:var(--an-muted)}
.head+.an-fr{border-top:0}
.err{padding:6px 0}
.act{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-height:44px;border-top:1px solid var(--an-ink-8)}
.link{display:inline-flex;align-items:center;min-height:32px;color:var(--an-sel);font:var(--an-font-button-sm);text-decoration:none}
.on{color:var(--an-on)}
code{font:var(--an-font-chip);overflow-wrap:anywhere}
.path{user-select:all}
.run{display:flex;flex-direction:column;gap:6px;padding:8px 0;border-top:1px solid var(--an-ink-8)}
.run ol{display:flex;flex-wrap:wrap;gap:4px 12px;margin:0;padding:0;list-style:none}
.run li{display:flex;align-items:center;gap:5px;font:var(--an-font-note);color:var(--an-muted)}
.run li.ok{color:var(--an-on)}.run li.failed{color:var(--an-bad)}.run li.running{color:var(--an-ink)}
.run p{margin:0;font:var(--an-font-small)}
.run code{padding:8px;border-radius:var(--an-radius-field);background:var(--an-ink-6)}
.spin{animation:spin 1s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.spin{animation:none}}
.account{padding:10px 0}
/* The shared account part keeps its old accent; here its filled button takes the new primary look. */
.account :deep(.ac-b:not(.ghost)){background:var(--an-ink);color:var(--an-bg)}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:44px;color:var(--an-ink);font:var(--an-font-small);text-decoration:none}
.row>span{display:flex;flex-direction:column;gap:2px;padding:6px 0}
.row small{font:var(--an-font-note);color:var(--an-muted)}
.row+.row,.an-fr+.row{border-top:1px solid var(--an-ink-8)}
.notes{flex:1;min-height:0;overflow:auto;font:var(--an-font-small);line-height:1.6}
</style>
