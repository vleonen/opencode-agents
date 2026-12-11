---
description: "Planner batch status: state, holds, in-flight workers, wake-at, watchdog, budget left, ETA. Read-only: never wakes the planner."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked for the status of the planner batch. This is a read-only
command: report, change nothing.

1. Read the backlog with your file-read tool: the planner-header block,
   then the task lines (id, status, dispatch).
2. Call automation.list() once and keep only the automations named
   `planner-watchdog-`. Without automation tools on this runtime, report
   `watchdog: unknown (no automation tools)` instead.

Report, in a few lines:

- Batch: state, a paused or stopped hold (since when), the budget window
  and the budget left (budget end minus the current UTC above), task
  counts.
- ETA: the header's `eta:` line as the planner last reported it, and
  `recomputed now: <estimate>` from the header facts with the planner's
  own formula — remaining work times the class rolling mean (`means:`),
  divided by min(MAX_INFLIGHT, remaining parallel-class tasks), where
  MAX_INFLIGHT = min(4, max(1, floor(cores / 2))) from the header's
  `machine:` line, plus the current task's estimate from its class mean
  and `until`. When the header has no means yet, report
  `eta: pending (no completed tasks yet)`.
- In flight: task id, step, session id, and `until` for each; mark a step
  OVERDUE when `until` is at or before the current UTC.
- Wake contract: `wake-at` and whether it is past. A past `wake-at` on a
  header that is neither paused nor stopped is a lost wake: say
  `lost wake: run /presume`.
- Watchdog: id, status, and next due time for each, or `none`.
- Pending ask: the header's `ask:` line while the state is BLOCKED.

Never write the backlog; never prompt, re-invoke, or steer the planner;
create, pause, resume, or delete no automation. On NO-BACKLOG say no
batch exists and stop.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses no wake at all.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.
