# Changelog

## Unreleased

- A new agent that stops at a question before it connects now shows that question in its chat, on the map and in the Agents list, with its real choices. Only you can answer it. A tap presses the choice in the agent's terminal after a check that the same question is still on screen. If agentnet cannot read the screen, the card says the agent waits at its terminal and offers Open terminal.
- One account can be added only once. A second sign-in of the same Claude, Codex or Antigravity account stops and names the account you already have. Two that are there already say so in the list.

**Telegram**

- A Telegram bot connection can hand its messages to one agent: Connections, the bot, Inbox. agentnet reads the bot itself, so this works for agents of every provider and needs no channel setting in Claude Code.
- Voice notes, files, pictures and the message a reply answers come in. The agent can answer a message as a reply, react to it and send a file.
- More chats than the bot's own may write to an inbox when you list them.
- Do not run Claude Code's Telegram plugin on the same bot: two readers take each other's messages.

**Chat**

- A message you send while an agent works goes in at its next step, as a line typed in Claude Code does. Until then it stands as queued. Send now cuts the turn, also a long tool call, so the agent reads it at once.
- A connector's own question, such as a form or a choice, is a card you fill in the chat.
- A tool call shows the logo of its connector.

**Agents**

- An agent whose process died and is still wanted reads Lost, not Closed, and Start brings it back in its conversation.
- An agent's state reads the same on every page.
- Codex agents and API endpoint agents use the connections assigned to them.

**Updates**

- agentnet can keep each release in its own folder and switch between them: `agentnet versions`. An update then never edits what runs, and going back is a switch.
- One update does everything: it copies the databases, switches, restarts the service and moves every agent the way its provider needs. An agent that works moves when its turn ends and keeps its conversation. The result names each agent that did not move.
- A failed update goes back by itself, with the databases as the older version wrote them.
- The reload banner shows only an agent that missed an update, not one on its way.
- In the desktop app on another computer's server: when that server is behind the app, one line says both versions and offers its update. Every update button names what it updates.
- Settings keeps the last update, so a night update is seen the next morning.
- A server that needs a newer app says so in the app, in place of a page the app cannot show.
- A build from a work folder says the next number, "dev" and its commit, and `agentnet dev` runs it as a second service beside the released one.
- A sign-in that returns to `127.0.0.1` ends in agentnet when it was started from the desktop app.

## 0.8.22

**Before you update**

- agentnet makes a backup of its database at the first start. Nothing in `~/.claude` changes.
- Sign in to Claude once inside agentnet: Connections, Claude, Add account, name `main`. Until then your agents work as before.
- After that sign-in, each new agent gets its own setup in place of everything in `~/.claude`. agentnet offers to bring your skills, tools, rules and hooks over.
- The director uses the connected account too. It keeps its folder, its tools and its conversations.

**Codex and Antigravity**

- Codex and Antigravity agents run inside agentnet, with no terminal window. You read and steer them in the same chat as Claude agents.
- Each one gets its own setup: its role, rules, skills, tools and hooks. The role and rules are real instructions, not a long first message.
- Sign in from Connections, on this computer or from another device with a code.
- The Gemini CLI provider is removed. Antigravity takes its place.

**Accounts**

- Claude, Codex and Antigravity can each have several accounts. Add, sign in again, rename (Claude) and remove them on Connections.
- Each account shows its plan, its usage windows and the agents that use it.
- A stop line counts for the account an agent runs on. One full account does not stop the others.
- On a Mac, stored Claude tokens move to the keychain.

**Connections**

- Sign in to services that check who the app is, such as ElevenLabs, with one tap. You need no client ID.

**Choosing a model**

- The router picks provider, account and model for each job, by the size of the job and the room that is left.
- Change the model, the effort and the mode of an agent from its chat, also for the director.
- The create-agent panel lets you pick the effort and the start mode.

**Agents**

- An agent can make pictures and edit pictures you give it.
- An agent whose start failed stays on the map with the reason, Retry and Remove.
- A permission card shows the choices of the agent's own CLI.
- The chat says when an agent is at its usage limit, and when it can go on.
- A standing agent gets the messages that waited while agentnet restarted.

**Usage and pages**

- The Usage page shows every provider, with costs that add up.
- The Connections page shows one row for each coding agent, with a clear status.
- Videos, pictures and files that the director or an agent makes in its own folder open in the chat.
- Many pages were checked for cut-off text.

## 0.8.21

**Connections**

- Sign in to a service once. All agents that may use it get it. One refresh serves every agent.
- The Connections page is one hub for services and programs. Choose which agents may use each account.
- Connect opens a discovery window with tabs, search and the maker's own icon for each service.
- A service that takes an API key can be connected.
- agentnet tells you at once when a sign-in cannot be refreshed.

**Browser**

- agentnet runs its own browser for agents. It starts, sleeps, wakes and quits by itself.
- Watch an agent's tab live in its Browser tab. Take it over, hand it back, or stop the agent.
- Agents can open any public https page in a context without cookies.
- A sign-in shows the web page alone, in this page or in a window.

**Agents and their setup**

- Each agent type has a setup: its tools, memory, Claude Code settings and connections. Each agent starts in its own worktree and home.
- The setup window shows what an agent really has, and where each item comes from.
- Standing agents start, restart and wake from their own file. Adopt moves a standing agent to a file.
- The Agents page is now Home, with an org chart of your agents. Brains is now Agents.
- Tool sets: the browser set is on by default. A change reaches a running agent without a restart.
- Agents can list, search and read past sessions.
- Restart, stop and a crash keep the agent's conversation.

**Teams, leads and projects**

- Team packs: add a pack and the director finds the right team for a task. Each report goes to the next agent.
- Works group goals by project and epic. Assign an epic to a lead, or move it to another lead.
- A lead ends with its epic. The director gets a notice when an epic has nobody on it.
- Each owner goal shows the sum of its job cost.

**Schedules and events**

- A Schedules tab in the agent panel. Write times in plain words. A wrong time says what is wrong.
- Events: per-agent event rules, Plane webhooks and a GitHub poller, with an hourly limit.

**Grades and proof**

- A measured rubric grades each job. The job card and the Scores page show the grade and its parts.
- Each agent has a proof setting. agentnet tells the agent at start and checks it at close.

**Agent controls**

- An agent's controls show only what its model can do. The model list comes from the runtime.

**Director**

- The director row shows Starting with the seconds while the director boots. Resume and Start fresh wait until it is up.

**Providers**

- A runtime seam sits between agentnet and the model provider, so a provider is one entry and not a code branch.
- Agent controls and model labels in the UI come from what the runtime reports.
- A new api agent type exists. It works only against a local stub in this release.

**Fixes**

- The public copy never gets a commit that holds a private name. Such a commit joins the next clean one.
- Tests that failed only on a busy machine now wait for the state, not for a fixed time.

## 0.8.20

- Maintenance release.

## 0.8.20

**Director**

- "Stop and start director" now trusts the new folder first. The director comes back up after you move it to its own folder.
- The director card and the banner update at once. You do not need to reload the page.

**Usage**

- Every Claude Code session that agentnet starts now shows agentnet's status line. This covers the director and all agents.
- Usage now shows on every install.
- Your own status line still shows. agentnet does not change your Claude settings.

## 0.8.19

- Maintenance release.

## 0.8.19

**Standing agents**

- A standing agent is now recognised first. It always gets its own fixed folder.
- When you spawn with the name of a standing agent that exists, agentnet reuses that agent.

**Brains**

- agentnet ships a short core set of default brains: generalist, backend, web-dev, designer, verifier, researcher and devops.
- A repo or folder can have its own list of brains. It holds the agent files found in the repo and the brains you add in the app. agentnet stores them itself and never writes them into your repo.
- A spawn in a place uses a fitting brain from that place first, and else a default brain. A brain from one place is never used in another place.
- The Brains page groups brains by Default and by location.

**Update**

- After the update, one step offers to move old imported agents to the place they came from. Nothing moves without your OK.

## 0.8.18

- Maintenance release.

## 0.8.18

**Setup**

- The first run is four checks: Command Line Tools, tmux, Claude Code and sign in to Claude. Then the director starts.
- The director runs in its own folder inside the agentnet data folder. There is no Adopt or import step. agentnet leaves your `~/.claude` and `~/.env` alone.
- The server of the app runs from the agentnet data folder. It does not load any `.env` file.
- The default hooks of agentnet go only into the folder of the director.
- The director waits until the Claude sign-in works.
- The memory limit for starting agents now says "free memory". It scales with your Mac: 15% of the RAM, at most 3 GB. An 8 GB Mac can start agents.

**Repos**

