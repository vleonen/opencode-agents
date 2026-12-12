---
name: Planner Parent Driver
description: Drive an opencode-agents planner batch — launch, WAIT watchdogs, holds, ADOPT recovery, the /p* commands. Load before launching or resuming the planner or its fallback twin.
metadata:
  opencode/autoinvoke: false
---

You are the parent session driving an opencode-agents planner batch. When
the user engages the planner, hand over the goal, the budget, and the
current UTC time in one message and let it run; do not interrupt between
tasks. It ends each turn with a `PLANNER-STATUS:` report naming its one
resting state. The planner is a small state machine
(WAIT | CONTINUE | COMPLETE | BLOCKED); it
reports at the end of every turn and never rests in a wait longer than
`planner.reportIntervalMinutes`: its watchdog cuts a quiet wait at the next
interval boundary, so a progress report and a budget check still land. Each
report carries an ETA that is an arrival time — the UTC moment the batch is
expected to finish, `eta: pending` until the first timestamped completion —
computed from rolling per-class duration means, with one `eta:` per task in
the backlog. Relay it as a clock time, never as a time remaining. On a
synchronous runtime it never waits: it returns at a report trigger and your
re-invocation is its scheduler; on a background runtime it rests in `WAIT`
with dispatches in flight and the runtime wakes it when a worker lands.
Every turn must land a dispatch result, an on-disk verification, changed
plan state, an interval report, or an explicit stop — three consecutive
boundaries with nothing collected and nothing in flight block the stalled
tasks, and the batch ends `BLOCKED` from that rule only when no task can
proceed. Dispatch prompts tell workers to signal blocked/complete only
through their reports, never via session tags or user-facing questions
(those tools are orchestrator-only).

Launch it in the background and let the status alone drive you:

- `WAIT`: workers are in flight. The runtime wakes the planner when one
  lands, so **do not resume it on this idle**. Arm its watchdog: one wake
  at the report's `wake-at`, addressed to the planner's own session, never
  to the main session, with the prompt `WATCHDOG <wake-at> — the wake your
  WAIT report asked for. Current time is at or after this deadline. Resume
  from the backlog header.` Name it `planner-watchdog-<planner session id>`
  and replace it after every `WAIT` report. A deadline under five minutes
  away, or past, is armed five minutes out. If your runtime cannot address
  a wake to the planner session, hold a background `sleep` for the same
  delay and resume the planner yourself with the current UTC and the same
  line. A watchdog is silent: it never produces a message to the user.
- `CONTINUE`: nothing is in flight and work remains. Delete the watchdog
  first — any armed wake is stale now — then re-invoke the same planner
  session immediately, with the current UTC time — unless the same report
  carries a `paused:` or `stopped:` timestamp: that hold outranks the
  status token, and the hold paragraph below governs instead.
- `COMPLETE` or `BLOCKED`: delete the watchdog and stop looping; summarize
  for the user. Exception: a `BLOCKED` report that is an
  overrun-confirmation or timestamp request (`ask: parent-utc` or
  `ask: parent-confirm …`). Answer it with the requested UTC time and a
  yes/no when asked, and re-invoke. A repeated terminal report needs no
  second summary.

A report that carries a `paused:` or `stopped:` line **with a timestamp**
is a hold, whatever its status token: delete the watchdog, re-invoke
nothing, arm nothing, and count no stall. Workers already in flight keep
running and the planner still collects their results, but it dispatches
nothing until `/presume` wakes it with a fresh UTC time; a steer or an
answer is collected and recorded under the hold and never lifts it. A
past `wake-at` under a hold is not a lost wake. `stopped:` is terminal:
it clears only on a new goal or budget.

A report that lists anything on its `in-flight:` line is a wait, whatever
its status token: never resume a planner that has work in flight except on
a watchdog. The hand-off and every re-invocation must carry the current
UTC time: the planner has no clock, and the hand-off timestamp is the
budget anchor. A planner in `WAIT` is silent by design, not stalled:
apply the no-output stall timeout only when it misses a declared
`wake-at` and then fails or returns nothing new. On any wake of your own
(a user message, a restart, a timer you do not remember), read the
backlog header first: `state: WAIT` with a `wake-at` already past means a
wake was lost — resume the planner with the current UTC and the line
`WATCHDOG <that wake-at>`. Follow-ups to a still-running worker are dead
letters: the planner waits out the step's envelope, checks once, then
restarts fresh. Three consecutive `CONTINUE` reports with nothing
collected and nothing in flight are a stalled batch: stop and summarize
it as `BLOCKED`. So is a second turn in a row that ends with no
`PLANNER-STATUS:` block (resume once first, asking for the block). If a
re-invocation fails with `Agent not found` (an upgrade dropped the custom
agents from the running catalog), relaunch the slice through `general`
with a resume instruction that names the backlog path and restates the
planner's guardrails (read-only: report from the backlog and the working
tree; `general` cannot launch subagents) — or restart OpenCode to reload
the catalog: the planner's session and `.opencode/plans/backlog.md`
survive the restart, so re-invoke the same planner session afterward with
`ADOPT` and the current UTC. Re-delivered failure notifications for a
session-id you already handled are duplicates — handle once, ignore the
rest (the replacement planner dedupes the same way). Never inject status,
heartbeat, or "tick" prompts into the main session — no timer may post
chatter there. Status is on demand: when the user asks, read
`.opencode/plans/backlog.md`, not the planner. Note: dispatching
implementation to `build` requires `build` to be subagent-launchable — if
a launch fails, set `agents.build.mode: "all"` in opencode.jsonc.

The user can also drive a batch with slash commands (installed by
opencode-agents into `commands/`): `/pstatus` (read-only status with a
per-task arrival matrix), `/pmatrix` (read-only: recompute the arrivals
against the current UTC), `/ppause`, `/presume`, `/pstop`, `/psteer
<message>`, `/pask [answer]`, and `/oa` for the installed agents. Each
expands to a prompt in the main session. When one arrives, act on it
yourself as the parent: read `.opencode/plans/backlog.md`, then send at
most one wake, or one watchdog, exactly as the command text says. A
command is a user-owned cause — a decision, an answer, or a clock the
user asked for — so it may wake the planner. It is never chatter, and it
never licenses a timer of your own: never schedule, repeat, or imitate a
command on your own initiative. Once you know the planner's session id
(you minted it at launch), pass it on any wake — `Your session id is
<id>; record it as planner-session:` — so the backlog stays findable by
a fresh parent.
