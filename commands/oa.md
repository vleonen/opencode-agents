---
description: "opencode-agents overview: installed agents, fallback twins, models, and the /p shortcut commands. Read-only."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Config that drives this install (shell output, may be NO-CONFIG): !`f=.opencode/opencode-agents.json; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/opencode-agents.json"; [ -f "$f" ] || f="${OPENCODE_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/opencode}/opencode-agents.json"; if [ -f "$f" ]; then echo "config: $f"; head -c 4000 "$f"; else echo NO-CONFIG; fi`

The user asked for an overview of the installed opencode-agents. This is
a read-only command: report, change nothing.

1. Read the config from the shell output above. On NO-CONFIG say
   opencode-agents is not installed here and stop.
2. Report each role's model, fallback twin, modifyRoots, and the planner
   report interval; note the agents directory next to the config.
3. List the shortcut commands: `/pstatus` (batch status with a per-task
   arrival matrix), `/pmatrix` (recompute arrivals to now), `/ppause`
   (hold the batch), `/presume` (resume or take over), `/pstop` (stop
   for good), `/psteer <message>` (one instruction), `/pask [answer]`
   (answer a BLOCKED ask), and `/oa` (this overview).

Never write anything; never wake, prompt, or steer any agent; create,
pause, resume, or delete no automation.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses no wake at all.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.
