<script setup lang="ts">
// One team (TeamInspector.swift): People, Tasks, Channel, read every 5 s. A write shows at once and reads again.
// Archive asks first. The lead is changed from a person's row.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { loadTeams, net, type Team, type TeamTask } from "../../net";
import { api, writeRefused } from "../../ui/api";
import Icon from "../../ui/Icon.vue";
import Seg from "../ui/Seg.vue";
import AnButton from "../ui/AnButton.vue";
import CapButton from "../ui/CapButton.vue";
import Menu from "../ui/Menu.vue";
import Pill from "../ui/Pill.vue";
import Empty from "../ui/Empty.vue";
import Loading from "../ui/Loading.vue";
import type { MenuItem } from "../ui/menu";
import Confirm from "../pagekit/Confirm.vue";
import Globe from "../pagekit/Globe.vue";
import { ago } from "../pagekit/format";
import { doingLine } from "../agentRow";
import { shell } from "../shell/state";
import { isGone, ROOT, stateColor, stateWord } from "../agents/agent";
import { peopleOrder, TASK_OPS, taskOps, taskWord, type TaskOp } from "./inspect";

const p = defineProps<{ id: string }>();
defineEmits<{ close: [] }>();
interface TeamMsg { id: number; from: string; kind: string; subject: string | null; body: string; at: number }
interface Detail { team: Team; tasks: TeamTask[]; channel: TeamMsg[] }
const data = ref<Detail | null>(null), error = ref(""), busy = ref(false);
const path = (rest = "") => `v1/panel/teams/${encodeURIComponent(p.id)}${rest}`;
let asked = 0;
async function load() {
  if (document.hidden) return;
  const id = p.id, n = ++asked;
  try { const d = await api<Detail>(path()); if (id === p.id && n === asked) { data.value = d; error.value = ""; } }
  catch (e) { if (id === p.id && n === asked) error.value = (e as Error).message; }
}
/** One write: its answer shows at once, the next read confirms it. */
async function write<T>(rest: string, body: unknown, take?: (r: T) => void): Promise<boolean> {
  busy.value = true; error.value = "";
  try { const r = await api<T>(path(rest), { method: "POST", body }); asked++; take?.(r); await load(); void loadTeams(); return true; }
  catch (e) { error.value = (e as Error).message; return false; }
  finally { busy.value = false; }
}
const team = computed(() => data.value?.team ?? null);
const live = (n: string) => Object.values(net.agents).find((a) => a.name === n && !isGone(a)) ?? null;
const people = computed(() => (team.value ? peopleOrder(team.value.members, team.value.lead) : []));
const openTasks = computed(() => data.value?.tasks.filter((t) => t.status !== "done").length ?? 0);
const canWrite = computed(() => !writeRefused.value && team.value?.state === "active");
const openAgent = (n: string) => { const a = live(n); if (a) shell.inspector = { kind: "agent", id: a.id }; };

type Tab = "people" | "tasks" | "channel";
const TABS = [["people", "People"], ["tasks", "Tasks"], ["channel", "Channel"]] as const;
const tab = ref<Tab>("people");

// ----- head and people -----
const more = ref<HTMLElement | null>(null), moreOpen = ref(false), confirm = ref(false);
const headItems: MenuItem[] = [{ label: "Archive Team…", icon: "trash", danger: true, run: () => { confirm.value = true; } }];
const personAt = ref<{ x: number; y: number } | null>(null), person = ref("");
const personItems = computed<MenuItem[]>(() => [
  { label: "Show Details", icon: "info", disabled: !live(person.value), run: () => openAgent(person.value) },
  person.value === team.value?.lead
    ? { label: "Remove as Lead", sep: true, disabled: !canWrite.value, run: () => void write("", { lead: "" }) }
    : { label: "Make Lead", sep: true, disabled: !canWrite.value || person.value === ROOT, run: () => void write("", { lead: person.value }) },
]);
function personMenu(n: string, e: MouseEvent) {
  person.value = n;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  personAt.value = e.type === "contextmenu" ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 4 };
}
async function archive() { confirm.value = false; if (await write("/archive", {})) shell.inspector = null; }

// ----- tasks -----
const newTask = ref("");
const took = (r: { tasks: TeamTask[] }) => { if (data.value) data.value = { ...data.value, tasks: r.tasks }; };
async function addTask() {
  const text = newTask.value.trim();
  if (!text || busy.value) return;
  if (await write("/tasks", { text }, took)) newTask.value = "";
}
const op = (t: TeamTask, o: TaskOp) => void write(`/tasks/${t.id}/${o}`, {}, took);

