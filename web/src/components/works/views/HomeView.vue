<script setup lang="ts">
// The Sidekick home of a chat (docs/plans/sidekick-architecture.md 15.10, 15.12, 15.13), drawn as design page 10 "Home" and its
// states (docs/plans/sidekick-page10-gaps.md, rows A1-A12): one tile per section (Tile.vue, tile.css). Tracked works is the
// green anchor: each work a peer with its mark, title, status and own bar. Drafts and Questions share a row; "+N more" opens a
// tile to full width in place. Earlier is a folded strip; "All N" opens the chat's ended works by month. The tiles read their
// figures from the status read (works/summaryStore.ts), once per work revision. The owner's goals are not drawn here (owner, 4 Dec).
import { computed, reactive, watch } from "vue";
import Icon from "../../../ui/Icon.vue";
import Logo from "../../../next/chat/Logos/Logo.vue";
import Tile from "../Tile.vue";
import { checkUi } from "../../../net";
import { chatQuestions } from "../../../works/questions";
import { kindMark } from "../kinds/registry";
import { works, ofChat, loadWorks } from "../../../works/store";
import { EARLIER, QUESTIONS, chatAgent, openWork } from "../../../works/panel";
import { route } from "../../../router";
import AgentRef from "../../../next/pagekit/AgentRef.vue";
import SuggestRow from "../SuggestRow.vue";
import { statusWord, workWord, type WorkHead } from "../../../works/view";
import { tellAgent } from "../../../works/draft";
import { homeSections, reviewsOfChat, firstUse, sectionTone, earlierSum, endWord, EMPTY, type HomeQuestion, type SectionId } from "../../../works/home";
import { toolOf } from "../../../works/tool";
import { summaries, loadSummary } from "../../../works/summaryStore";
import { isDirectorName } from "../../../director";
import { reviews } from "../../../reviews/store";
import { RISK_LABEL, visible, type ReviewCard } from "../../../reviews/model";

const props = defineProps<{ agent: string | null }>();

const heads = computed(() => Object.values(works.byId).filter((h) => !props.agent || ofChat(h, props.agent)));
const ownerOf = (h: WorkHead) => h.agent ?? h.chats[0]?.agent ?? null;
/** whom "Track this chat's work" asks: the scoped agent, else the chat on screen */
const asker = computed(() => props.agent ?? chatAgent.value);
// the director's home holds every agent's owner checks (the Asks page held them); another chat holds its own
const questions = computed<HomeQuestion[]>(() => chatQuestions(props.agent));
// declared first: `tracked` runs inside an immediate watch at setup, and a const declared below it is still in its dead zone
const asHead = (x: unknown) => x as WorkHead;
const asQ = (x: unknown) => x as HomeQuestion;
const asR = (x: unknown) => x as ReviewCard;
// the Reviews page's queue (one store, started by the app): this chat's open reviews
const chatReviews = computed(() => reviewsOfChat(visible(reviews.queue), props.agent, isDirectorName(props.agent)));
const sections = computed(() => homeSections({ heads: heads.value, questions: questions.value, reviews: chatReviews.value }));
const sec = (id: SectionId) => sections.value.find((s) => s.id === id) ?? null;
const tracked = computed(() => sec("tracked")?.all.map(asHead) ?? []);
// a work's figures: read when the work shows, again when its revision moves
watch(() => tracked.value.map((h) => h.id + ":" + h.rev).join(","), () => { for (const h of tracked.value) void loadSummary(h.id, h.rev); }, { immediate: true });
const sum = (h: WorkHead) => summaries.value[h.id]?.s ?? null;
const stuck = computed(() => tracked.value.some((h) => sum(h)?.health?.key === "stuck"));
const tone = (id: SectionId) => sectionTone(id, { total: sec(id)?.total ?? 0, stuck: stuck.value });
/** a work's status word: the one the meta row and the switcher say too */
const health = (h: WorkHead) => workWord(h, sum(h));
const pct = (h: WorkHead) => sum(h)?.percent ?? 0;
const steps = (h: WorkHead) => { const s = sum(h); return s ? `${s.stepsDone} / ${s.stepsTotal}` : ""; };

