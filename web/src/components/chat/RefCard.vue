<script setup lang="ts">
// The hover card of a reference chip (canvas "Reference chips: hover"): commit, pull request, branch, message, step, job,
// ticket or page. It is read only (the one action is the click on the chip), lies over the page (nothing moves under it),
// is placed once from the chip's box (cardSpot.ts): below it or above when there is no room, beside the list for a chip in one, and keeps the edge next to the chip when its
// text arrives.
import { computed } from "vue";
import Icon from "../../ui/Icon.vue";
import Skel from "../../ui/Skel.vue";
import Chip from "./Chip.vue";
import AgentChip from "../../next/chat/AgentChip.vue";
import "./chatText.css";
import "../../next/chat/Logos/logoSheetInstall";
import { agoWords } from "../../trail";
import { net } from "../../net";
import { checksLine, stateChips } from "../../refLookup";
import { avatarSrc, initials } from "../../chatLinks";
import { iconPaths } from "../../chatIcons";
import type { Card } from "./useRefChips";
import { cardSpot } from "./cardSpot";

const props = defineProps<{ card: Card | null }>();
const emit = defineEmits<{ enter: []; leave: [] }>();
const place = computed(() => (props.card?.rect ? cardSpot(props.card.rect, innerWidth, innerHeight) : {}));
const a = computed(() => props.card?.answer ?? null);
const commit = computed(() => (a.value?.available && a.value.kind === "sha" ? a.value.commit : null));
const pr = computed(() => (a.value?.available && a.value.kind === "pr" ? a.value.pr : null));
const branch = computed(() => (a.value?.available && a.value.kind === "branch" ? a.value.branch : null));
const msg = computed(() => (a.value?.available && a.value.kind === "msg" ? a.value.msg : null));
const when = (at: string | number) => { const t = new Date(at).getTime(); return Number.isNaN(t) ? String(at) : agoWords(Date.now() - t); };
const isAgent = (name: string) => Object.values(net.agents).some((x) => x.name === name);
const ICON = { sha: "git-commit-horizontal", pr: "git-pull-request", branch: "git-branch", msg: "message-circle", step: "circle-dot", job: "clipboard-list", ticket: "circle-dot", issue: "circle-dot", link: "globe" } as const;
const head = computed(() => {
  const c = props.card; if (!c) return "";
  if (c.plan) return c.plan.head;
  if (c.link) return c.link.head;
  return c.kind === "sha" ? commit.value?.short ?? c.id : c.kind === "pr" ? "PR #" + c.id : c.kind === "msg" ? "#" + c.id : c.id;
});
/** The brand logo of the card's thing: the product that owns its address (the provider registry). */
const logo = computed(() => props.card?.link?.logo ?? null);
const states = computed(() => {
  const c = props.card;
  if (c?.link) return c.link.state ? [c.link.state] : [];
  return c?.plan ? [c.plan.state] : a.value ? stateChips(a.value) : [];
});
const repo = computed(() => (a.value?.available ? a.value.repo : undefined));
const branches = computed(() => commit.value?.branches.slice(0, 3) ?? []);
const more = computed(() => (commit.value?.branches.length ?? 0) - branches.value.length);
const checks = computed(() => {
  const c = pr.value?.checks; if (!c?.total) return null;
  return { tone: c.failed ? "bad" as const : c.pending ? "warn" as const : "ok" as const, text: c.failed || c.pending ? checksLine(c) : `${c.passed} of ${c.total}` };
});
const paths = (name: "git-branch" | "git-commit-horizontal") => iconPaths(name);
</script>