// ----- channel -----
const message = ref(""), list = ref<HTMLElement | null>(null);
const toEnd = () => { if (list.value) list.value.scrollTop = list.value.scrollHeight; };
async function send() {
  const body = message.value.trim();
  if (!body || busy.value) return;
  if (await write("/messages", { body, kind: "info" })) { message.value = ""; await nextTick(); toEnd(); }
}
function enter(e: KeyboardEvent) { if (e.shiftKey || e.isComposing) return; e.preventDefault(); void send(); }
watch(tab, async (t) => { if (t === "channel") { await nextTick(); toEnd(); } });
watch(() => data.value?.channel.at(-1)?.id, async () => { const el = list.value; const atEnd = !el || el.scrollHeight - el.scrollTop - el.clientHeight < 24; await nextTick(); if (atEnd) toEnd(); });

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(load, 5000); });
onBeforeUnmount(() => clearInterval(timer));
watch(() => p.id, () => { data.value = null; error.value = newTask.value = message.value = ""; confirm.value = moreOpen.value = false; tab.value = "people"; void load(); });
</script>

<template>
  <div class="ti" :aria-label="team ? `Team ${team.name}` : 'Team details'">
    <template v-if="team && data">
      <header>
        <div class="name">
          <Icon name="users" :size="15" /><h2>{{ team.name }}</h2>
          <Pill v-if="team.state !== 'active'" tone="warn">{{ team.state }}</Pill>
          <span ref="more" class="end"><CapButton icon="ellipsis" label="Team actions" :disabled="!canWrite" @click="moreOpen = !moreOpen" /></span>
          <CapButton icon="x" label="Close details" @click="$emit('close')" />
        </div>
        <p v-if="team.goal" class="goal">{{ team.goal }}</p>
        <p class="facts"><span v-if="team.lead">Lead {{ team.lead }}</span><span>{{ team.members.length }} {{ team.members.length === 1 ? "member" : "members" }}</span><span>{{ openTasks }} open {{ openTasks === 1 ? "task" : "tasks" }}</span></p>
      </header>
      <div class="top"><Seg v-model="tab" :items="TABS" fill label="Team sections" /></div>

      <div v-if="tab === 'people'" class="scroll" role="tabpanel">
        <ul class="people">
          <li v-for="m in people" :key="m">
            <button type="button" class="who" :title="live(m) ? `Show ${m}` : `${m} is not live`" @click="openAgent(m)" @contextmenu.prevent="personMenu(m, $event)">
              <Globe :name="m" :size="24" />
              <span class="two"><span class="line"><b>{{ m }}</b><span v-if="m === team.lead" class="lead">lead</span></span><span class="sub">{{ live(m) ? doingLine(live(m)!) || "No current step" : "not live" }}</span></span>
              <span v-if="live(m)" class="state" :style="{ color: stateColor(live(m)!) }">{{ stateWord(live(m)!) }}</span>
            </button>
            <CapButton icon="ellipsis" :label="`${m} actions`" @click="personMenu(m, $event)" />
          </li>
        </ul>
        <section v-if="team.past?.length"><h3>Left</h3><p v-for="m in team.past" :key="m" class="past">{{ m }}</p></section>
      </div>

      <template v-else-if="tab === 'tasks'">
        <div class="scroll" role="tabpanel">
          <ul v-if="data.tasks.length" class="tasks">
            <li v-for="t in data.tasks" :key="t.id" :class="t.status" :data-task="t.id">
              <span class="mark" role="img" :aria-label="taskWord(t.status)"><Icon :name="t.status === 'done' ? 'circle-check' : t.status === 'in_progress' ? 'loader' : 'circle'" :size="14" /></span>
              <span class="two"><span class="text">{{ t.text }}</span><span class="sub">{{ t.owner ? `Owner ${t.owner}` : "Unclaimed" }}</span>
                <span v-if="taskOps(t).length" class="ops"><AnButton v-for="o in taskOps(t)" :key="o" small :disabled="busy || !canWrite" @click="op(t, o)">{{ TASK_OPS[o] }}</AnButton></span>
              </span>
            </li>
          </ul>
          <Empty v-else icon="check" title="No tasks" />
        </div>
        <form class="add" @submit.prevent="addTask">
          <input v-model="newTask" placeholder="New task" aria-label="New task" maxlength="200" autocomplete="off" :disabled="!canWrite" />
          <AnButton type="submit" small :disabled="!newTask.trim() || busy || !canWrite">Add</AnButton>
        </form>
      </template>

      <template v-else>
        <div ref="list" class="scroll channel" role="tabpanel">
          <ul v-if="data.channel.length">
            <li v-for="m in data.channel" :key="m.id">
              <div class="line"><b>{{ m.from }}</b><span class="kind">{{ m.kind }}</span><span class="ago">{{ ago(m.at, net.now) }}</span></div>
              <p v-if="m.subject && !m.body.startsWith(m.subject)" class="subject">{{ m.subject }}</p>
              <p class="msg">{{ m.body }}</p>
            </li>
          </ul>
          <Empty v-else icon="send" title="No messages" />
        </div>
        <form class="add" @submit.prevent="send">
          <textarea v-model="message" rows="1" placeholder="Message the team" aria-label="Message the team" :disabled="!canWrite" @keydown.enter="enter" />
          <AnButton type="submit" small :disabled="!message.trim() || busy || !canWrite">Send</AnButton>
        </form>
      </template>
      <p v-if="error" class="err" role="alert">{{ error }}</p>
    </template>
    <template v-else>
      <header><div class="name"><h2>Team</h2><span class="end"><CapButton icon="x" label="Close details" @click="$emit('close')" /></span></div></header>
      <div class="scroll"><Empty v-if="error" icon="users" title="Team not found" :hint="error" /><Loading v-else :rows="5" /></div>
    </template>
    <Menu :open="moreOpen" :anchor="more" :items="headItems" label="Team actions" @close="moreOpen = false" />
    <Menu :open="!!personAt" :at="personAt" :items="personItems" :label="`${person} actions`" @close="personAt = null" />
    <Confirm :open="confirm" :anchor="more" title="Archive this team?" note="Members stay live; the team leaves the map." action="Archive" danger @yes="archive" @close="confirm = false" />
  </div>
