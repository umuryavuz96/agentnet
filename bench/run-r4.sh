#!/bin/sh
# usage: run-r4.sh <instance 1|2|3> <full|none>  -- optional full S1-S8 chain, then the three coverage sessions
export PATH=$HOME/.bun/bin:$PATH
cd ~/projects/agentnet-bench-r4room
I=$1
[ "$2" = "full" ] && BENCH_INST=$I python3 bench.py full sonnet $I > logs-full-$I.txt 2>&1
for G in tools sidekick chat; do BENCH_INST=$I python3 bench.py cover sonnet $I $G > logs-cover-$G-$I.txt 2>&1; done
echo finished > done-$I.flag