<template>
  <Teleport to="body">
    <Transition name="rfc">
      <div v-if="card" id="ref-card" :key="card.kind + card.id + (card.repo ?? '')" :class="['rfc', { low: card.kind === 'msg' || card.plan || card.link }]" role="tooltip" :style="place" :aria-busy="!a && !card.plan && !card.link" @pointerenter="emit('enter')" @pointerleave="emit('leave')">
        <p class="rfc-h">
          <Icon v-if="card.kind === 'pr' || card.kind === 'sha' || card.kind === 'branch'" :name="ICON[card.kind]" :size="14" :class="pr && 'rfc-' + pr.state" />
          <span v-else-if="card.link?.type" class="cx-ty" :style="{ '--ty': card.link.type.hue }" :title="card.link.type.name"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path :d="card.link.type.mark" /></svg></span>
          <span v-else-if="logo" class="cx-logo" :data-logo="logo" aria-hidden="true" />
          <img v-else-if="card.link?.icon" class="cx-fav" :src="card.link.icon" alt="" />
          <Icon v-else :name="ICON[card.kind]" :size="14" />
          <b>{{ head }}</b>
          <Chip v-if="card.link?.tag" :text="card.link.tag" />
          <Chip v-for="s in states" :key="s.text" :tone="s.tone" :text="s.text" />
        </p>
        <template v-if="card.link">
          <p v-if="card.link.title" class="rfc-t">{{ card.link.title }}</p>
          <div v-if="card.link.rows.length" class="rfc-k">
            <template v-for="[label, value, who] in card.link.rows" :key="label"><span>{{ label }}</span><span><span v-if="who" class="cx-av" data-own-radius role="img" :aria-label="value" :title="value"><img v-if="who.picture" :src="avatarSrc(who.picture)" alt="" decoding="async" /><template v-else>{{ initials(value) }}</template></span><AgentChip v-if="isAgent(value)" :name="value" flat /><template v-else>{{ value }}</template></span></template>
          </div>
          <div v-if="card.link.comment" class="rfc-c">
            <span>Last comment{{ card.link.comment.by ? ` · ${card.link.comment.by}` : "" }}</span>
            <p>{{ card.link.comment.text }}</p>
          </div>
          <p v-if="card.link.line" class="rfc-m">{{ card.link.line }}</p>
        </template>
        <template v-else-if="card.plan">
          <p class="rfc-t">{{ card.plan.title }}</p>
          <p class="rfc-m">{{ card.plan.line }}</p>
        </template>
        <template v-else-if="msg">
          <p class="rfc-t">{{ msg.subject || "No subject" }}</p>
          <div class="rfc-k">
            <span>From</span><span><AgentChip v-if="isAgent(msg.from)" :name="msg.from" flat /><template v-else>{{ msg.from }}</template></span>
            <span>To</span><span><AgentChip v-if="isAgent(msg.to)" :name="msg.to" flat /><template v-else>{{ msg.to }}</template></span>
            <span>When</span><span>{{ when(msg.at) }}</span>
          </div>
        </template>
        <template v-else-if="branch">
          <div class="rfc-k">
            <span>Against</span><span><span class="cx-chip cx-ref"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" v-html="paths('git-branch')" /><b>{{ branch.base }}</b></span><span class="cx-chip cx-val"><b class="cx-u">{{ branch.ahead }} ahead</b></span><span class="cx-chip cx-val"><b>{{ branch.behind }} behind</b></span></span>
            <span>Latest</span><span><span class="cx-chip cx-ref"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" v-html="paths('git-commit-horizontal')" /><b>{{ branch.latest.short }}</b></span>{{ branch.latest.subject }}</span>
            <span>When</span><span>{{ when(branch.latest.date) }}</span>
            <span>By</span><span><AgentChip v-if="isAgent(branch.latest.author)" :name="branch.latest.author" flat /><template v-else>{{ branch.latest.author }}</template></span>
            <template v-if="repo"><span>Repo</span><span>{{ repo }}</span></template>
          </div>
        </template>
        <template v-else-if="commit">
          <p class="rfc-t">{{ commit.subject }}</p>
          <div class="rfc-k">
            <span>By</span><span><AgentChip v-if="isAgent(commit.author)" :name="commit.author" flat /><template v-else>{{ commit.author }}</template></span>
            <span>When</span><span>{{ when(commit.date) }}</span>
            <span>Branch</span><span><span v-for="b in branches" :key="b" class="cx-chip cx-ref"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" v-html="paths('git-branch')" /><b>{{ b }}</b></span><template v-if="more > 0">and {{ more }} more</template><template v-if="!branches.length">on no branch</template></span>
            <span>Changes</span><span>{{ commit.filesChanged }} {{ commit.filesChanged === 1 ? "file" : "files" }}<span class="cx-chip cx-val"><b><span class="cx-u">+{{ commit.insertions }}</span> <span class="cx-d">−{{ commit.deletions }}</span></b></span></span>
            <template v-if="repo"><span>Repo</span><span>{{ repo }}</span></template>
          </div>
        </template>
        <template v-else-if="pr">
          <p class="rfc-t">{{ pr.title }}</p>
          <div class="rfc-k">
            <span>Merges</span><span><span class="cx-chip cx-ref"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" v-html="paths('git-branch')" /><b>{{ pr.branch }}</b></span>into<span class="cx-chip cx-ref"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" v-html="paths('git-branch')" /><b>{{ pr.base }}</b></span></span>
            <span>Checks</span><span><Chip v-if="checks" :tone="checks.tone" :text="checks.text" /><template v-else>No checks</template></span>
            <span>By</span><span><AgentChip v-if="isAgent(pr.author)" :name="pr.author" flat /><template v-else>{{ pr.author }}</template></span>
            <template v-if="repo"><span>Repo</span><span>{{ repo }}</span></template>
          </div>
        </template>
        <template v-else-if="a && !a.available">
          <p class="rfc-t">Not available</p>
          <p class="rfc-m">{{ a.reason }}</p>
        </template>
        <Skel v-else :lines="4" class="rfc-load" />
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
/* canvas ".hvc": a glass card 340 wide, 16 corner */
.rfc{position:fixed;z-index:1100;box-sizing:border-box;display:flex;flex-direction:column;gap:10px;width:340px;max-width:calc(100vw - 16px);min-height:152px;padding:12px 14px;border:.75px solid var(--glass-b);border-radius:16px;
  background:var(--glass);color:var(--ink);font:400 13px/1.45 var(--an-sans);box-shadow:0 18px 48px rgba(0,0,0,.45),0 2px 8px rgba(0,0,0,.25)}