</template>

<style scoped>
.ti{display:flex;flex-direction:column;flex:1;min-height:0}
header{display:flex;flex-direction:column;gap:4px;padding:14px 14px 0;flex:none}
.name{display:flex;align-items:center;gap:8px;min-width:0}
h2{margin:0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-card-title-lg)}
.end{margin-left:auto;display:inline-flex}
.goal{margin:0;max-height:5.4em;overflow-y:auto;font:var(--an-font-small);color:var(--an-muted);overflow-wrap:anywhere;scrollbar-width:none}
.facts{display:flex;flex-wrap:wrap;gap:4px 10px;margin:0;font:var(--an-font-note);color:var(--an-muted)}
.top{padding:14px;flex:none}
.scroll{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0;padding:0 14px 14px;overflow-y:auto;overflow-x:hidden;scrollbar-width:none}
ul{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.people li{display:flex;align-items:center;gap:4px;border-top:1px solid var(--an-ink-6)}
.who{display:flex;flex:1;align-items:center;gap:10px;min-width:0;min-height:48px;padding:6px 0;border:0;background:none;text-align:left;cursor:pointer}
.two{display:flex;flex:1;flex-direction:column;gap:2px;min-width:0}
.line{display:flex;align-items:baseline;gap:6px;min-width:0}
b{font:var(--an-font-chat-title);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lead{flex:none;padding:2px 7px;border-radius:999px;background:var(--an-soft-sel);color:var(--an-sel);font:var(--an-font-pill)}
.sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-note);color:var(--an-muted)}
.state{flex:none;font:var(--an-font-button-sm)}
section{display:flex;flex-direction:column;gap:4px}
h3{margin:0;font:var(--an-font-nav-head);color:var(--an-muted)}
.past{margin:0;font:var(--an-font-small);color:var(--an-muted)}
.tasks li{display:flex;gap:9px;padding:8px 0;border-top:1px solid var(--an-ink-6)}
.mark{flex:none;margin-top:1px;color:var(--an-muted)}
.done .mark{color:var(--an-on)}
.in_progress .mark{color:var(--an-sel)}
.text{font:var(--an-font-cell);overflow-wrap:anywhere}
.done .text{color:var(--an-muted);text-decoration:line-through}
.ops{display:flex;flex-wrap:wrap;gap:6px;padding-top:5px}
.channel li{display:flex;flex-direction:column;gap:2px;padding:6px 0}
.channel ul{margin-top:auto}
.kind{flex:none;font:var(--an-font-chip);color:var(--an-muted)}
.ago{flex:none;margin-left:auto;font:var(--an-font-meta);color:var(--an-muted)}
.subject{margin:0;font:var(--an-font-mode);overflow-wrap:anywhere}
.msg{margin:0;font:var(--an-font-small);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
.add{display:flex;align-items:flex-end;gap:8px;padding:12px;flex:none}
input,textarea{flex:1;min-width:0;height:32px;padding:0 11px;border:0;border-radius:var(--an-radius-field);background:var(--an-ink-7);color:var(--an-ink);font:var(--an-font-small)}
textarea{field-sizing:content;height:auto;min-height:32px;max-height:96px;padding:7px 11px;resize:none}
.err{margin:0;padding:0 14px 10px;font:var(--an-font-small);color:var(--an-bad);flex:none}
</style>
