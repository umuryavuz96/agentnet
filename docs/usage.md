# Usage numbers

agentnet shows how much of your Claude plan's 5-hour and weekly windows is used, and uses the numbers for the stop lines
and model routing. It reads them from Anthropic's usage endpoint (`/api/oauth/usage`), the way usage apps such as
CodexBar do, with agentnet's own login for the account (`accounts/<id>/oauth-token`), else the Claude Code login on this
Mac. The login goes only to that one URL, as agentnet (never as Claude Code), and is never logged or returned. It never
runs the model with it. When the endpoint does not answer, the status line below is the source.

| What | Source |
|---|---|
| Signed in or not, plan name | `claude auth status` ([CLI reference](https://code.claude.com/docs/en/cli-reference)) |
| 5-hour and weekly percent, reset times | the usage endpoint, else the `rate_limits` that Claude Code gives a [status line command](https://code.claude.com/docs/en/statusline) |

## Setup

Add agentnet's status line to `~/.claude/settings.json`. Use the full path of your agentnet folder; this command prints
it: `echo "$(dirname "$(agentnet plugin-dir)")/hooks/agentnet-statusline.py"`.

```json
{
  "statusLine": { "type": "command", "command": "python3 /path/to/agentnet/hooks/agentnet-statusline.py" }
}
```

- **You have a status line already.** Keep it: give its command as the one argument, in quotes. It gets the same input
  and its output stays your status line.

  ```json
  { "statusLine": { "type": "command", "command": "python3 /path/to/agentnet/hooks/agentnet-statusline.py '~/.claude/my-statusline.sh'" } }
  ```

  If your status line is a script that you prefer not to wrap, it can pipe its input into agentnet's command instead.
- **Your agentnet home is not `~/.local/share/agentnet`.** Put `AGENTNET_HOME=/your/home` in front of the command.
- **Agents with their own config folder** (`$AGENTNET_HOME/agents/<name>/claude`) need no setup: agentnet sets this
  status line in their settings and runs the one from `claude/base/settings.json` through it.

The first numbers arrive with the next reply of any Claude Code session that runs the command. To check, look at the
Usage page, or at `$AGENTNET_HOME/data/claude-usage.json`.

## What you see, and when there is no number

An old percentage is never shown as the current one. The Usage page says "no reading" and why, with the time of the last
reading, when:

- Claude Code is not signed in (checked every minute until signed in, then every 5 minutes), or the last reading is from
  before a sign-out the server saw;
- the last reading is older than `usage.stale_hours` (model-routing config, default 3);
- the window's reset time has passed;
- no status line has sent anything yet.

With no reading the routing mode is `normal` and no stop line stops anything.

Limits that come from the source:

- `rate_limits` exists only for claude.ai Pro, Max and Ultra plans (or behind a gateway with a spend limit, which
  agentnet does not show), and only after the first reply of a session. API key use gives no numbers.
- Numbers change only when a session replies. Use on claude.ai or another machine shows with your next reply here.
- Each window can be absent on its own.
- Claude Code skips the status line in a folder you have not trusted, and `disableAllHooks` switches it off.
- All sessions write one file and the last reply wins. Sessions on different Claude accounts therefore mix.

## The file

`$AGENTNET_HOME/data/claude-usage.json`, or `AGENTNET_USAGE_FILE`:

```json
{"last": {"fetchedAt": 1760000000, "windows": [{"key": "five_hour", "pct": 40, "resetsAt": 1760003600, "hours": 5}, {"key": "seven_day", "pct": 62, "resetsAt": 1760500000, "hours": 168}]}}
```

`fetchedAt` and `resetsAt` are Unix seconds. Another program may write the file in this shape instead; it may add
`last.plan` and `last.noSessionLimit` (a plan with no 5-hour window). agentnet's status line leaves a usage file that
is a symlink alone. The server, the usage guard and `pick-model` read the file. `pick-model` run by hand reads it only
when `AGENTNET_USAGE_FILE` is set. The server also reads a status line snapshot from `USAGE_GUARD_FILE` (default
`~/.claude/hooks/state/usage.json`, `{"ts", "windows": {"five_hour": {"used", "resets_at"}}}`); the fresher source wins.

## Why not `/usage`

Claude Code can also report all plan meters on demand: `/usage` in headless mode, or `usage_report` in the Agent SDK.
agentnet does not use it. The field is marked experimental, the SDK would be a new dependency, and every read would start
a Claude Code process. The status line gives the two windows that agentnet needs with no extra call. So agentnet has no
refresh while all sessions are idle.
