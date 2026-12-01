<script setup lang="ts">
// The reading pane of one ask (AsksScreen.swift AskDetail): a question with its answer buttons pinned under the text,
// a report with Mark as Read, or what the owner asked with its steps.
import { computed, ref } from "vue";
import Reading from "./Reading.vue";
import Pill from "../ui/Pill.vue";
import DetailRow from "../ui/DetailRow.vue";
import AnButton from "../ui/AnButton.vue";
import Icon from "../../ui/Icon.vue";
import { api, toast } from "../../ui/api";
import { answerCheck, net } from "../../net";
import { openAgent, openChat } from "./open";
import { ago, dateTime } from "./format";
import { GOAL_LINE, GOAL_WORD, stepsDone, tagTone, type AskRow, type Goal, type GoalItem } from "./asks";

const p = defineProps<{ row: AskRow }>();
const emit = defineEmits<{ read: [number]; answered: []; reload: []; copy: [] }>();
const note = ref(""), missing = ref(""), busy = ref(false);
const when = computed(() => { const a = ago(p.row.at, net.now); return a === "now" ? a : a + " ago"; });
const known = (name: string) => Object.values(net.agents).some((a) => a.name === name);

async function answer(option: string) {
  if (busy.value) return; busy.value = true;
  const e = await answerCheck(p.row.check!.id, option, note.value); busy.value = false;
  toast(e || `Answered: ${option}`); if (!e) emit("answered");
}
async function post(path: string, body: unknown, ok: string) {
  try { await api(path, { method: "POST", body }); toast(ok); emit("reload"); } catch (e) { toast((e as Error).message); }
}
const mark = (i: GoalItem, m: string) => post(`v1/panel/items/${i.id}/mark`, { mark: m }, m === "clear" ? "Mark removed" : "Root is told");
async function sendMissing(g: Goal) {
  const text = missing.value.trim(); if (!text) return;
  await post(`v1/panel/goals/${g.id}/missing`, { text }, "Added, root is told"); missing.value = "";
}
const heart = (g: Goal) => post(`v1/panel/goals/${g.id}/heart`, {}, "Saved as liked");
const ICON = { done: "circle-check", doing: "loader", dropped: "minus", open: "circle" } as const;
const icon = (s: string) => ICON[s as keyof typeof ICON] ?? "circle";
</script>