- Connect repo (button on the map): any git repo on your Mac becomes a team on the map.
- A job agent works in its own git worktree of the repo. A standing agent gets its own fixed folder.
- agentnet refuses the home folder and any folder that is not a git repo.

## 0.8.17

**App**

- Scroll bars are thin and quiet across the app. They have no track. The bar is faint and gets darker when you point at it.

**Chat**

- The automatic texts of agentnet no longer show as your own messages. These are restart, wake, handoff, boot brief, scan start, button click and design note texts. They show as a small grey line, or they stay hidden.
- A run of messages between agents folds into one line, for example "4 agent messages".

## 0.8.16

**Agents map**

- Drag a team card and its members move with it.
- An idle agent shows a pause icon in the state ring of its card. A sleeping agent shows a moon.
- When you pull a dock, the valid docks light up and the others dim. The line snaps to a dock and draws as a curve.
- When you expand a team, its members open under the team card at their last place. The other cards move aside.
- When you collapse the team, the cards that moved aside go back.

**Chat**

- A ticket key with no known address stays plain text. It no longer shows a chip that leads nowhere.
- The app learns the address of each project from the ticket links it has seen. Bare keys then link in every chat.

**Leads**

- When a lead cannot spawn a type, the refusal lists the types it may spawn.
- A product lead may spawn any member type and any brain file in the brains folder.

**Standing agents**

- When a goal is done, the job of a standing agent closes. The next goal starts with an empty plan.

## 0.8.15

**Comments on files**

- You can add comments to a file that you open in preview. With one comment or more, a **Send** button sends them to the agent.

**Sleep and standing**

- An idle agent now sleeps after 15 minutes. A message wakes it in the same conversation. `config/sleep.json` sets the time (`idle_min`; 0 turns sleep off).
- A standing switch keeps one agent or a whole team awake. A done report does not finish a standing agent.

**Design frames**

- A design frame in Sidekick can show a before and after picture of a change.

**Agents map**

- A button creates a new agent. The new agent starts without a boss, and its reports go to the director.
- Drag a card to any place. A switch in the map settings turns auto placement on or off.
- Drag from one dock to another to connect two agents. Hover a connected dock and click the X to remove the connection.
- An agent gets a message when its boss or its reports change.

**Restarts and updates**

- Restart and Reload now wake a sleeping agent.
- A wake after a service restart keeps the agent's settings.
- Restart and wake use the current plugin.
- After an app update, the update banner moves running sessions to the new plugin and keeps their conversations. Restart the director from its card.
- Each agent gets one message after a version change, with the instruction to read the manual again.
- The agent manual now describes sleep, standing, map connections and updates.

## 0.8.14

**Windows and headers**

- The window buttons no longer cover a header. Every window uses one shared title bar rule, also the Software Update window.

**Permission prompts**

- Permission prompts from the terminal show their real choices again. Claude Code 2.1.339 changed the dialog, and a prompt could show only "No".
- When the app cannot read a prompt, the card says so and offers **Open terminal**.

**Agents map**

- An agent that waits for you shows a capsule under its card. You can answer a permission prompt there.

**Desktop app**

- `agentnet://` links open a chat, a work or a goal.
- Seven more notifications: a permission prompt waits (with Allow and Deny), a work is ready, a goal is done, a verifier result, a new release, a stuck agent, and usage at the stop line.
- Settings has a switch for each notification.

**Popovers and dialogs**

- Popovers and dialogs now use the browser's own popover and dialog. Esc and an outside click close a popover.

**Upgrade notes**

- The links and the new notifications need this version of the desktop app.

## 0.8.13

**Goals and teams**

- Goals now flow down the hierarchy. The agent that starts a new agent sets its goal. The members of a lead get child goals.
- A lead is one fact. An agent that becomes a lead gets the spawn and `goal_switch` tools in the same session.
- One job holds one goal. A lead can hold more than one goal and changes the active one with `goal_switch`. A busy lead gets new work as a paused job.
- The director cannot hand a lead a single ticket when its epic has a goal.
- A refusal names the rule and the fix.
- New commands: `agentnet goal focus` and `agentnet goal parent`.

**Sidekick**

- The Sidekick is its own pane and no longer belongs to a chat. One button in the sidebar opens it (⌘⇧K). Its home lists all agents.
- It opens as a third split, in full screen (⌘⇧F), or in its own window. The desktop app restores that window.
- A track request shows once, in the main window.

**Design tab**

- The flow map, the code diagram and the code flow zoom and pan. They open large, like a picture in a chat.
- A screen title wraps and is never cut.
- The compare bar and the "not checked" marks are gone.
- You can refer to a whole screen in a chat.

**Agents map and chat**

- A new agent always sits under its boss, also on a fresh load.
- The 2D map keeps its width when a chat is open beside it.
- The context panel draws without overlapping boxes, moves when it changes, and stays open while the chat scrolls.

**Upgrade notes**

- When the service starts, it sets the lead flag of agents that lead a team. You do not need to do anything for that.
- Open agent sessions get the `goal_switch` tool after the plugin update.
- The own window of the Sidekick needs this version of the desktop app.

## 0.8.12

**Desktop app**

- Agent sessions no longer write files into the app. Such a write broke the signature of the app, and macOS could then call it damaged. The app now gives sessions a copy of the plugin in its data folder.

**Works and Sidekick**

- The work panel has **Mark done** and **Drop**, and **Reopen** for an ended work.
- A shot whose file is gone now shows as a "File not on disk" card. The count on the Screens tab matches the list.
- A request to track a work now comes only when an agent asks for it. A ticket key in a chat no longer makes one.
- Track requests show as one stacked card with the title of the work.

**Design tab**

- Opening a design frame shows its stored picture at once; it no longer waits on Figma. **Compare again** still checks the design.
- Reading the frames posts no chat notice for each frame. The Design tab shows how many frames are read.

**Evals**

- The task column of the exam table keeps its width when there are many arms.

**Upgrade notes**

- Restart agent sessions that you started before this update. They still use the plugin folder inside the app.
- If macOS says that the app is damaged, download it again and replace the app. Your data stays.
- A new column, `title` in the `work_suggestions` table, is added when the service starts. You do not need to do anything for that.
- Old track suggestions that came from a ticket key in a chat are no longer shown.

## 0.8.11

**Design tab**

- Choose the frames of a work in one sheet. It says why each frame is there.
- Frames come from a design file or from screenshots. A vision call marks the elements of a screenshot.
- Draw the app flow: agents link screens with arrows, and the flow map shows them. A frame shows where it goes to.
- Pages are drawn page by page. A coverage row and a frame strip help you move between frames.
- **Compare again** shows what changed in a design. **Capture the app screen** asks the agent for a picture of the app.
- Screenshot frames that were not marked yet are marked after a restart.

**Chat**

- The first messages draw at once when no job state is pending. The message list and the shelf draw together.
- Ticket chips, also loose keys like `ABC-12`, draw with their card at the first draw. An old card stays shown, marked old, for up to 30 days.
- A ticket chip keeps its type after a restart. A chip with no card asks again with a longer wait each time.
- Ticket chips come from any source that an agent marks. A ticket that does not exist says so. Self-hosted tracker tickets have hover cards.
- The plan pin shows its whole title, and its height changes once when the title changes.
- Show more controls tell screen readers which box they fold.
- All pictures of a reply open in one viewer. The arrow keys move between them.
- Path chips show names. A folder opens a list.
- Text an agent writes between tool calls shows as reply text with a "summarized" mark.
- Track suggestions show as a strip above the composer.

**Works and Sidekick**

- A new commit page, read only. It hides secrets in diffs.
- Every tracked-work answer says what the panel draws: the goal id, the tabs and their counts. The panel title starts with the same id, for example `G12`.
- A commit message line `Work: G<n>` joins an agent to that work.
- A tracked work and its goal are one row. Back goes one level up. The panel docks beside the chat in a chat window.
- Review actions go to the agent that owns the review. The service posts nothing itself.

**Agents and teams**

- When you stop an agent, it waits for you. Other messages do not wake it until you speak or press Resume.
- Spawned agents cannot write in the main git checkout. They work in their own worktree.
- A lead and its team members sit together. A verifier gets a different model than the builder.
- Spawn limits count only live agents.
- A new `propose_lesson` tool and a lesson table on Evals.
- Goals stay open until their verify job ends, and a closed goal can be reopened.

**Speed and fixes**

- The service stays responsive while it reads transcripts, spawns agents and indexes past work.
- One live stream per page. Panels end in content or **Try again**, not endless loading.
- Many fixes to cut text, nested corners, light-theme icons and map cards.
- The desktop update window shows formatted release notes.

