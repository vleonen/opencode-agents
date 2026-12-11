---
description: "Recompute the planner batch's arrival matrix against the current UTC (stored estimates: /pstatus). Read-only: never wakes the planner."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

Recompute the planner batch's arrivals with the planner's own recipe,
now in place of the clock-anchor, in whole minutes. Read the backlog
with your file-read tool: the planner-header block, then every task
block (id, status, step, dispatch, class, after, expected, eta).
Read-only: change nothing.

On NO-BACKLOG, say no batch exists and stop.
Under a hold, or when now is UNKNOWN, recompute nothing: say so.

Recipe, in this order:

- Step duration, always 1x: the step's own `expected:` when it is
  long-blocking; else its `means:` entry — the step's name, except that
  a name in parentheses on the task's `class:` line is the entry for its
  `verify` step — falling back to the overall mean for an entry without
  samples. No `means:` entries yet: every arrival `pending`, batch line
  `eta: pending (no completed tasks yet)`.
- Remaining steps: the task's current `step:` and every later step of
  `design`, `build`, `verify`, `finalize`; their durations add up to its
  `left`. Missing fields default: no `step:` reads `build`, no `class:`
  reads `parallel`, no `after:` reads `none`.
- Slots: MAX_INFLIGHT = min(4, max(1, floor(cores / 2))) from `machine:`,
  1 with no profile.
- In flight (`in-flight`, `check`, `extended`): the current step lands at
  its `from` plus the duration, or at now when that moment has passed (a
  `check` or `extended` step records no `from`: it lands at now); then
  the later steps follow back-to-back, holding one slot until the task
  arrives. `until: pending`: the task reads `eta: pending`.
- Queued (`ready`, `recover`, never dispatched), in backlog order: the
  task starts when a slot is free, every task in its `after:` list has
  arrived, and now has passed; it holds that slot for its `left`. An
  `exclusive` task takes every slot until it arrives, in flight or
  queued.

Output the matrix in this shape:

  task:  <id> | <status> <step> | in-flight|queued|blocked | <arrival> | <flags>
  batch: batch | <arrival> (in ~<H>h<M>m) | recomputed
  arrival: ~HH:MMZ, seconds dropped (~YYYY-MM-DDTHH:MMZ on another day) |
           pending | held | blocked | done

Only unfinished tasks, in backlog order; the batch arrival is the latest
task arrival. A task without an `eta:` line gets its arrival only here;
when no task block has one, head the matrix with `recomputed from header
facts`. A task whose arrival moved 5 minutes or more against a stored
timestamp `eta:` is flagged `recomputed now (planner: ~<time>)`. A
`pending` or `blocked` task stays that way; a legacy duration `eta:` is
quoted `legacy (remaining duration, as of <clock-anchor>)`, never
compared as a time. A `held` task stays `held`.

Rules: create, pause, resume, or delete no automation; never write the
backlog; never address a wake to this (main) session; never prompt,
re-invoke, or steer the planner; never create a repeating automation.
This command is a user request, not chatter, and it licenses no wake at
all.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.
