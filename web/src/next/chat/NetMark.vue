<script setup lang="ts">
// The net that builds itself while the agent works (agentnet-mac Sources/Chat/Feed/NetMark.swift, 3.2 s loop): three
// nodes leave the centre, spokes draw, the hub closes, the net spins once and folds back. Only transform and opacity
// move: a spoke draws by scaling out from its hub end. Reduce Motion shows the formed mark, still.
</script>

<template>
  <svg class="net" viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
    <circle class="glow" cx="12" cy="12" r="3" />
    <g class="spin">
      <g class="s s1"><line x1="12" y1="8.6" x2="12" y2="5.8" /></g>
      <g class="s s2"><line x1="14.94" y1="13.7" x2="17.37" y2="15.1" /></g>
      <g class="s s3"><line x1="9.06" y1="13.7" x2="6.63" y2="15.1" /></g>
      <circle class="hub" cx="12" cy="12" r="2.6" />
      <circle class="n n2" cx="18.93" cy="16" r="2.3" />
      <circle class="n n3" cx="5.07" cy="16" r="2.3" />
      <circle class="n n1" cx="12" cy="4" r="2.3" />
    </g>
  </svg>
</template>

<style scoped>
/* the 3.2 s loop and its two curves are the Mac mark's own (NetMark.swift:42,73) */
.net{--glide:cubic-bezier(.6,0,.3,1);--soft:ease-in-out;display:block;overflow:visible;color:var(--an-ink)}
.glow{fill:var(--ag, var(--an-sel));opacity:0;transform-origin:12px 12px;animation:glow 3.2s var(--soft) infinite}
.spin{transform-origin:12px 12px;animation:spin 3.2s var(--glide) infinite}
.s line{stroke:currentColor;stroke-width:1.7;stroke-linecap:round}
.s{animation:draw 3.2s var(--soft) infinite}
.s1{transform-origin:12px 8.6px}
.s2{transform-origin:14.94px 13.7px}
.s3{transform-origin:9.06px 13.7px}
.hub{fill:none;stroke:currentColor;stroke-width:1.7;transform-origin:12px 12px;animation:hub 3.2s var(--glide) infinite}
.n{fill:currentColor;animation:3.2s var(--glide) infinite}
.n1{fill:var(--ag, var(--an-sel));transform-origin:12px 4px;--from:0px,8px;animation-name:node}
.n2{transform-origin:18.93px 16px;--from:-6.93px,-4px;animation-name:node}
.n3{transform-origin:5.07px 16px;--from:6.93px,-4px;animation-name:node}
@keyframes glow{0%,6%{opacity:.5;transform:scale(1.6)}18%,88%{opacity:0;transform:scale(.6)}100%{opacity:.5;transform:scale(1.6)}}
@keyframes spin{0%,26%{transform:rotate(0)}84%,100%{transform:rotate(360deg)}}
@keyframes draw{0%{transform:scale(0);opacity:0}22%{transform:scale(0);opacity:0}26%{opacity:1}40%,74%{transform:scale(1)}84%{opacity:1}88%,100%{transform:scale(0);opacity:0}}
@keyframes hub{0%,16%{transform:scale(0);opacity:0}34%,78%{transform:scale(1);opacity:1}92%,100%{transform:scale(0);opacity:0}}
@keyframes node{0%,10%{transform:translate(var(--from)) scale(1.3)}30%,76%{transform:translate(0px,0px) scale(1)}94%,100%{transform:translate(var(--from)) scale(1.3)}}
@media (prefers-reduced-motion:reduce){.glow,.spin,.s,.hub,.n{animation:none}}
</style>