**Upgrade notes**

- New tables, `link_old` and `work_picture_base` among them, are made when the service starts. You do not need to do anything for that.
- The daily token cap for owner goals is gone. A `daily_token_cap` line in `owner-sources.json` now has no effect.

## 0.8.10

**Works and Sidekick**

- One id per work. Every work carries its goal id, `G<n>`. Old `W<n>` links go to the same work.
- Each work has one Sidekick panel with tabs: Work, Status, Screens, Code, Files, Tests, Reviews and Drafts. The tabs come from one list. A tab with nothing in it stays hidden. The panel updates live, with no reload.
- One commit shows as one row, also when two jobs cite it.
- Screens are grouped by page. Each shot of the same page is a new version, and a picker shows the older ones. The manual has a new section, "Sidekick: showing your work", and `docs/sidekick-standard.md` gives the long form.
- The plugin finds the commits, files, test runs and shots an agent makes and ties each one to its work at once.
- The Objects tab shows a screen next to the backend fields behind each element.
- Reviews open in the Sidekick too.
- Pictures in Works open large in place, as in the chat.
- Design tab pictures of a tracked work load again. Their address now carries the version.
- On Agents, a click on the dim area around an open picture closes only the picture, not the Sidekick.

**Goals**

- The owner's messages are goals with a title and a description that a small model writes. A new message joins the goal it belongs to. Related goals are linked.
- A goal closes by itself when its jobs are done.
- `agentnet context G<n>` prints the owner's words, the decisions, the features, the designs and the jobs of a goal. A new agent runs it first.
- `agentnet metrics works` shows numbers per work, read from a new log of work events.

**Leads**

- Teams can have one level of sub-teams: a top lead, sub-team leads and members. The lead types and who may spawn whom live in `config/hierarchy.example.json`. Copy it to `$AGENTNET_HOME/config/hierarchy.json` to change it.
- A lead splits its work into tickets. Each ticket is a child work with its own `G<n>`.
- An agent can run as copies, named `<name>-c<k>`. A copy gets its own git worktree only on a conflict.
- `agentnet goal assign G<n> <lead>` gives a work to a lead. When root spawns a member for a lead's work, it warns by default. Set `leads.root_rule` to `refuse` to stop it.
- `agentnet metrics leads` prints the lead layer's weekly line.
- A standing lead starts on its lead type's model, with the boot brief rules. A model named in a question no longer counts as a model pick.

**Reviews**

- A new Reviews page: a queue of pull request reviews that agents prepared, the findings on the diff lines, a verdict, and a held post that you can undo.

**Library**

- A new Library page with skills and stored prompts. Type `$` in the composer to pick one.

**Usage and context**

- The usage page splits the cost by model.
- Agent cost and context come live from the transcript.
- The composer has a context ring. Its popover shows what fills the context.

**Map and agent cards**

- Agent cards show the model under the name, a ring spinner while they work, the cost and the running time in seconds.
- A tap centres the card. Team cards fold.
- Reports move up to the next boss when their boss finishes.

**Desktop app**

- The desktop app reads code again. The app now carries the server's packages, so "tree-sitter-wasms not installed" no longer shows.

**Local instructions**

- Put `*.md` files in `$AGENTNET_HOME/local/` to add text for this machine only to every agent's instructions. Without the folder nothing changes.

**Fixes in tests and scripts**
- `scripts/spawn-agent.sh` works with bash 5 when no goal id is given. Before, `set -u` stopped it with "GOAL_ID: unbound variable".
- Test files that change `AGENTNET_HOME` or the hierarchy file now set them back after the file. Before, a later file could read a deleted folder or wrong limits.
- The `/feed` watch test no longer depends on a 500 ms window. It writes the line again each second, up to 5 s, while the poll tick is 60 s away. A busy macOS file-event service can be late or drop one event.
- The `/feed` test keeps a pending stream read when its wait ends. Before, the next chunk was lost and the test failed when other test files ran first.
- A late works timer no longer throws when the store is closed. It waits for the next pass, like the other works timers.

**Upgrade notes**

- New tables and columns are added when the service starts. You do not need to do anything for that.
- Old works and old data do not move by themselves. To give them their `G<n>` and fill the new panels and metrics, run these once, in this order. Each one is a dry run first; add `--apply` to commit:
  `bun scripts/one-id-migrate.ts`, `bun scripts/work-artifacts-backfill.ts`, `bun scripts/work-events-backfill.ts`.

## 0.8.9

**Routing**

- The job's estimated hours now pick the model. A small model reads the brief, splits it into steps and estimates the hours of each step, on the scale of public benchmark tasks. The sum of the hours picks the model by limits. You choose one of three priorities: cost, balance or quality. Balance is the default. The old hand-made score no longer decides.
- A model you name still wins. The risk floor and the usage reserve still apply.
- The Routing page shows each step and the whole job with its hours, its time band, its place among public tasks and example tasks of that size.
- Upgrade note: a routing file from before this version keeps working. Its old score keys are ignored. Your routing file now keeps only what differs from the shipped one.

**Teams**

- A project's archived team is reopened instead of a new numbered team.

**Map**

- A running background job stays on the map until its end signal arrives.

**Battery**

- The frosted glass is a flat fill, so nothing blurs live behind a panel. No animation was removed.
- Motion that nobody sees rests.
- The desktop app looks at the service every 30 seconds while no window is in front.

**Command line**

- `agentnet gc` starts again. It has a new `--dry-run` option that lists what it would remove. A new test starts every subcommand, so a broken command shows up before a release.

**Sidekick**

- The refer menu, the draft buttons and the rows on the Works page match the design.

## 0.8.8

**Sidekick: design and code**

- A work has a Design tab and a Code tab. An agent can link design frames (a Figma link or a screenshot) and a code plan to a work. You see the frames and the plan in the panel, and you can mark a part of a frame to refer to it.
- The agent on a work reads the design back: the frames with their pictures, the marked boxes and the plan. A box you refer to reaches the agent with a crop of the picture. The agent gets one message when you change a frame and one more when the boxes of a screenshot are marked.
- A frame shows whether its boxes are marked yet. A link that fails changes nothing on the work. Closing a work marks it done.
- The Sidekick home, a work, a draft and the Questions page have a new look: tiles, dates such as "3 Dec", and clear states for a message that waits, one you pick up and one you refer to. Tickets show their type. Needs you lists only the asks that are still open.

**Works page**

- The Works page has filters, Open, Built and Last columns, groups, and the work panel beside the list.

**Map**

- Background work (shells, monitors and subagents) shows on the map tray for every agent, including the director. The tray links leave the card from the right place, and the green pulsing line is gone.
- Agents that are gone leave the cards and the live chip after a while. Closed and failed agents fold into one Closed row.

**Battery**

- Endless animation runs only while the window is visible and has focus, so a background window no longer uses power.

**Chat**

- A work chip stays on one line in a narrow chat.

**Agents and routing**

- Every agent reads one agentnet manual before its first reply. It is made from the list of tools, so it always matches what agents can do. A new `capabilities` tool tells an agent which tools it has and when to use each.
- Agents write in plain, short sentences (Simplified Technical English).
- Routing picks how much to spend from your usage pace in each window, not from fixed lines. An unmatched code job no longer gets a wrong role.
- Spawn fixes: a new agent gets its job, goal and brief text in its first prompt, and the spawn tool starts agents the same way the command line does. The director opens fresh and says which folder it uses on first start.

## 0.8.7

**Sidekick panel**

- Works, drafts and references open in one side panel with one set of controls. Each kind of work (a draft, a review, a file, a link and more) has its own view in that panel, and the panel remembers what you had open.
- A draft no longer sits in the chat as a card. The chat shows a small chip with the live status, and the draft opens in the panel. A new draft never pulls the panel away from a work you are reading.
- `work_draft` now covers more kinds of work, and every status change goes through one place, so the chip and the panel always agree.

**Message queue**

- Send now lets out only the message you clicked. The others keep waiting.
- A waiting message with pictures shows them as a small stack of thumbnails.

**Jira chips**

- The issue type keeps its colour, the assignee photo sits inside the pill, and a chip that missed its first read tries again.

**Desktop app**

- The Code tab in the desktop app no longer says "tree-sitter-wasms not installed". The app now ships every package the service needs.

**Look**

- Corners are concentric everywhere: an inner box follows the corner of the box around it. Menus, cards, tiles, the tool box and the question card options were adjusted.
- A work chip's status pill reads clearly on the light chip.

## 0.8.6

**Sidekick on for everyone**

- Sidekick runs on every install with no setting. The `AGENTNET_WORKS` switch is gone, so the desktop app gets works, drafts and references too.

