---
description: "Planner batch status: state, holds, stored per-task arrival matrix, wake-at, watchdog, budget left. Read-only: never wakes the planner."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

Report planner-batch status. Read-only: change nothing.

On NO-BACKLOG, say no batch exists and stop.

1. Read the backlog with your file-read tool: the planner-header block,
   then every task block (id, status, step, dispatch, eta).
2. automation.list() once; keep automations named `planner-watchdog-`.
   No such tool on this runtime: report `watchdog: unknown`.

An ETA is an arrival: the UTC moment the work is expected to be done.
Never report a remaining duration as the ETA. Stored estimates are as of
the header's `clock-anchor:`.

Report, in this order:

- Batch: state, hold (paused/stopped, since when), budget window and
  budget left (budget end minus now), task counts.
- Matrix, unfinished tasks in backlog order, then one batch row:
  task:  <id> | <status> <step> | in-flight|queued|blocked | <arrival> | <flags>
  batch: batch | <arrival> (in ~<H>h<M>m) | <freshness>
  arrival: ~HH:MMZ, seconds dropped (~YYYY-MM-DDTHH:MMZ on another day) |
           pending | held | blocked | done
  flags: PAST (stored arrival <= now) ; OVERDUE (until <= now) ;
         AFTER BUDGET END (batch arrival > budget end)
  Drop the parenthetical when now is UNKNOWN or the arrival is a word.
- Arrivals: each task's `eta:` line; the batch arrival is the latest of
  them (the header's `eta:`). Missing `eta:`: `pending (no eta)` — for a
  recomputation run /pmatrix. Hold set: every task not in flight at its
  last step reads `held`, or the engagement has ended. Legacy `eta:`
  (neither a timestamp nor a word): `legacy (remaining duration, as of
  <clock-anchor>)`. No `means:` yet: all arrivals `pending`, batch line
  `eta: pending (no completed tasks yet)`.
- Freshness, on the batch row: `fresh, as of <clock-anchor> (<age>),
  next report due by <wake-at>` when `wake-at` is none or not past;
  `STALE, past wake-at — lost wake: run /presume` when now is past
  `wake-at` and no hold; `held since <ISO>` under a hold;
  `age unknown (no clock), as of <clock-anchor>` when now is UNKNOWN —
  then skip flags, print stored arrivals as-is, missing `eta:` reads
  `pending (no eta)`.
- In flight: id, step, session id, `until` per task; OVERDUE when
  `until` <= now.
- Watchdog: id, status, next due, or `none`.
- Pending ask: the header's `ask:` line while state is BLOCKED.

For arrivals recomputed to now, run /pmatrix.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.

Rules: create, pause, resume, or delete no automation; never write the
backlog; never address a wake to this (main) session; never prompt,
re-invoke, or steer the planner; never create a repeating automation.
This command is a user request, not chatter, and it licenses no wake at
all.
