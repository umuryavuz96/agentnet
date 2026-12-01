<script setup lang="ts">
// The map's bottom items (FiberMapView.swift:1000-1085): the newest message between agents with two ghost cards behind
// it and the five before it on demand, at the left; the teams with nobody live in one pill at the right.
import { computed, ref } from "vue";
import { net, type Msg, type Team } from "../../net";
import Icon from "../../ui/Icon.vue";
import Globe from "../pagekit/Globe.vue";
import Menu from "../ui/Menu.vue";
import { ago } from "../pagekit/format";
import { messageStack } from "./map";

const p = defineProps<{ quiet: Team[]; wide: boolean }>();
const emit = defineEmits<{ team: [string] }>();
const open = ref(false);
const stack = computed(() => messageStack(net.messages));
/** Oldest at the top, the newest at the foot. */
const cards = computed<Msg[]>(() => (open.value ? [...stack.value].reverse() : stack.value.slice(0, 1)));
const key = (m: Msg) => m.id ?? `${m.at}-${m.from}-${m.to}`;
const menuOpen = ref(false), pill = ref<HTMLElement | null>(null);
const items = computed(() => p.quiet.map((t) => ({ label: t.name, icon: "users" as const, run: () => emit("team", t.id) })));
</script>

<template>
  <div class="foot">
    <div v-if="stack.length" class="feed" :class="{ wide }" aria-label="Recent messages between agents">
      <div class="stack" :class="{ open }">
        <TransitionGroup name="msg">
          <article v-for="(m, i) in cards" :key="key(m)" class="card an-glass" :class="{ top: i === cards.length - 1 }">
            <header>
              <Globe :name="m.from" :size="18" still /><b class="from">{{ m.from }}</b><Icon name="arrow-right" :size="10" />
              <Globe :name="m.to" :size="18" still /><b>{{ m.to }}</b><span class="meta">{{ ago(m.at, net.now) }}</span>
            </header>
            <p>{{ m.subject || m.body }}</p>
          </article>
        </TransitionGroup>
        <i v-if="!open && stack.length > 1" class="ghost g1 an-glass" aria-hidden="true" />
        <i v-if="!open && stack.length > 2" class="ghost g2 an-glass" aria-hidden="true" />
      </div>
      <button v-if="stack.length > 1" type="button" class="more" :aria-expanded="open" @click="open = !open">{{ open ? "Fewer messages" : "Earlier messages" }}<span class="chev" :class="{ up: !open }" aria-hidden="true">›</span></button>
    </div>
    <button v-if="quiet.length" ref="pill" type="button" class="quiet an-glass an-glass-pill" aria-haspopup="menu" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
      <span class="dots" aria-hidden="true"><i v-for="n in Math.min(quiet.length, 3)" :key="n" /></span>
      {{ quiet.length }} quiet {{ quiet.length === 1 ? "team" : "teams" }}<span class="chev up" aria-hidden="true">›</span>
    </button>
    <Menu :open="menuOpen" :anchor="pill" :items="items" label="Quiet teams" @close="menuOpen = false" />
  </div>
</template>

<style scoped>
.foot{display:flex;flex-wrap:wrap-reverse;align-items:flex-end;justify-content:space-between;gap:10px;pointer-events:none}
.feed{display:flex;flex-direction:column;align-items:flex-start;gap:6px;width:280px;max-width:100%;padding-top:12px;pointer-events:auto} /* FiberMapView.swift:1043 */
.feed.wide{width:340px}
.stack{position:relative;display:flex;flex-direction:column;gap:6px;width:100%}
.card{display:flex;flex-direction:column;gap:5px;min-width:0;padding:9px 12px 10px;border-radius:var(--an-radius-stack)}
.card.top{z-index:2}
header{display:flex;align-items:center;gap:6px;min-width:0;font:var(--an-font-button-sm);white-space:nowrap}
header b{font-weight:600}
.from{min-width:0;overflow:hidden;text-overflow:ellipsis}
.meta{margin-left:auto;font:var(--an-font-meta);color:var(--an-muted)}
p{margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--an-font-tool);color:var(--an-muted)}
.ghost{position:absolute!important;left:0;right:0;top:0;height:60px;border-radius:var(--an-radius-stack);transform-origin:top;pointer-events:none}
.g1{z-index:1;transform:translateY(-6px) scale(.95);opacity:.7}
.g2{z-index:0;transform:translateY(-12px) scale(.9);opacity:.4}
.more{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 6px;border:0;border-radius:var(--an-radius-small);background:none;color:var(--an-muted);font:var(--an-font-pill);cursor:pointer}
.chev{display:inline-block;transform:rotate(90deg);transition:transform var(--an-dur-pop) var(--an-ease-pop)}
.chev.up{transform:rotate(-90deg)}
.quiet{display:inline-flex;align-items:center;gap:8px;height:var(--an-size-pill);margin-left:auto;padding:0 14px;border:0;font:var(--an-font-button);cursor:pointer;pointer-events:auto}
.dots{display:inline-flex;gap:3px}
.dots i{width:6px;height:6px;border-radius:50%;background:color-mix(in srgb,var(--an-muted) 45%,transparent)}
.msg-enter-active{transition:opacity var(--an-dur-spring) var(--an-ease-spring),transform var(--an-dur-spring) var(--an-ease-spring)}
.msg-enter-from{opacity:0;transform:translateY(8px)}
.msg-leave-active{position:absolute;left:0;right:0;bottom:0;transition:opacity var(--an-dur-hover) var(--an-ease-hover)}
.msg-leave-to{opacity:0}
@media (prefers-reduced-motion:reduce){.chev,.msg-enter-active,.msg-leave-active{transition:none}}
</style>