// "+N more" opens a tile in place, to full width; "Show less" folds it back
const open = reactive<Partial<Record<SectionId, boolean>>>({});
const rows = (id: SectionId) => { const s = sec(id); return s ? (open[id] ? s.all : s.items) : []; };
const moreWord = (id: SectionId) => (open[id] ? "Show less" : sec(id)?.more ?? null);
const more = (id: SectionId) => { if (id === "earlier") openWork(EARLIER); else open[id] = !open[id]; };

const asks = computed(() => works.suggestions.filter((s) => s.state === "open" && (!props.agent || s.agent === props.agent)));
const first = computed(() => firstUse(sections.value));
const tracking = reactive({ busy: false });
async function trackThis() {
  if (!asker.value || tracking.busy) return;
  tracking.busy = true;
  try { await tellAgent(asker.value, "Track this chat's work"); } finally { tracking.busy = false; }
}
const hhmm = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
function openQ(q: HomeQuestion) {
  if (q.kind === "check" && route.value.page === "agents") { checkUi.id = Number(q.key.slice(1)); checkUi.list = false; return; }
  openWork(QUESTIONS);
}
</script>

<template>
  <div class="sk-grid" :aria-busy="works.enabled === null || undefined">
    <!-- the track asks of every agent, as the shell's card shows them (TrackAsks.vue) -->
    <Tile v-if="asks.length" label="Needs you" :count="asks.length" tone="amber" data-section="asks">
      <div class="sk-ls"><SuggestRow v-for="s in asks" :key="s.id" :s="s" /></div>
    </Tile>
    <!-- first read: the tiles with bars in place (page 10 "Loading") -->
    <template v-if="works.enabled === null">
      <section class="sk-t works" aria-label="Tracked works"><h3 class="sk-l">Tracked works</h3><i class="sk-skl" /><i class="sk-skl" /><div class="sk-div" /><i class="sk-skl" /><i class="sk-skl" /></section>
      <section class="sk-t half" aria-label="Drafts"><h3 class="sk-l">Drafts</h3><i class="sk-skl" /><i class="sk-skl" /></section>
      <section class="sk-t half" aria-label="Questions"><h3 class="sk-l">Questions</h3><i class="sk-skl" /><i class="sk-skl" /></section>
    </template>
    <!-- a later read failed (page 10 "Could not load"): what was read last, dimmed -->
    <template v-else-if="works.behind">
      <Tile label="Sidekick is behind" tone="red" data-behind>
        <p class="sk-big">Last read {{ hhmm(works.readAt) }}. The chat still works.</p>
        <div class="sk-acts"><button type="button" class="sk-bn go" @click="loadWorks()">Try again<kbd>↩</kbd></button></div>
      </Tile>
      <Tile v-if="tracked.length" label="Tracked works" :count="tracked.length" dim>
        <template #label><span class="sum">as of {{ hhmm(works.readAt) }}</span></template>
        <div class="sk-ls"><div v-for="h in tracked" :key="h.id" class="sk-lr"><b>{{ h.title }}</b><span class="sk-o num">{{ steps(h) }}</span></div></div>
      </Tile>
    </template>
    <template v-else>
      <Tile v-if="first" label="Nothing tracked yet" tone="green" data-section="tracked">
        <p class="sk-big">Ask {{ asker ?? "an agent" }} to track something and it shows here.</p>
        <div class="sk-acts"><button type="button" class="sk-bn go" :disabled="tracking.busy || !asker" @click="trackThis">Track this chat's work<kbd>↩</kbd></button></div>
      </Tile>
      <Tile v-else label="Tracked works" :count="sec('tracked')!.total" :tone="tone('tracked')" class="works" data-section="tracked">
        <template v-for="(h, k) in rows('tracked').map(asHead)" :key="h.id">
          <div v-if="k > 0" class="sk-div" />
          <button type="button" class="sk-w" :data-work="h.id" :aria-label="`Open ${h.title}`" @click="openWork(h.id)">
            <span class="sk-wi"><Logo v-if="toolOf(h)" :server="toolOf(h)!" :size="16" /><Icon v-else :name="kindMark(h.kind).icon" :size="18" /></span>
            <span class="sk-wb">
              <span class="sk-wh"><b>{{ h.title }}</b><span class="sk-ws"><AgentRef v-if="!agent && ownerOf(h)" :name="ownerOf(h)!" flat />
                <span class="sk-st" :data-tone="health(h).tone"><i aria-hidden="true" />{{ health(h).label }}</span>
                <span v-if="sum(h)?.needs" class="sk-st need" data-tone="amber"><i aria-hidden="true" />{{ sum(h)!.needs }} needs you</span>
              </span></span>
              <span v-if="sum(h)?.stepsTotal" class="sk-pg"><span class="sk-bar" aria-hidden="true"><b :style="{ width: pct(h) + '%' }" /></span><span class="sk-n">{{ steps(h) }}</span></span>
            </span>
          </button>
        </template>
        <button v-if="moreWord('tracked')" type="button" class="sk-more" @click="more('tracked')">{{ moreWord("tracked") }}</button>
      </Tile>
      <Tile v-if="sec('reviews')" label="Reviews" :count="sec('reviews')!.total" :tone="tone('reviews')" data-section="reviews">
        <div class="sk-rs">
          <button v-for="c in rows('reviews').map(asR)" :key="c.id" type="button" class="sk-r two" :data-work="c.id" :disabled="!!c.preparing" @click="openWork(c.id)">
            <span class="sk-lg"><Icon name="git-pull-request" :size="16" /></span>
            <span class="tx"><b>{{ c.title }}</b><span class="sk-st" :data-tone="c.risk === 'high' ? 'red' : c.risk === 'medium' ? 'amber' : 'grey'"><i aria-hidden="true" />{{ !agent && c.agent ? c.agent + " · " : "" }}{{ c.preparing ? "Preparing" : RISK_LABEL[c.risk] }}{{ c.repo ? ` · ${c.repo}${c.number ? " #" + c.number : ""}` : "" }}{{ c.unsure ? " · unsure" : "" }}</span></span>
          </button>
        </div>
        <button v-if="moreWord('reviews')" type="button" class="sk-more" @click="more('reviews')">{{ moreWord("reviews") }}</button>
      </Tile>
      <Tile label="Drafts" :count="sec('drafts')!.total" :half="!open.drafts" data-section="drafts">
        <p v-if="!sec('drafts')!.total" class="sk-nil">{{ EMPTY.drafts }}</p>
        <div v-else class="sk-rs">
          <button v-for="h in rows('drafts').map(asHead)" :key="h.id" type="button" class="sk-r two" :data-work="h.id" @click="openWork(h.id)">
            <span v-if="toolOf(h)" class="sk-lg"><Logo :server="toolOf(h)!" :size="16" /></span>
            <span class="tx"><b>{{ h.title }}</b><span class="sk-st" :data-tone="statusWord(h).tone"><i aria-hidden="true" />{{ statusWord(h).label }}</span><AgentRef v-if="!agent && ownerOf(h)" :name="ownerOf(h)!" flat /></span>
          </button>
        </div>
        <button v-if="moreWord('drafts')" type="button" class="sk-more" @click="more('drafts')">{{ moreWord("drafts") }}</button>
      </Tile>
      <Tile label="Questions" :count="sec('questions')!.total" :tone="tone('questions')" :half="!open.questions" data-section="questions">
        <p v-if="!sec('questions')!.total" class="sk-nil">{{ EMPTY.questions }}</p>
        <div v-else class="sk-ls">
          <button v-for="q in rows('questions').map(asQ)" :key="q.key" type="button" class="sk-q" @click="openQ(q)">{{ q.text }}<AgentRef v-if="!agent && q.agent" :name="q.agent" flat /></button>
        </div>
        <button v-if="moreWord('questions')" type="button" class="sk-more" @click="more('questions')">{{ moreWord("questions") }}</button>
      </Tile>
      <Tile v-if="sec('earlier')" id="home-earlier" label="Earlier" :count="sec('earlier')!.total" fold="shut" :sum="earlierSum(sec('earlier')!.all.map((h) => asHead(h).title))" data-section="earlier">
        <div class="sk-rs">
          <button v-for="h in rows('earlier').map(asHead)" :key="h.id" type="button" class="sk-r" :data-work="h.id" @click="openWork(h.id)">
            <span v-if="toolOf(h)" class="sk-lg"><Logo :server="toolOf(h)!" :size="16" /></span>
            <b>{{ h.title }}</b><AgentRef v-if="!agent && ownerOf(h)" :name="ownerOf(h)!" flat /><span class="sk-o">{{ endWord(statusWord(h).label, h.statusAt) }}</span>
          </button>
        </div>
        <button v-if="moreWord('earlier')" type="button" class="sk-more" @click="more('earlier')">{{ moreWord("earlier") }}</button>
      </Tile>
    </template>
  </div>
</template>
