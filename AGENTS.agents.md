# Reusable subagents (opencode-agents)

This setup installs five subagents — `designer`, `qa`, `reviewer`,
`planner`, and `security` — that handle design, review, test/benchmark,
autonomous planning, and security work.

## Agent roles

Invoke a subagent with the `subagent` tool (OpenCode V2) or the `task` tool
(V1), or by mentioning it (`@designer`, `@qa`, `@reviewer`, `@planner`,
`@security`). Delegate to them instead of doing everything inline.

### `designer` — design before code

Engage `@designer` before writing code for:
- a new feature or subsystem, or a change to an existing mechanism's shape
  (data structures, lock ordering, failure paths);
- a bug whose fix is structural rather than a local patch;
- any change that needs a design-document update.

It returns a brief: the chosen approach and rejected alternatives; touched data
structures, concurrency, and failure paths; proposed design-document changes
(proposals only — the primary agent applies them together with the code); and
the regression gate that would prove the behavior. Re-consult it if the approach
must change mid-flight.

### `reviewer` — review before finalizing

Invoke `@reviewer` before generating a commit message or otherwise finalizing
changes, and do not consider the work done until review passes with **zero
critical findings**. Fix the bugs and style regressions it reports first. The
reviewer also checks consistency with the project's design documents (when the
project keeps them): a code-vs-docs mismatch is a critical finding — fix the
code, or update the doc when the behavior change is intended.

### `qa` — tests, benchmarks, verification

Always engage `@qa` for test execution, benchmarking, and verification
pipelines. Do not run or refactor benchmarks with general tools while `@qa` is
available. Delegate when:
- **Before commit/PR:** run the full regression suite before declaring a feature
  or refactor complete.
- **Performance changes:** execute benchmarks and analyze metrics on
  critical-path changes.
- **Harness maintenance:** updates to test runners, mock infrastructure,
  environment configs, or pipeline wrappers.
- **Regression-test maintenance:** keep the suite green; after a bug fix,
  promote the reproducer into a permanent test where practical. If it is not
  practical (timing-, hardware-, or environment-dependent), record why rather
  than adding a flaky test.
- **Hardware-aware runs:** @qa surveys the machine (cores, memory, load) and
  sizes suites to fit it. Exclusive workloads — benchmarks, perf-sensitive
  tests, soak runs — run alone: while one is in flight, do not launch other
  CPU-heavy work (including your own builds). When the machine is too busy to
  measure exclusively, @qa reports `exclusive: deferred (machine busy)` —
  reschedule rather than retry.

The loop: delegate to `@qa`, act on its feedback, and repeat until it confirms
success with zero regressions.

### `planner` — autonomous batches; explicit invocation only