**Videos in chat**

- A new `video` chat kind: an agent can show an mp4, webm or mov file from its work folders as a player in the chat, and a video path alone on a line shows the same player. Videos stream with HTTP Range, so seeking works. Secrets, files outside the work folders and files that are not really video are refused.

**Message queue**

- A message sent while an agent works waits in a list above the message box instead of in the chat. Each waiting message has two buttons: send it now, or cancel it so the agent never gets it. The old Send now button and the dashed bubble are gone.
- Waiting messages are kept on disk, so a service restart no longer loses them, and a message that was already delivered never shows as waiting again.

**Jira chips**

- A Jira chip shows the issue type (Story, Epic, Task, Spike, Bug and more) as its own mark, and the assignee as a round photo instead of the name. The hover card adds type, priority, reporter, parent and last update. Photos are fetched and cached by the service, so the page loads nothing from Atlassian.

**Chat fixes**

- A picture card takes the picture's own shape and is never drawn larger than it is (a wide screenshot strip was cropped and blurred).
- Long file names and file paths are no longer hidden as `•••` by the secret filter.

## 0.8.5

**File preview**

- Markdown, HTML and SVG files open rendered, with a Raw switch to see the source. Code blocks in rendered Markdown can be copied and unfolded.
- Inline code that holds a tag shows as text and no longer breaks the rest of the page, in the preview and in chat.
- Esc closes the preview after a click inside an HTML or SVG file. An SVG without a size fits the frame, and HTML and SVG sit on a neutral checker instead of a white page.

**Link cards**

- Link cards read their item with one general reader for every provider. The Jira card now fills from the claude.ai Atlassian connector.
- Confluence and GitHub cards ask the tools those servers really have.

**Old plugin banner**

- The "sessions use the old agentnet plugin" banner clears after Reload all. A reloaded session said hello again, but that hello was dropped as a duplicate.

## 0.8.4

- Maintenance release.

## 0.8.3

**Desktop app updates**

- The app looks for a new version every 15 minutes (was every hour) and when you bring it to the front, and downloads it in the background at once. A look that says "up to date" right after a release looks once more 5 minutes later, because GitHub serves the release feed from a short cache. When the download is ready, the menu and the update window say **Restart to update**.

**Releases**

- Every merge into `main` of the public repository is now a release, built in GitHub Actions: the next version (patch, or minor/major from a `[release:minor]` / `[release:major]` line or a `release:minor` / `release:major` pull request label), every version file, the changelog and release note, the signed and notarized Mac app and the GitHub Release. A newer merge cancels a release that is still building. Work goes to `develop` through pull requests, where ci runs with cached packages. See `docs/releasing.md`.

**Agent marks**

- The dotted globe now shows a change of state as a change of size, from its centre. The working globe fills its place, the idle one is smaller and the stopped one smaller still; the place itself keeps its size, so nothing beside it moves. Working to idle and idle to stopped only shrink. Idle to working, and a restart, collapses into the centre and expands as the working globe. When a new agent's card forms, its globe expands from its centre to the working globe. With Reduce Motion on, the old globe fades out over the new one and nothing scales.

**Hooks**

- A Claude Code session you start yourself in a terminal, with the agentnet plugin loaded, now joins agentnet on this machine as one row named `terminal-<id>` and reports its hook runs like any agent: "running <hook>" shows in its chat, the tool call box and the map card. It joins only on loopback, with the owner's local credential (`run/root.token`, read once for the join); after that it speaks with its own member token. With no credential file, or an `AGENTNET_URL` that is not this machine, it stays inert as before. A `claude -p` run never joins, a row goes when the session quits, and a row left by a killed terminal is archived when the next one joins.
- A message that waits in the queue (the dashed bubble with Send now) now says why: "Queued, root is busy (a hook runs: <name>) and reads it next", or what it runs, instead of a bare dashed bubble.

**Agent lines**

- An upgrade check that can never match (its output text is part of the command text, or it names several commands) is now refused when proposed, with the reason. An agent can replace its upgrade once, while no step or proof used it. An unmet upgrade now warns once, then lets the step or done report through, is marked not kept and root is told: it can no longer hold a job open.

**Plugin updates**

- Each session now tells agentnet which plugin version it loaded. When a running session uses an older one than the app ships, the Agents page (map, cards, list) and every chat show one banner: "N sessions use the old agentnet plugin", with Reload all. Reload all types `/reload-plugins` into every session agentnet runs (it waits for the end of a turn if one is running; a session with a dialog or a typed draft is named instead). A terminal session you started yourself is listed with "type /reload-plugins in that terminal". The banner goes when all are current. Sessions that started before this version report no version, so they count as old once.
- **Settings, Terminal sessions** (and `agentnet plugin install | uninstall | status`): one click installs the agentnet plugin into your own Claude Code (user scope), so a `claude` you start in a terminal joins agentnet without `--plugin-dir`. It adds the app's folder as a local marketplace (`.claude-plugin/marketplace.json`) and installs `agentnet@agentnet`. Nothing is changed until you click; a copy you installed follows the app (new version or a moved app) at the next start; Remove undoes both steps. Set `AGENTNET_PLUGIN_SYNC=0` to stop that follow-up.
- When you bump the version for a release, also change `PLUGIN_VERSION` in `plugin/hooks/register.ts`: a test keeps it equal to `package.json` and `plugin/.claude-plugin/plugin.json`.

## 0.8.2

Hooks show while they run, the Hooks page names and times every hook, and the agent map draws steadily.

**Hooks**

- A configured hook now shows as running from its first moment, however fast it ends, in the chat row, the tool call box and the map card. (A session you started yourself, outside agentnet, did not show hooks yet in this version: see 0.8.3.)
- The Hooks page names the shipped triage hook "Triage each prompt" (it showed `agentnet"`), and finds its log when the app was installed in another folder.
- Hooks without a log file of their own now show runs, failures and times, taken from Claude Code's transcripts.
- New template: **Auto-compact**. A Stop hook that compacts a tmux session by itself past 300k tokens, at most once per 20 minutes. It does nothing outside tmux.

**Map**

- The lines move with a card while its size changes, instead of stepping behind it.
- After a switch between Map and Cards, or 2D and 3D, the map draws the same way as on first open.

## 0.8.1

The agentnet desktop app for Mac, signed and notarized, now on the Releases page; it updates itself from GitHub. The chat also gets a Questions panel, a box for waiting on CI and buttons for terminal permission prompts.

**Desktop app (macOS)**

- Download the `.dmg` file from this release, open it and drag **agentnet desktop** to Applications. It is for a Mac with Apple silicon and macOS 13 or later. The app carries the agentnet server, so you need no checkout and no Bun.
- The app is signed with a Developer ID and notarized by Apple.
- It updates itself from GitHub Releases: it looks on start and every hour, downloads in the background and installs on restart or quit. A feed folder address that you set still wins.
- One **Software Update** window shows every update state: checking, downloading, ready, up to date and failed, with the release notes and **Try again**.
- If you built the app from source, install this one once from the `.dmg`. macOS does not update an app to a build with another signature. Your data stays.

**Chat**

- **Questions panel.** A button in the chat header opens every open question and a folded list of the answered ones, each with a jump to the reply that asked. The asking reply is marked in the feed, and an answer in your own words shows under its question.
- **Waiting box.** A command that only waits on CI (`gh pr checks --watch`, `gh run watch`) shows as a box with the pull request, a progress bar, one row per check, the raw output and the command. A failed check comes first, with a link to its run. A command that runs in the background fills in while it runs.
- **Terminal prompts.** A permission prompt that only the terminal could answer now shows its question and choices as buttons on the chat card. A tap that does not go through says why. Choices that switch the permission mode are not offered.

**Documentation**

- The README leads with the desktop app. The steps for running the server without it are in `docs/server.md`.

## 0.8.0

The chat shows what an agent is doing, waiting for and asking, and you can answer it there. The map is rebuilt, there is an Electron desktop app for macOS that you build from source, and plan usage now comes from Claude Code's status line.

**Before you update**

- **Usage numbers need one setup step.** agentnet no longer reads Claude Code's login token and no longer calls an undocumented usage endpoint. The 5-hour and weekly numbers now come from Claude Code's status line. Add agentnet's status line to `~/.claude/settings.json` (see `docs/usage.md`). Agents with their own config folder get it automatically. With no reading, no stop line stops anything.
- **Stop lines are per window.** The 5-hour and weekly windows each have a line from 50 to 99 %, default 95. Before, the line could not be below 90 %. A value you already set is copied to both windows.
- **Messages you type go through the agentnet plugin only.** Nothing you type is pasted into tmux. An agent that is mid-turn takes your message when the turn ends. An agent with no connected plugin shows that it is waiting and takes the message when it connects. Waiting messages are kept in memory, so a service restart drops them. **Send now** and **Stop** use the plugin from Claude Code 2.1.325. `AGENTNET_OWNER_VIA_PLUGIN` no longer does anything.
- **The floating chat window is gone.** A chat now opens beside the page or over it.
- **Agents no longer get `AskUserQuestion`.** Its picker shows only in the terminal. Agents ask in plain text or with answer buttons in the chat.

