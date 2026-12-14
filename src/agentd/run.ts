// What spawn-agent.sh runs in place of `tmux -L <socket>` for an agent in agentd: the same words. Plus: host (the switch for new agents),
// use and leave (the mark of one session). The environment is copied first: the config below adds its own values to it, and those
// must not reach the agent. The script starts this with --no-env-file for the same reason.
const env = { ...process.env };
const { leaveAgentd, spawnsInAgentd, startAgentd, useAgentd } = await import("./host");
const { askAgentd } = await import("./words");
const [word, session = ""] = process.argv.slice(2);
if (word === "host") console.log(spawnsInAgentd() ? "agentd" : "tmux");
else if (word === "use") useAgentd(session);
else if (word === "leave") leaveAgentd(session);
else { const r = askAgentd(process.argv.slice(2), startAgentd, env); process.stdout.write(r.out); process.exitCode = r.code; }
export {};
