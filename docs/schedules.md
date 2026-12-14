# Scheduled jobs of agents

The service keeps scheduled jobs for agents, starts them at their time and keeps the last 50 runs of each job.
A job sends a prompt to one agent. The API is `/v1/panel/schedules` (`spec/openapi.yaml`).

Code: `src/net/scheduleTime.ts` (the time), `src/net/schedules.ts` (jobs and runs), `src/net/scheduleRoutes.ts` (the API).

## When
`when` is plain words or cron text with 5 fields. Any case is read. Both forms come out; `text` is null when a cron text has no plain form.

| Plain | Cron |
|---|---|
| every day at 08:00 | `0 8 * * *` |
| weekdays at 08:00, weekends at 10:00 | `0 8 * * 1-5`, `0 10 * * 0,6` |
| every Monday and Thursday at 09:30 | `30 9 * * 1,4` |
| every 15 minutes (5, 10, 15, 20, 30) | `*/15 * * * *` |
| every hour, every 2 hours (2, 3, 4, 6, 8, 12) | `0 * * * *`, `0 */2 * * *` |
| every month on day 1 at 09:00 | `0 9 1 * *` |

Each job has a time zone. When the clock changes, a job with fixed hours follows the clock: a time that does not exist
moves one hour (02:30 becomes 03:30), and a time that comes twice runs the first time only. A job for every hour of the
day follows real time.

## Rules
1. **Once.** One database transaction moves the next time, writes the run and puts the prompt in the agent's owner
   queue. That queue hands an item over at most once. A restart or a crash never gives a second run.
2. **At most 1 hour late.** Later than that, the run is missed.
3. **Service off at the time.** At the start the newest time runs if it is 1 hour old or less. Older times are missed.
4. **The agent works.** The run waits for the end of the turn. It never cuts a turn. A new time while the last run is
   open is missed, so runs do not pile up.
5. **The agent sleeps.** The run wakes it, in the same conversation. A job does not keep an agent awake.
6. **The agent is stopped, or waits for the owner after Stop.** The run is missed and nothing wakes.
   Run now goes on for an agent that waits for the owner, and is refused for a stopped agent.
7. **The agent is gone.** The run is missed and the job pauses itself. A new agent of the same name gets the job only
   when it is the director or a standing agent; else the owner presses Resume.
8. **The session ends during the run.** The run is failed. It does not start again.

"Ran" means that the turn ended normally. The service does not judge the answer.

`AGENTNET_SWEEP=0` turns the clock off, as it does for sleep. The API still works.

## Other schedules
`GET /v1/panel/agents/{name}/schedules` lists what the service does not own: jobs that an agent made in its session,
monitors, and crontab jobs. Only crontab jobs have Run now: a session job can be run only by its own session.