**Chat**

- A new chat view: a tab per chat, open questions, plan and progress pinned by the composer, a chat beside the page with a draggable divider, a full chat mode (Cmd+Shift+F), and a window per chat.
- A live line says what runs for the agent: thinking, writing, a tool, a hook or a compaction. A slow hook is named, with its time against its usual time.
- Claude Code permission prompts show in the chat and you can answer them there. Nothing is approved without your tap. For a prompt that only the terminal can answer, the chat says so and offers **No**.
- An open question sits on the composer, one at a time, with an optional note. The answer goes to the agent through its plugin. A new review block shows a review draft that is not posted yet.
- Every agent question has a last field where you type your own answer.
- The **All / Messages / Terminal** switch is gone. A chat always shows everything.
- One **Send now** button covers every waiting message. A message that was dropped shows as failed, with Retry.
- Web links, commits, pull requests, tickets and message numbers show as chips with hover cards. To fill a card, an agent's plugin can call a read tool of its own MCP servers for a linked item, such as a ticket or a mail. The service also reads the title and icon of public web pages.
- Pictures that a tool returns show in its tool box. Background shell cards show live output.
- Messages that you send through a Claude Code channel plugin, such as Telegram, show as your own.

**Map, agents and director**

- The 2D map is rebuilt: compact team blocks on a dot grid, panning and zooming at any size, and much less work per frame on large teams.
- An agent that waits for background work now shows as busy, not idle.
- Agent details open as a pane beside the map. Each agent's menu has **Reload plugins** and **Restart**, which resumes its own conversation.
- The director has **Restart fresh**: it writes a handoff and starts a new conversation with the same start command.
- The director checks that Claude Code is signed in before it starts.
- `--permission-mode` sets a new agent's Claude Code permission mode. The mode is kept and shown. `bypassPermissions` needs the root token.
- A machine with no director opens on a first-run checklist for Command Line Tools, Homebrew, tmux, Claude Code and sign-in.

**Desktop app (macOS)**

- A new Electron app for the web app, in `desktop/`. It carries the server, so a packaged app needs no checkout. It has menus, notifications for asks with answer buttons, a Dock badge, chat windows, remote servers through pairing, and updates from a feed folder that you host.
- This release has no app download. Build it with `cd desktop && npm install --include=dev && npm run build`. The build is for Apple silicon, signed ad hoc and not notarized. See `docs/desktop.md`.

**New screens (preview)**

- A second set of screens in the style of a Mac app is under `#/next/<page>`. The current screens stay the default. The new screens also have an **MCP** tab that switches a session's MCP servers off or on (Claude Code 2.1.332 or later).
- The current app pages are laid out again: one head row, tiles as tabs and a detail pane beside the list.

**Evals**

- Each run gets a quality score, and brain lessons are judged on time, cost and quality against a noise floor. Exam versions are frozen.
- A run has a time limit and its processes are ended. A finished run is no longer lost to a locked database.

**Fixes**

- A message you send no longer waits about 5 seconds before the agent's turn starts. The triage hook now runs in the background.
- The triage classifier no longer has Claude Code's tools, so it cannot run what a message asks for.
- Model routing takes a model from your request only when you ask for that model.
- Linking an owner item to a step no longer answers 500.
- Starting the director closes a leftover director session by itself.
- Small background `claude -p` calls no longer save a session, so the director chat no longer shows your message twice.

## 0.7.2

Resume director works after a restart. Tapping an agent card opens a rebuilt chat, the 2D map and agent cards are redrawn, and apps can pair with the service instead of copying a token.

- **Director:** Resume director works after a restart. On a director with its own Claude config dir and account token, both now reach Claude itself, and the earlier conversation is found. Resume and Start fresh also work on installs that require a token on every call.
- **Chat:** a card opens the agent's chat as a side panel that can be resized, floated or expanded. Work shows as one trail per turn with the plan steps; replies render cards, file previews, text markers and sandboxed live UI; pictures can be pasted. Replies arrive faster and a message waiting for a busy agent offers Send now.
- **Owner messages** reach an idle agent through its plugin as your own prompt. `AGENTNET_OWNER_VIA_PLUGIN=0` types every message through tmux.
- **Pairing:** an app asks for access, you approve it on Asks, and Settings lists and revokes paired devices.
- **Map:** redrawn 2D map and agent cards, a colour per agent, greyed idle cards, resizable side panels.
- **Evals:** a fixed exam per brain, a task miner, an isolated runner and a read-only Evals page. Lessons from brain files load only with `AGENTNET_BRAIN_LESSONS=1`.
- Fixed: a done report could answer 500 on a goal with owner items; a message delivered as a turn ended left the agent idle.

## 0.7.1

Trends show whether the system is improving, and no tool answer floods an agent's context.

- The plugin's tools answer in pages: `list_agents` (compact rows, `limit`, `since`, `life`, `boss`), `owner_goals` and `list_checks` return newest first with a total and a `next_cursor`. `get_status` leaves out the evidence of earlier closed jobs unless `jobs=all`. `inbox` returns at most 40 KB of bodies per call and leaves the rest unread. Any other answer over 60 KB becomes a short notice that says how to page.
- The Asks page drops reports from agents that are already closed.
- `agentnet metrics` and a Trends tab on the Scores page show whether the system is improving: closed jobs per kind of work and week, with median time and cost, rework, owner rounds and how often the owner came back with a problem. See docs/metrics.md.
- The Trends tab opens with two line charts, usage per job and cost per job, one point per day for 14 days, a line per kind of work plus all work, and one plain sentence under each saying how the last 7 days compare with the first 7.

## 0.7.0

The Hooks page shows every hook that runs, the Waiting page is gone, and the Asks page reads in plain words.

**Hooks**

- The Hooks page lists the hooks of your Claude Code settings file (`~/.claude/settings.json`) next to agentnet's own, and the hooks of every enabled plugin. Each row says where the hook is set.
- Switching a hook in your settings file off or on works like the others: a backup first, a check of the result, and a restore if anything looks wrong. "Roll back" puts back the newest backup of either file.
- Plugin hooks are read only and labelled with the plugin name. Switch the plugin off to stop them.

**Asks**

- The Waiting for you page is removed. Old `#/waiting` links open Asks. Its questions (with their answer buttons) and unread reports now sit on Asks.
- Asks has three groups: Needs your answer, Waiting on an agent, Done. Each row says who asks, what they want in one sentence and since when. The detail says what every button does.

**Agent definitions ("brains")**