<template>
  <Reading>
    <template #head>
      <span class="an-k-grow">{{ row.who === "You" ? "You asked" : `${row.who} · ${row.tag}` }} · {{ when }}</span>
      <Pill :tone="tagTone(row.tag)" :dot="false">{{ row.tag }}</Pill>
    </template>

    <template v-if="row.check">
      <h2 class="an-k-title">{{ row.check.question }}</h2>
      <p v-if="row.check.detail" class="an-k-body an-k-muted">{{ row.check.detail }}</p>
      <div><DetailRow label="From">{{ row.check.agent }}</DetailRow><DetailRow label="Asked">{{ dateTime(row.check.createdAt) }}</DetailRow></div>
    </template>

    <template v-else-if="row.msg">
      <h2 class="an-k-title">{{ row.msg.subject || `Report from ${row.msg.from}` }}</h2>
      <p class="an-k-body">{{ row.msg.body }}</p>
      <div><DetailRow label="From">{{ row.msg.from }}</DetailRow><DetailRow label="Sent">{{ dateTime(row.msg.at) }}</DetailRow></div>
      <p class="an-k-muted"><b>Mark as read</b> hides this report on this device.<br /><b>Open {{ row.msg.from }}</b> shows the agent and its trail.</p>
    </template>

    <template v-else-if="row.goal">
      <blockquote class="bubble">{{ row.goal.text }}</blockquote>
      <div>
        <DetailRow label="Group">{{ row.goal.status === "done" ? "Done" : "Waiting on an agent" }}</DetailRow>
        <DetailRow label="State">{{ GOAL_WORD[row.goal.status] }}</DetailRow>
        <DetailRow label="Asked">{{ when }}<template v-if="row.goal.source">, in the chat with {{ row.goal.source }}</template></DetailRow>
        <DetailRow v-if="row.goal.links.length" label="Worked on by">{{ row.goal.links.map((l) => l.agent).join(", ") }}</DetailRow>
      </div>
      <p class="an-k-muted" :class="{ 'an-k-bad': row.goal.status === 'stuck' }">{{ GOAL_LINE[row.goal.status] }}</p>
      <p v-if="row.goal.coverage.length" class="cov" role="note"><Icon name="triangle-alert" :size="14" /><span>No step covers: {{ row.goal.coverage.map((w) => `“${w}”`).join(", ") }}. Root was told.</span></p>
      <template v-if="row.goal.items.length">
        <h3 class="sub">{{ stepsDone(row.goal) }}</h3>
        <ul class="items" aria-label="Steps">
          <li v-for="i in row.goal.items" :key="i.id" :class="i.status">
            <Icon :name="icon(i.status)" :size="15" :label="i.status" />
            <div class="an-k-grow">
              <span class="t">{{ i.text }}</span>
              <span v-if="i.agent" class="an-k-dim">{{ i.agent }}, step {{ i.step_n }}</span>
              <span v-if="i.proof" class="an-k-dim an-k-mono">{{ i.proof }}</span>
              <span v-if="i.drop_reason" class="an-k-dim">{{ i.drop_reason }}</span>
              <span class="an-k-wrap">
                <template v-if="i.mark && i.mark !== 'missing'"><Pill tone="warn" :dot="false">{{ i.mark }}</Pill><AnButton small @click="mark(i, 'clear')">Undo</AnButton></template>
                <template v-else-if="!i.mark && i.status !== 'dropped'"><AnButton small @click="mark(i, 'wrong')">Wrong</AnButton><AnButton small @click="mark(i, 'unwanted')">Not wanted</AnButton></template>
              </span>
            </div>
          </li>
        </ul>
      </template>
      <p v-else class="an-k-muted">No steps yet: no agent has picked this up.</p>
      <form class="an-k-row" @submit.prevent="sendMissing(row.goal)">
        <input v-model="missing" class="an-k-field" maxlength="200" placeholder="Something missing? Say what" aria-label="What is missing" />
        <AnButton type="submit" icon="plus" :disabled="!missing.trim()">Add</AnButton>
      </form>
      <div class="an-k-wrap">
        <AnButton v-if="row.goal.source && known(row.goal.source)" kind="primary" @click="openChat(row.goal.source)">Open the chat with {{ row.goal.source }}</AnButton>
        <AnButton @click="emit('copy')">Copy text</AnButton>
        <AnButton small icon="sparkles" :aria-pressed="!!row.goal.note?.includes('♥')" @click="heart(row.goal)">{{ row.goal.note?.includes("♥") ? "Liked" : "I like this work" }}</AnButton>
      </div>
      <p class="an-k-muted"><b>Wrong / Not wanted</b> marks one step and tells root.<br /><b>Add</b> tells root what is missing.<br /><b>I like this work</b> saves it as liked.</p>
      <p v-if="row.goal.note" class="an-k-muted">{{ row.goal.note }}</p>
    </template>

    <template v-if="row.check || row.msg" #foot>
      <template v-if="row.check">
        <textarea v-model="note" class="an-k-field note" rows="1" :placeholder="`Note for ${row.check.agent} (optional)`" aria-label="Note" />
        <div class="an-k-wrap">
          <AnButton v-for="o in row.check.options" :key="o.label" class="answer" :kind="o.tone === 'good' ? 'primary' : o.tone === 'bad' ? 'danger' : 'plain'" :icon="o.tone === 'good' ? 'check' : o.tone === 'bad' ? 'x' : 'circle'" :disabled="busy" @click="answer(o.label)">{{ o.label }}</AnButton>
        </div>
      </template>
      <div v-else-if="row.msg" class="an-k-row">
        <AnButton kind="primary" icon="check" @click="row.msg.id != null && emit('read', row.msg.id)">Mark as Read</AnButton>
        <AnButton class="an-k-grow" @click="openAgent(row.msg.from)">Open {{ row.msg.from }}</AnButton>
      </div>
    </template>
  </Reading>
</template>

<style scoped>
.bubble{margin:0;align-self:stretch;padding:12px 14px;border-radius:var(--an-radius-card) var(--an-radius-card) 4px var(--an-radius-card);background:var(--an-ink-8);font:var(--an-font-chat);white-space:pre-wrap;overflow-wrap:anywhere}
.cov{display:flex;gap:8px;margin:0;font:var(--an-font-small);color:var(--an-pend)}
.sub{margin:0;font:var(--an-font-card-title);color:var(--an-muted)}
.items{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
.items li{display:flex;gap:8px;font:var(--an-font-small)}
.items li .icon{margin-top:2px;color:var(--an-muted)}
.items li.done .icon{color:var(--an-on)}
.items .an-k-grow{display:flex;flex-direction:column;gap:3px}
.items li.dropped .t{text-decoration:line-through;color:var(--an-muted)}
.note{resize:none;field-sizing:content;max-height:96px}
.answer{flex:1 1 auto}
</style>
