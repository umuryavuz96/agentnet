<script setup lang="ts">
// One boss and everything under it (FiberMapView.swift:640-686, :928-990): the card, then its reports, each team in a
// region with a header. Every box carries data-box, which Map.vue measures to draw the links.
import { computed, inject } from "vue";
import { agentHue } from "../../components/chat/agentHue";
import Icon from "../../ui/Icon.vue";
import MapCard from "./MapCard.vue";
import { teamHueName, type Node } from "./map";
import { mapKey } from "./mapCtx";

const p = defineProps<{ node: Node }>();
const map = inject(mapKey)!;
const agent = computed(() => map.agent(p.node.name));
const hue = (name: string) => `hsl(${agentHue(name)} var(--an-hue-s) var(--an-hue-l))`;
</script>

<template>
  <div class="node">
    <MapCard v-if="agent" :agent="agent" :selected="map.isSelected(agent)" :data-box="node.name" :data-card="node.name"
      @click.stop="map.click(agent, $event)" @dblclick.stop="map.open(agent)" @contextmenu.prevent.stop="map.menu(agent, $event)" />
    <div v-else :data-box="node.name"><slot name="absent" /></div>
    <div v-if="node.groups.length" class="groups">
      <template v-for="g in node.groups" :key="g.id">
        <section v-if="g.team" class="team" :class="{ selected: map.isTeam(g.team.team.id) }" :style="{ '--h': hue(teamHueName(g.team.team)) }">
          <button type="button" class="th an-glass" :data-box="g.id" :title="`Team ${g.team.team.name}: open its panel`" @click.stop="map.team(g.team.team.id)">
            <span class="line">
              <Icon name="users" :size="13" /><b>{{ g.team.team.name }}</b>
              <span v-if="g.team.working" class="on">{{ g.team.working }} working</span>
              <span class="n">{{ g.team.count }} {{ g.team.count === 1 ? "agent" : "agents" }}</span>
            </span>
            <span v-if="g.team.team.goal" class="goal">{{ g.team.team.goal }}</span>
          </button>
          <div class="members"><MapNode v-for="n in g.nodes" :key="n.name" :node="n" /></div>
        </section>
        <div v-else class="solo"><MapNode v-for="n in g.nodes" :key="n.name" :node="n" /></div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.node{display:flex;flex-direction:column;align-items:center;gap:44px}
.groups{display:flex;align-items:flex-start;gap:28px}
.solo{display:flex;align-items:flex-start;gap:24px}
.team{display:flex;flex-direction:column;align-items:flex-start;gap:24px;padding:10px;border-radius:22px;background:color-mix(in srgb,var(--h) 7%,transparent);box-shadow:inset 0 0 0 2px transparent}
.team.selected{box-shadow:inset 0 0 0 2px var(--an-sel)}
:root[data-theme="light"] .team{background:color-mix(in srgb,var(--h) 3%,transparent)}
.members{display:flex;align-items:flex-start;gap:24px;padding-left:36px}
.th{display:flex;flex-direction:column;gap:3px;width:324px;padding:9px 14px 10px;border:0;border-radius:var(--an-radius-map-card);text-align:left;cursor:pointer;--an-glass-sheen:linear-gradient(color-mix(in srgb,var(--h) 12%,transparent),color-mix(in srgb,var(--h) 12%,transparent))} /* FiberMapView.swift:954-990 */
.line{display:flex;align-items:center;gap:8px;min-width:0;color:var(--h)}
.line b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-ink);font:var(--an-font-chat-title)}
.on{color:var(--an-on);font:var(--an-font-nav-head);white-space:nowrap}
.n{color:var(--an-muted);font:var(--an-font-note);white-space:nowrap}
:root[data-theme="light"] .th{--an-glass-sheen:linear-gradient(color-mix(in srgb,var(--h) 5%,transparent),color-mix(in srgb,var(--h) 5%,transparent))}
.goal{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--an-muted);font:var(--an-font-note)}
</style>