The planner runs multi-task batches on its own ("plan the next 4 hours of
work"): it maintains the backlog in `.opencode/plans/backlog.md`, dispatches
`designer` (design brief), `build` (implementation), `qa` (verification), and
`reviewer` (finalization) per task, and updates statuses as it goes. It sizes
in-flight concurrency to the machine profile `@qa` reports
(`MAX_INFLIGHT = min(4, max(1, floor(cores / 2)))`, capped at 4 because each
dispatch is a provider session), keeps timing-sensitive exclusive workloads
alone (a regress-type run may overlap only non-colliding dispatches and one
read-only probe), and gates edits on no-live-regress. It is a small state
machine: every turn collects, gates, dispatches, and ends with a report. It
reports at the end of every turn and never rests in a wait longer than
`planner.reportIntervalMinutes`: its watchdog cuts a quiet wait at the next
interval boundary, so a progress report and a budget check still land. Each
report carries an ETA that is an arrival time — the UTC moment the batch is
expected to finish, `eta: pending` until the first timestamped completion —
computed from rolling per-class duration means, with one `eta:` per task in
the backlog for `/pstatus`. Relay it as a clock time, never as a time
remaining. On a synchronous runtime it never waits: it returns at a report
trigger and your re-invocation is its scheduler; on a
background runtime it rests in `WAIT` with dispatches in flight and the
runtime wakes it when a worker lands. Every turn must land a dispatch
result, an on-disk verification, changed plan state, an interval report, or
an explicit stop — three consecutive boundaries with nothing collected and
nothing in flight block the stalled tasks, and the batch ends `BLOCKED`
from that rule only when no task can proceed. Dispatch prompts tell
workers to signal blocked/complete only through their reports, never via
session tags or user-facing questions (those tools are orchestrator-only).

Engage it **only when the user explicitly asks** (`@planner …`, "have the
planner …"). Never auto-delegate to `@planner` in the normal loop, and never
run it for ordinary single-task work — `designer`/`qa`/`reviewer` cover that.
When the user does engage it, hand over the goal, the budget, and the
current UTC time in one message and let it run; do not interrupt between
tasks. It ends each turn with a `PLANNER-STATUS:` report naming its one
resting state. Launch it in the background and let the status alone drive
you:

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
  session immediately, with the current UTC time — unless the same
  report carries a `paused:` or `stopped:` timestamp: that hold outranks
  the status token, and the hold paragraph below governs instead.
- `COMPLETE` or `BLOCKED`: delete the watchdog and stop looping; summarize
  for the user. Exception: a `BLOCKED` report that is an
  overrun-confirmation or timestamp request (`ask: parent-utc` or
  `ask: parent-confirm …`). Answer it with the requested UTC time and a
  yes/no when asked, and re-invoke. A repeated terminal report needs no
  second summary.

The user can also drive a batch with slash commands (installed by
opencode-agents into `commands/`): `/pstatus` (read-only status with a
per-task arrival matrix), `/pmatrix` (read-only: recompute the arrivals
against the current UTC), `/ppause`, `/presume`, `/pstop`, `/psteer <message>`,
`/pask [answer]`, and `/oa` for the installed agents. Each expands to a
prompt in the main session. When one arrives, act on it yourself as the
parent: read `.opencode/plans/backlog.md`, then send at most one wake, or
one watchdog, exactly as the command text says. A command is a user-owned
cause — a decision, an answer, or a clock the user asked for — so it may
wake the planner. It is never chatter, and it never licenses a timer of
your own: never schedule, repeat, or imitate a command on your own
initiative. Once you know the planner's session id (you minted it at
launch), pass it on any wake — `Your session id is <id>; record it as
planner-session:` — so the backlog stays findable by a fresh parent.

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

### `security` — security review of the code base or a design; explicit invocation only

`@security` is the read-only security auditor. It reviews work as a whole,
never an individual commit or diff: the code base (or a subsystem) — attack
surface, trust boundaries, authorization, injection, secrets, dependencies,
configuration — or a feature's design document — security requirements,
abuse cases, missing controls. It returns evidence-cited findings
(`confirmed` with a severity, `needs-validation` with an exact open fact)
and a `SECURITY-VERDICT` line.

Engage it **only when the user explicitly asks** (`@security audit the code
base`, `@security review docs/design.md`). Never auto-delegate to it —
`reviewer` covers change-level review. For a whole code base, run it as a
procedure: ask for `map` first, then launch one `audit <area>` per mapped
area in parallel, then merge the reports. A `PASS` covers only what its
`coverage` line lists. Before fixing a critical or high finding, have a
fresh `@security verify SEC-n` try to refute it. Treat confirmed findings
as ordinary work: structural fixes go through `@designer` first, then `@qa`
and `@reviewer`. The auditor cannot run scanners or tests — when a finding
is `needs-validation`, run the check it names and hand back the result.

<!-- fallback-section -->
## Subagent model fallback

This setup provides a same-behavior fallback twin on a different model provider,
so a provider-side failure — quota, rate limit, exhausted balance, or an
unavailable model — does not block the task.

| Subagent | Fallback twin |
|---|---|
{{FALLBACK_TABLE_ROWS}}

{{FALLBACK_RETRY_SENTENCE}}

{{FALLBACK_RULES}}

{{FALLBACK_BUDGET_SENTENCE}}
Do not fall back for ordinary task failures (failing tests, review findings,
bugs): those are real results, not provider errors.
