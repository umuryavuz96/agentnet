<script setup lang="ts">
// The Questions page of the Sidekick (address `work=questions`), drawn with the page 10 tile rules: one amber tile with every
// question that waits on the owner, each in full with its answers as buttons (the first is the suggested one, ↩), as the work's
// "Needs you" tile draws them. It reads the same list as the home tile (works/questions.ts), so both say the same count. A chat
// question answers through its chat; an owner check through the check route. The chat's answered questions sit in a folded strip.
import { computed } from "vue";
import Tile from "../Tile.vue";
import { answerCheck, net } from "../../../net";
import { chats, jumpTo } from "../../../next/chat/questions";
import { chatQuestions } from "../../../works/questions";
import { EMPTY, whenWord, type HomeQuestion } from "../../../works/home";
import { toast } from "../../../ui/api";
import { chatAgent } from "../../../works/panel";
import { openChat } from "../../../next/pagekit/open";

const props = defineProps<{ agent: string | null }>();
const list = computed(() => chatQuestions(props.agent));
const chat = computed(() => (props.agent ? chats[props.agent] ?? null : null));
const answered = computed(() => chat.value?.answered.value ?? []);

/** a chat question's own record (its options and how to answer it), or an owner check's */
const choiceOf = (q: HomeQuestion) => (q.kind === "choice" ? chats[q.agent]?.questions.value.find((x) => "c" + x.qid === q.key) ?? null : null);
const checkOf = (q: HomeQuestion) => (q.kind === "check" ? net.checks[Number(q.key.slice(1))] ?? null : null);
const options = (q: HomeQuestion) => (choiceOf(q)?.options.map((o) => ({ label: o.label, send: o.send })) ?? checkOf(q)?.options.map((o) => ({ label: o.label, send: o.label })) ?? []);
async function pick(q: HomeQuestion, send: string) {
  const c = choiceOf(q);
  if (c) { void chats[q.agent]?.answer(c, send); return; }
  const err = await answerCheck(Number(q.key.slice(1)), send, "");
  if (err) toast(err);
}
/** Reply…: the message that asked, in the chat, where the owner writes in their own words */
const asked = (q: HomeQuestion) => { const c = choiceOf(q); return c ? chats[q.agent]?.asked.value.get(c.qid) ?? null : null; };
const reply = (q: HomeQuestion) => { const a = asked(q); if (!a) return; if (chatAgent.value !== q.agent) openChat(q.agent); jumpTo(q.agent, a.item); };
const meta = (q: HomeQuestion) => [q.agent !== props.agent ? q.agent : "", q.at ? whenWord(q.at) : ""].filter(Boolean).join(" · ");
</script>

<template>
  <div class="sk-grid">
    <Tile label="Questions" :count="list.length" :tone="list.length ? 'amber' : null" data-section="questions">
      <p v-if="!list.length" class="sk-nil">{{ EMPTY.questions }}</p>
      <div v-else class="sk-ls">
        <div v-for="q in list" :key="q.key" class="qv" :data-question="q.key">
          <p class="sk-q">{{ q.text }}</p>
          <p v-if="checkOf(q)?.detail" class="sk-nil">{{ checkOf(q)!.detail }}</p>
          <span v-if="meta(q)" class="sk-nm">{{ meta(q) }}</span>
          <div class="sk-acts">
            <button v-for="(o, k) in options(q)" :key="o.label" type="button" :class="['sk-bn', { go: k === 0 }]" @click="pick(q, o.send)">{{ o.label }}<kbd v-if="k === 0">↩</kbd></button>
            <button v-if="asked(q)" type="button" class="sk-bn" @click="reply(q)">Reply…</button>
          </div>
        </div>
      </div>
    </Tile>
    <Tile v-if="answered.length" id="questions-answered" label="Answered" :count="answered.length" fold="shut" :sum="answered[0]!.question" data-section="answered">
      <div class="sk-ls">
        <div v-for="a in answered" :key="a.qid" class="sk-lr"><b>{{ a.question }}</b><span class="sk-o">{{ a.answer }}</span></div>
      </div>
    </Tile>
  </div>
</template>

<style scoped>
.qv{display:flex;flex-direction:column;gap:10px}
.qv .sk-acts{margin-top:2px}
</style>
