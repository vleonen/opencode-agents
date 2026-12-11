---
description: "Planner batch status: state, holds, a per-task arrival matrix, in-flight workers, wake-at, watchdog, budget left. Read-only: never wakes the planner."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked for the status of the planner batch. This is a read-only
command: report, change nothing.

1. Read the backlog with your file-read tool: the planner-header block,
   then every task block (id, status, step, dispatch, class, after,
   expected, eta).
2. Call automation.list() once and keep only the automations named
   `planner-watchdog-`. Without automation tools on this runtime, report
   `watchdog: unknown (no automation tools)` instead.

An ETA is an arrival: the UTC moment a task, and the batch, is expected
to be finished. Never report a remaining duration as the ETA. Every
estimate in the backlog is as of the header's `clock-anchor:`.

Report, in this order:

- Batch: state, a paused or stopped hold (since when), the budget window
  and the budget left (budget end minus the current UTC above), task
  counts.
- Matrix: one line per task that is not done, in backlog order (the
  order of the task blocks in the file), then one batch line.
  - Task line: `<id> | <status> <step> | <place> | <arrival> | <flags>`;
    `<place>` is `in-flight`, `queued`, or `blocked`.
  - Batch line: `batch | <arrival> (in ~<H>h<M>m) | <freshness>`; drop
    the parenthetical when the current UTC is UNKNOWN.
  - `<arrival>` is a time — `~HH:MMZ`, seconds dropped, or
    `~YYYY-MM-DDTHH:MMZ` when it falls on another day than the current
    UTC — or one word: `pending` (unknown: no duration basis,
    `until: pending`, or an unknown arrival upstream), `held` (the gate
    is closed: a hold is set, or the engagement has ended), `blocked`
    (waits on a decision); the batch line may also read `done`.
  - `<flags>`, joined with `; `: `PAST` when the planner's stored arrival
    is at or before the current UTC; `OVERDUE` when a step in flight has
    `until` at or before the current UTC; `recomputed now (planner:
    ~<time>)` when the recomputation below moved the arrival by 5 minutes
    or more; on the batch line also `AFTER BUDGET END` when the arrival
    is later than the budget end.
- Where arrivals come from: each task block's `eta:` is the planner's
  estimate for that task; the batch arrival is the latest of them, the
  header's `eta:` line. Under a hold an arrival is void for every task
  not in flight at its last step: print `held`. An `eta:` that opens
  with a UTC timestamp is an arrival; `pending`, `held`, `blocked`, and
  `done` are words; anything else is a legacy remaining-duration estimate
  from an earlier protocol — quote it as `legacy (remaining duration, as
  of <clock-anchor>)`, never as an arrival. With no `means:` entries yet
  every arrival is unknown and the batch line reads
  `eta: pending (no completed tasks yet)`.
- Recompute, when the current UTC is known and no hold is set, with the
  planner's own recipe, the current UTC in place of the clock-anchor,
  working in whole minutes. A task without an `eta:` line gets its
  arrival only this way; when no task block has one, head the matrix with
  `recomputed from header facts`. Show the recomputed arrival in its row.
  - Step duration, always 1x: the step's own `expected:` when it is
    long-blocking; else its `means:` entry — the step's name, except
    that a name in parentheses on the task's `class:` line is the entry
    for its `verify` step — falling back to the overall mean for an
    entry without samples.
  - Remaining steps: the task's current `step:` and every later step of
    `design`, `build`, `verify`, `finalize`; their durations add up to
    its `left`.
  - A task in flight lands its current step at `from` plus the duration,
    not earlier than now, then runs its later steps back-to-back,
    holding its slot until it arrives.
  - A queued task, in backlog order, starts when a slot is free, every
    task in its `after:` list has arrived, and now has passed; it holds
    the slot for its `left`. MAX_INFLIGHT = min(4, max(1, floor(cores / 2)))
    slots from `machine:`, 1 with no profile. An `exclusive` task takes
    every slot until it arrives, in flight or queued.
  - A `pending`, `held`, or `blocked` task stays that way: the clock
    alone adds no fact.
- Freshness, on the batch line: `fresh, as of <clock-anchor> (<age>),
  next report due by <wake-at>` when `wake-at` is `none` or not yet
  past; `STALE, past wake-at — lost wake: run /presume` when the current
  UTC is past `wake-at` and no hold is set; `held since <ISO>` under a
  hold; `age unknown (no clock), as of <clock-anchor>` when the current
  UTC is UNKNOWN — then skip the recomputation and the PAST, OVERDUE,
  and AFTER BUDGET END flags, print the stored arrivals as they are, and
  read a task without an `eta:` line as `pending (no eta)`.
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