- Spawns can start from a brain: a Claude Code agent file (`<name>.md`, YAML frontmatter with `version`, `reads` and `skills`, plus a markdown body) kept in a folder outside this repo. Set `AGENTNET_BRAINS_DIR` (default `~/.agents/brains`); brains are off when that folder has no `index.json`.
- `spawn-agent.sh --brain <name>` picks one. Without it, the service maps the role through `index.json` (`roles`, then the role's last word, then `default`). There is no keyword scoring. An unknown brain refuses the spawn.
- The brain text goes first in the agent's appended system prompt, before the house rules. The agent record and the agent panel show it as `<name>@v<version>`.
- The persona catalog picker (`pick-soul.sh`) no longer runs at spawn. `--soul` is ignored with a warning. Only a workspace soul (`ws/...`) from an adopt run still loads, after the brain. The catalog files stay as they are.

## 0.6.0

The agentnet API now needs a token or a login by default. Also: a redesigned web app, a 3D office next to a new 2D map, and agents that work from a short plan instead of a growing task list.

**Security**

- Every call to the agentnet API now needs a credential. Before, any program on this machine could call it. On first start the service writes `run/root.token` and `run/panel.token` (mode 0600, in a 0700 folder).
- Each agent uses its own token, and agent tokens are read-only on the web app's routes.
- The web app asks you to log in. Run `agentnet login` to get a one-time link (valid 60 seconds, single use); it sets a cookie session. Cookie writes are only accepted from the same origin.
- Two opt-in flags keep the old open behaviour, one per side: `AGENTNET_LOOPBACK_ROOT=on` (agent routes trust this machine) and `AGENTNET_PANEL_LOGIN=off` (the web app needs no login on this machine). This is not recommended. `GET /v1/health` lists the flags that are on.
- `agentnet serve` now stops its server when you stop it, so no server is left listening on the port.

**Agents map**

- The 2D map is new. The director sits at the top, each team has its own region, and reports nest under their boss. Lines between agents run as fibers with ports that dock into a socket on each card.
- Live changes animate in place, and a message travels along the fibers as a light beam.
- Pan, zoom and rotate the map with the mouse, trackpad or touch.
- A 2D | 3D switch opens a 3D office: a miniature built in code, with jointed people at their desks, furnished rooms, doors and a city below. People gesture while they talk. Labels never cover each other, a wall sign or a speech bubble, and never get cut by the edge of the view. On a phone the camera frames the room you picked.
- The map has clear states for loading, slow, down, empty, offline, stale data and a 3D view that could not start.

**Agent and team panels**

- The agent panel has Now, Tasks, Messages, Usage and Trail tabs, an action bar and a Stop button that asks first inside the panel. It pushes the cards aside instead of covering them.
- The Trail tab shows the agent's steps on a rail with times, branches and gates, and it moves with the live stream. The panel header shows state, time in that state, model, step count and a context ring.
- The Messages tab reads like a chat and renders safe markdown.
- The team panel has People, Channel and Tasks tabs. People is a crew tree: members as indented rows under their boss, with live cards and a detail popover. Closed members stay under their last boss.
- Agent names break at a hyphen, never before the trailing number.

**Jobs and plans**

- An agent now works on a job with a plan of at most 7 steps (12 with steps added later). Each step closes with evidence that the server checks where it can, and the done report closes the job. The Claude Code plugin gives every agent the new tools `plan_set`, `step_done`, `step_add`, `step_drop` and `job_open`, and gives the root agent `ask_close`. The old task tools still work as aliases, so running agents do not break. Tool calls that only read (Read, Grep, Glob, ToolSearch) never wait on the work gate.
- The plan shows on the agent panel, on the cards and on the team panel.
- A task message from the boss stays open until it is answered, turned into a step, or closed by the report. Closing an agent closes its open job and records the open steps. `spawn-agent.sh` now asks a new agent for a plan of steps instead of a task list.
- Every refusal is written to the event log with its rule.
- Scores and grades are per closed job and per run of a name, so a grade never lands on a later agent with the same name. The root agent's `grade` tool now takes the job and the run instead of a task id. The discipline score has five parts: work seen, proof, plan kept, not dropped, closed. See `docs/task-discipline.md`.

**Pages**

- New layout: a left rail on desktop, tabs with a More sheet on a phone, full width on every screen.
- Command palette on ⌘K (Ctrl+K), and a search button on a phone.
- Waiting for you: one page with every report that waits on you, with counts in the rail and tabs.
- Usage, Scores, Trails, Search past work, Activity, Hooks, Routing, Personas and Settings are all redesigned. Highlights: Usage stays inside the window and names the mode in words; Scores puts the grade next to the cost; Hooks shows one row per hook with an undoable switch and a Backups menu; Routing shows each pick with its score breakdown and lists unsaved rule changes before you save; Activity filters by agent, from or to.
- Settings has three columns and keeps the theme per device. It shows the data folder, and the reset confirm says what is kept.
- Director setup is a full page with a step rail and a side panel. The review groups changes by area.
- One offline bar on every page shows when the connection was lost.
- Light theme colours for on and off states now reach 4.5:1 contrast.

**Trails**

- Trail stats come from a cache that refreshes in the background, so the page never waits on a slow count. The server recomputes every 5 minutes only while someone watches Trails, and pushes the new figures to the page.
- Trail search skips sessions from private workspaces. Add your own patterns with `AGENTNET_TRAIL_PRIVATE` (a regex).

**Website**

- The project site is now one feature per scroll step: the map, the 3D office, plans, trails, chat, teams, Waiting for you, past work, and cost and scores. Each step has a short muted recording made with demo data. Only the step in view plays, and reduced motion shows still images without snapping.

**Fixes**

- A finished background shell or monitor now closes its row. Before, it stayed "running" until it went stale.
- A spawned agent gets 180 seconds to say hello before it counts as failed, so slow starts on a busy machine are no longer killed. Change it with `AGENTNET_HELLO_MS`.
- The test suite never reaches the real tmux server, so running the tests no longer closes live agents.
- Spawned agents get the project from the brief's repo, not from the folder they were started in, and use background Bash for long jobs.
- `GET /v1/health` reports the data folder as `home`, shortened with `~`.

## 0.5.9

The numbers in agent names stop climbing, and a finished team closes by itself.

**Agent names**

- A new agent could be named `mobile-dev-20` in a team that had never had a mobile developer. The next number was taken from the member lists of every team, and those lists keep the names of agents that were closed long ago. The number now comes from running agents only: a new agent gets the lowest `<role>-N` that no running agent holds, so the first one is `mobile-dev-1` again. Names stay unique across the machine, so two teams that both run a mobile developer get `-1` and `-2`.
- `spawn-agent.sh @mobile-dev` lets the service pick the number. The script reads the final name from the reply and prints it. A full name such as `mobile-dev-3` still works. If that name is running already, the error says so and tells you to give the role alone.

**Teams**

- A team is archived when its last agent is closed, from the command line, the API or the Close button. The reply lists the teams that were closed (`teams_archived`). A team with a running member stays open, and so does a team that has not had an agent yet. The director alone does not keep a team open.
- An archived team becomes active again when an agent joins it.

## 0.5.8

The map no longer keeps finished teams listed.

**Map**

- A team whose agents have all been closed left its chip on the map for as long as the director was one of its members. The director is always running, so those chips never went away. The director alone no longer counts as a live member, and the chip goes when the last agent is closed.

## 0.5.7

Setup of an existing workspace no longer leaves you stuck, and a new agent no longer dies at Claude Code's first-run questions.

**Setup scan**

- The read-only scan session has its own name, "setup-scan" (shown as "Setup scan"). It no longer registers or shows as the director ("root"). The real director can always join after it.
- Say "go", "yes", "apply" or "finalize" in the scan session's chat and it applies the setup itself. It uses the same path as the Apply button, with the same backups and Rollback. If you made a plan in the panel, that plan is used. Without one, the default picks are used. It asks you first if files outside the workspace (~/.claude) change.
- Line edits are checked again when you apply. If the text moved in the file, it is found again by its content. If the text is gone, that one edit is skipped and listed in the result. You never have to check line numbers.
- The scan session can send a new report while you are still deciding. The newer report replaces the old one and the plan is reset. No cancel or rescan is needed.
- Leftovers of the old agmsg setup (its tool server, hooks and lines in CLAUDE.md files) are selected by default in the plan. Other lines in the same finding stay off.

**Spawning agents**

- A new agent in a folder Claude Code has not seen before no longer dies at the "trust this folder" and ".mcp.json servers" questions. Before it starts, the spawner trusts the folder and enables only the servers the agent needs (playwright by default, `--mcp a,b` to change it). All other servers found are disabled. Answers already given are kept. `agentnet trust <dir>` does the same by hand.
- If a session still ends before it joins, the spawn output now shows the last lines of its screen, so the reason is never silent.

## 0.5.6

The director can now join after an earlier setup attempt left a stale entry behind.

**Director setup**

- In "Adopt my workspace", the scan session registers as the director too. It is now removed when the scan is applied or cancelled, so the real director can join at step 7. Before, step 7 failed with "root is live already" and Retry could not help.
- Setting up the director also no longer fails when an earlier attempt left an entry that never connected. An entry that never said hello within a minute, or whose process and session are gone, is replaced. A director that is really running still blocks a second one.

## 0.5.5

The director now always starts with the agentnet plugin, or tells you why it could not.

**Director setup**

- If the director could not join agentnet (for example agentnet did not answer), Claude Code no longer starts without the plugin and sits at an empty prompt. The start stops and the page shows the reason.
- The join call no longer goes through a network proxy set in your environment. On a work laptop with a proxy, this call to your own machine failed without a message.
- If Claude Code is ready but the director does not say hello within 15 seconds and the plugin was not passed to it, the page says so and offers Retry.

## 0.5.4

Setting up the director no longer needs a terminal. Claude Code's first-run questions are answered for you, and a stuck start shows what is on screen with buttons.

**Director setup**

- The step "Director said hello" no longer ticks "Claude Code questions answered" while a question is still on screen (theme picker, sign-in picker).
- agentnet marks the director's folder as trusted in Claude Code's config before it starts (it merges one flag, with a backup of the file first) and answers the theme and "press Enter" screens itself.
- A screen agentnet does not know is shown as text on the page, with buttons for Enter, Down then Enter, and Esc.
- A sign-in problem or a refused join (for example an older director is still registered) fails at once with a plain reason and a next step.
- Every "run tmux attach" text is gone from the page and the CLI.

**Adopt**

- An MCP server named after a message tool (a name ending in msg, mail or inbox) is now offered to switch off. Before, only plain lexicon words in its name or command counted, so it was skipped.

**Teams**

- An agent in two teams can always reach its own boss and its teammates. An older team's lead no longer blocks them.

## 0.5.3

Adopt can now switch off the old message system for you: hooks in many repos and the MCP server in your own Claude Code settings. The After adopt summary is easier to read.

**Park for me**

- Hooks across repos: one finding can switch off the inbox hook in every repo, including each repo's `settings.local.json`. The card lists the repos with a checkbox each, so you can leave one running.
- Your own MCP server: an MCP server registered in `~/.claude.json` can be switched off too. agentnet moves only that entry into its backup and leaves every other byte of the file as it was. Undo puts the entry back, even if Claude Code changed the file in the meantime. Secrets in the entry stay out of the plan, the preview and the run log.
- The old message system itself no longer shows as "do by hand". Once its hooks and server are parked, the card reads "Parked by the actions above". If you keep any of them, it reads "Keeps running beside agentnet".
- The scan now prefers real actions over "do by hand". Hand steps are left for things like a running tmux session, a launch agent or a cron line.

**After adopt summary**

- One line on top: the director, how many things keep running, how many are switched off.
- Sections are stacked instead of three narrow columns. Hooks are grouped by repo, closed by default, and open with an animation.
- Plain names such as "Stop hook: runs check-inbox.sh", short paths with the full path on hover, and a clear label where a command was hidden because it held a secret.
- It follows your choices live: a repo you leave on moves to "Keeps running".

**Large `~/.claude.json`**

- The scan could not read `~/.claude.json` once it grew past 200 KB, so MCP servers there were never seen. That file is now read up to 16 MB, for MCP entries only.

## 0.5.2

When the director cannot start, the setup window now shows why. Reset director now really starts you over.

**Director start failures**

- If Claude Code exits right after it starts (an old version, not signed in), the Director ready step shows what it printed, its exit code and a hint: update Claude Code, or run `claude` once and sign in. The tmux session step stays green and "Claude Code is starting" shows the failure.
- A director whose process has exited is no longer counted as running. Retry and Reset work on it as on a missing one.

**Reset director**

- Fixed: after Reset director, opening setup jumped to "Director ready" with nothing started and reported "The tmux session ended before the director connected".
- Reset now returns to a first-run state. It undoes an applied adopt run (files you changed since are kept), clears the adopt state, the start record and the director's prompt files, and removes the director home note if you did not edit it. Your projects, backups, Claude transcripts and Claude login are never touched.

## 0.5.1

Adopt setup is one guided flow, explains what it changes, and no longer hangs on "waiting for director".

**Guided setup**

- The first-run window walks you through the steps in order: folder, setup type, scan, review, preview, apply, director ready. Only the next step is active, and a step turns green only when it is really done. A director that was already running no longer turns steps green early.
- Each finding says what it changes, as **Now** and **After** in plain words.
- An **After adopt** panel in review and preview shows your team (director, workspace souls and roles), what keeps running, what gets switched off (backed up) and how messages flow.

**Director start after Apply**

- Fixed: after Apply the page could wait forever. The director starts in a hidden tmux window, and Claude Code was waiting there at its folder-trust or MCP-approval question.
- The Director ready step now shows the real stages (tmux session, Claude Code starting, questions answered, director said hello) with a 5-minute limit, then the reason, the last terminal lines and **Retry**.
- When Claude Code asks to trust the folder or approve MCP servers, the step shows the question with one button. agentnet sends the keys only when the terminal shows exactly that question. MCP servers that adopt switched off stay unchecked.
- Rollback also undoes the `.claude/settings.local.json` that Claude Code writes when the MCP question is answered.

**Agents**

- An agent whose tmux session ended is shown as lost instead of idle. Messages sent to it are refused with state `lost` (HTTP 409), so callers can fall back, and its unread messages are delivered when it is spawned again.

## 0.5.0

Adopt an existing Claude Code workspace: agentnet scans what you already have, shows every change as a diff, backs up what it touches and can undo it.

**Adopt my workspace**

- The first-run window has a new choice in step 2: **Adopt my workspace** next to **Clean**. Use it when your project already has its own `CLAUDE.md` rules, hooks, MCP servers or per-repo agents.
- **Scan.** A collector gathers signals (hooks, MCP servers, instruction lines, running agent panes, repo agent definitions). It never reads `.env`, keys or tokens. The director reads the evidence in a read-only session that starts by itself, with project hooks and project MCP servers off, and never writes into the workspace. **Basic scan** makes no model call.
- **Review.** Findings show as cards. Per card you choose: switch off a second message system, add repo agents as workspace souls, replace identity lines, or keep as is. Things only you can do (stop a tmux session, unload a launchd job) show as commands to copy; agentnet never runs them. Changes to global files sit behind their own checkbox. Neutralising instruction lines is off by default and opt-in per line.
- **Preview.** Every file with a real diff and every file it creates. Apply refuses (409) when a file changed since the preview.
- **Apply.** Everything touched is backed up first under `$AGENTNET_HOME/adopt/<runId>/`. A failed step rolls the run back by itself.
- **Undo.** One-call rollback. A file you edited after Apply is kept and reported unless you force it.
- The director then starts in your workspace in adopt mode. Your `CLAUDE.md` and rules still load; a precedence block makes agentnet the only coordination layer while repo rules still win on project matters.

**Workspace souls**

- A repo agent definition (`.claude/agents/<name>.md`) becomes a soul `ws/<name>`. Spawning with role `<name>` starts the agent in that repo with that soul. Souls are copies with the source sha stored; the shipped arsenal is never written.

**CLI**

- `agentnet adopt scan --dir D [--static]`, `adopt plan --scan ID [--accept all|recommended]`, `adopt apply --plan ID [--confirm-global]`, `adopt rollback [RUN] [--force]`, `adopt runs`. `rollback` and `runs` work with the server down.

**Other**

- `AGENTNET_NO_DIRECTOR_START=1` starts the server without spawning the director (for scratch and test runs).
- Preview footer buttons stack on narrow screens (380 px and below).

See [Adopt an existing workspace](docs/director.md#adopt-an-existing-workspace).

## 0.4.6

New releases show up within about 10 minutes, and you can check by hand.

- The release check runs every 10 minutes instead of every 6 hours. It sends the last ETag, so GitHub answers "not changed" (304) almost every time, and those answers do not count toward GitHub's rate limit.
- An open page refreshes its update status every 10 minutes too.
- **Settings → Updates** shows the current version, the newest known release and when it was last checked, with **Check now** and **Update now**. Before, a check could only be forced from the update pill, which only appears once an update is known.
- Hooks page: hook commands with a quoted script path (`node '/path/hook.js'`) no longer show a stray quote in the name, and arguments after the script no longer replace its name.

## 0.4.5

Talk to any agent as yourself, see its terminal live, and get the director back after `/exit`.

**Chat tab: one live timeline**

- The Chat tab of every agent, the director included, shows agentnet messages and the agent's terminal activity together: your prompts, its answers, and its tool steps as short rows ("Running tests", "Editing App.vue"). Filter by All, Messages or Terminal. Text passes through the same secret redaction as the rest of agentnet.
- Message box with two modes. **You** types straight into the agent's terminal as you. **agentnet message** sends an info, task or question as root, as before. The director only has **You**.
- An agent that runs outside agentnet's tmux windows shows why the box is off.
- While Chat is open, the panel folds its action rows away so the timeline gets the room; on a phone the sheet opens almost full height.

**Director: resume and reset**

- After `/exit`, the director card says "Not running" with **Resume director**, which reopens the last conversation (`claude --resume`) in the same folder, and **Start fresh**. If the old conversation file is gone, it starts fresh and says so. The map node does the same.
- New **Settings** page with **Reset director** (two-step confirm). It stops the director, writes a backup line to `<home>/data/director-resets.jsonl`, forgets it, and shows the first-run setup again. Agents, teams, tasks, scores and conversation files are kept.

## 0.4.4

Open window on the director always works, and agents keep their task lists honest.

**Director window**

- Open window finds the director wherever it runs: the `agentnet-root` tmux session, the old `agentnet-director` session from 0.4.1 (renamed to `agentnet-root` on its own), or any tmux pane that holds the director's process.
- A director you started in a terminal agentnet cannot open (and no terminal app found): Open window offers "Move the director into an agentnet window". It stops the director and starts it again in the same folder, inside its own window. Resume the old conversation with `/resume`.
- A director that is gone shows "Not running" with a Start director button. It starts the director where it last ran and opens the window. Terminals inside Cursor, VS Code, iTerm2, Ghostty, Warp and WezTerm are recognised.

**Task discipline**

- Five strict task rules, all on by default: done needs a started task, work needs a task in progress, one task in progress at a time, no "done" report with open tasks, and a grade penalty for skipped steps (the raw grade is kept). Each rule has a switch in `<home>/config/task-discipline.json`; `AGENTNET_TASK_STRICT=0` turns them all off. See `docs/task-discipline.md`.
- A discipline score per agent and per day, on the agent panel and a new Scores page with a daily trend. `agentnet discipline` prints it.

**Requirements**

- Claude Code 2.1.293 or later (2.1.318+ recommended). `agentnet doctor`, `agentnet init` and the plugin warn on an older version.

## 0.4.3

Update now works when agentnet runs in the foreground.

- If you started agentnet with `agentnet serve` (or an agent started it in a background shell), Update now on the update card is no longer greyed out. The updater installs the new version, stops the old server, and starts the new one on the same port with the same settings. If the new version does not come up, the old one is started again.
- In foreground mode the card says so, and suggests `agentnet install-service` to keep agentnet running after a reboot.

Coming from 0.4.2 in the foreground: run `agentnet update` in a terminal once. The server needs to start on 0.4.3 before the page can update it. A service install (launchd or systemd) updates from the header pill as before.

## 0.4.2

Fixes from a fresh install.

- "Start director for me" now starts the director in the tmux session that "Open window" looks for. Before, Open window failed with "no tmux session".
- A director you started in your own terminal: "Open window" brings that terminal app to the front, or says where the director runs, instead of a raw error.
- First-run setup: a "Choose…" button opens the system folder dialog (macOS, and Linux with zenity). Typing the path still works.
- Shipped hooks (prompt triage, usage guard, task guard) now show their runs on a fresh install, without a hook catalog file.

## 0.4.1

- Agent cards on the map show what the agent is doing now. The status line follows the newest signal (tool use in plain words, such as "Running tests" or "Editing App.vue"), and turns into "Idle · last: …" after a minute without activity. Before, a task title could stay on the card for several minutes while the agent was doing something else.
- Blocked agents, open owner checks and agents waiting for a reply show that first.
- The Linux test for the systemd update mode no longer fails in CI.

## 0.4.0

Update from the web app, a guided first run, ready-made hooks, and checks that wait for you.

### Update in one click

- A pill in the header shows when a newer release is out. Its sheet shows the notes, then runs the update with live progress: fetch, build, restart, reconnect.
- If the build or health check fails, agentnet rolls back to the version you had. Your data stays.
- Terminal users: `agentnet update` (add `--check` to only look, `--yes` to skip the prompt). Auto update is opt-in.

### First run

- With no director yet, the board shows a "Set up your director" card. It walks you through the folder, the start command (or "Start director for me"), a live check that turns green, and optional starter hooks.
- `agentnet init [dir] [--start]` does the same from the terminal.
- A clear message when `bun` is missing, instead of a bare error.

### Hooks

- The gallery has 25 ready-made hooks, including agentnet's own (prompt triage, usage guard, task guard, skill router, context warning).
- A Starter set adds 11 recommended hooks with one confirm and one backup of settings.json. Hooks already present are skipped.
- Prompt triage now runs through Claude Code itself (`claude -p` with Haiku). No API key needed: agentnet works on your Claude Code subscription only.
- A tip on the Agents page when prompt triage is off, or when Claude Code is not logged in.

### Agents and teams

- Every new agent and team states a goal: what "done" looks like. The panel shows it and hints "Goal reached? Review and close" when all tasks are done.
- Owner checks: an agent asks you a plain question with its own answer buttons ("Yes, it's there" / "No button"). It waits in amber on the board, even after the agent is closed. Your answer goes back to the director.
- Background jobs show a plain-English sentence ("Waits for the render batch to finish") instead of a cut-off command, on the map and in the panel.
- New agents appear straight in their team. Your zoom and pan stay put during live updates. The director card fits its text.
- A team with a lead is never auto-joined; only an explicit `--team` joins it.

### Look

- New logo and favicon: a ring hub with a live agent.

## 0.3.0

A redesigned web app, a smarter Agents map, and controls to run, stop and close agents from the panel.

### New look for five pages

- Usage, Scores, Trails, Hooks and Routing are now cards in one shared grid. Related numbers sit together.
- Routing roles are one table. Hooks shows failing events first, in a stable order.
- Agent and team panels share one side panel with the same header, spacing and close button.
- One set of colours and spacing for light and dark.

### Agents map

- Teams show their members as a tree: the lead on top, a trunk line to each group, no stacked lines.
- Cards wrap to new rows and glide to their new place when the layout changes.
- Each card shows the agent's model and version (for example "sonnet 5.5") next to its context use.
- A running task wins over tool chatter on the card line. Cards grow at once and shrink only after a calm moment.
- Team headers show a stack of member icons, the team's purpose and what it is doing now.
- Subagents, background shells and monitors appear as small rows under their agent. Rows still running after an hour are dimmed.
- The map fills the window and fits to view on load.

### Agent controls

- The side panel lists an agent's schedules and monitors, with a Run now button.
- Run now shows the job as running at once, refuses a second run, then reports the last result.
- Stop interrupts the agent. Close ends it. Close asks first, in a red card that says what will happen.
- Every stop, close and run now sends the boss a short notice and is logged.

### Hierarchy rules

- A member of an active team with a lead is reached through that lead. Teammates and the lead still talk freely.
- When a lead is set, changed or removed, members get the right boss automatically.

### Spawning

- `spawn` now picks model, effort and persona itself when you leave them out. Your own values always win.
- `spawn` also infers the role from the job text, picks the next free name, and joins the team for the same project.
- A team created this way has no lead until you name one, and an explicit boss is kept.
- `agentnet plan-spawn` (also an MCP tool and `/v1/admin/plan-spawn`) shows where a new agent would land and why. It changes nothing.
- The auto-compact window is a setting in the panel. It applies to new spawns.
- A spawn is refused in reserve mode.

### Accessibility

- Every fold, card and map row opens from its whole header and works with the keyboard.
- Folds animate height and padding together. Controls state what they open.
- Heading order and axe findings fixed across the new pages.

### Access

- New opt-in `AGENTNET_TRUST_PROXY=private`: a reverse proxy on the same machine can pass clients from your LAN or tailnet as local users. Off by default.

### Fixes

- Pages keep their old layout while they fade out, so nothing jumps on page change.
- Hooks event cards open downwards only and never get wider.
- The auto-compact window now survives spawn intact.
- Map links in wrapped rows drop through the nearest clear gap.
- A finished task list shows no progress bar, so an idle agent no longer looks busy.
- The recent message strip shows the message itself on two lines, and the full text on tap.
- Cron sources for the Schedules section are opt-in (`AGENTNET_JOBS_JSON`, `AGENTNET_ALL_CRON`). Admin notices name `AGENTNET_OWNER_NAME`, default "The owner".
- The map snaps to its layout while you resize the window, so clusters never overlap.
- Routing folds use the full card width. The Search snippet height animates.

## 0.2.0

First public release. agentnet is a local network for Claude Code agents: names, a boss, task lists, messages and a live view.

- Core service on `127.0.0.1:3096` with a SQLite store, an event log and a liveness sweep.
- `/v1/*` HTTP API with agent tokens, a loopback root and the `Agentnet-Api: 1` header. See `docs/api.md` and `spec/openapi.yaml`.
- Claude Code plugin, shell scripts and the `agentnet` CLI (`install/` templates; nothing is installed for you).
- `agentnet migrate-from-server-os` and `agentnet export-legacy` for moving data in and out of a Server OS install.
- Web app served at `/` (Vue 3): Agents map and cards, Usage, Scores, Trails, Search, Hooks, Routing and Personas.
  It can be embedded in an iframe; see `docs/embed.md`.
- Background jobs, persona catalogue (arsenal), model routing and hooks routes live in agentnet itself.
- The Hooks page reads its catalogue from `$AGENTNET_HOME/config/hook-catalog.json` (`docs/hook-catalog.example.json`).
- Scores use `owner_rounds`. The column's old Server OS name is only read when migrating a Server OS file.
- Panel reads of job output files and hook logs, and every panel write, need root (loopback without proxy headers, or the root token).