:root[data-theme="light"] .rfc{box-shadow:0 18px 48px rgba(22,22,26,.18),0 2px 8px rgba(22,22,26,.1)}
.rfc p{min-width:0;margin:0;overflow-wrap:anywhere}
.rfc.low{min-height:0}
.rfc p.rfc-h{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rfc-h > b{min-width:0;font:600 12.5px/15px var(--an-mono)}
.rfc-h .icon{color:var(--muted)}
.rfc-h .icon.rfc-open{color:var(--on)}.rfc-h .icon.rfc-merged{color:hsl(268 85% 74%)}.rfc-h .icon.rfc-closed{color:var(--bad)}
:root[data-theme="light"] .rfc-h .icon.rfc-merged{color:#6a2cc4}
.rfc p.rfc-t{font:650 14px/1.35 var(--an-sans)}
.rfc-m{font-size:12.5px;color:var(--muted)}
.rfc-k{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px 10px;align-items:center;font-size:12.5px}
.rfc-k > span:nth-child(odd){color:var(--muted)}
.rfc-k > span:nth-child(even){display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;min-width:0;overflow-wrap:anywhere}
.rfc-k :deep(.agc),.rfc-k .cx-chip,.rfc-h .cx-chip{margin:0;top:0}
.rfc-c{display:flex;flex-direction:column;gap:3px;padding-top:9px;border-top:.75px solid var(--glass-b);font-size:12.5px}
.rfc-c > span{color:var(--muted)}
.rfc-load{margin-top:2px}
.rfc-enter-active{transition:opacity .18s cubic-bezier(.2,.8,.2,1),transform .18s cubic-bezier(.2,.8,.2,1)}
.rfc-leave-active{transition:opacity .12s ease,transform .12s ease;pointer-events:none}
.rfc-enter-from{opacity:0;transform:translateY(6px) scale(.98)}
.rfc-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.rfc-enter-active,.rfc-leave-active{transition:opacity .12s linear}.rfc-enter-from{transform:none}}
</style>
