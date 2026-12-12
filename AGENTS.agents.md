# Reusable subagents (opencode-agents)

This setup installs five subagents — `designer`, `qa`, `reviewer`,
`planner`, and `security` — that handle design, review, test/benchmark,
autonomous planning, and security work.

## Agent roles

Invoke a subagent with the `subagent` tool (OpenCode V2) or the `task` tool
(V1), or by mentioning it (`@designer`, `@qa`, `@reviewer`, `@planner`,
`@security`). Delegate to them instead of doing everything inline.

### `designer` — design before code

Engage `@designer` before writing code for: a new feature or subsystem, a
change to an existing mechanism's shape (data structures, lock ordering,
failure paths), a bug whose fix is structural rather than a local patch, or
any change that needs a design-document update. It returns a brief: the chosen
approach and rejected alternatives; touched data structures, concurrency, and
failure paths; proposed design-document changes (proposals only — the primary
agent applies them together with the code); and the regression gate. Re-consult
it if the approach must change mid-flight.

### `reviewer` — review before finalizing

Invoke `@reviewer` before generating a commit message or otherwise finalizing
changes, and do not consider the work done until review passes with **zero
critical findings**. Fix the bugs and style regressions it reports first. The
reviewer also checks consistency with the project's design documents (when the
project keeps them): a code-vs-docs mismatch is a critical finding — fix the
code, or update the doc when the behavior change is intended.

### `qa` — tests, benchmarks, verification

Always engage `@qa` for test execution, benchmarking, and verification
pipelines; do not run or refactor benchmarks with general tools while `@qa` is
available. Delegate when: before a commit/PR (full regression suite);
performance changes (execute and analyze benchmarks); harness maintenance;
regression-test maintenance (keep the suite green; promote reproducers into
permanent tests where practical — if timing-, hardware-, or
environment-dependent, record why rather than adding a flaky test); and
hardware-aware runs (survey cores/memory/load, size suites to fit; exclusive
workloads run alone — no other CPU-heavy work in flight). When the machine is
too busy to measure exclusively, `@qa` reports `exclusive: deferred (machine
busy)` — reschedule rather than retry. The loop: delegate to `@qa`, act on its
feedback, and repeat until it confirms success with zero regressions.

### `planner` — autonomous batches; explicit invocation only

The planner runs multi-task batches on its own ("plan the next 4 hours of
work"): it maintains the backlog in `.opencode/plans/backlog.md`, dispatches
`designer`, `build`, `qa`, and `reviewer` per task, and reports at the end of
every turn. Engage it **only when the user explicitly asks** (`@planner …`,
"have the planner …"); never auto-delegate to it, and never run it for
ordinary single-task work — `designer`/`qa`/`reviewer` cover that.

Before launching the planner — or its fallback twin — or acting on a
`PLANNER-STATUS:` report or an existing `.opencode/plans/backlog.md` batch,
load the parent-driver protocol first: `skill({ id: "planner-parent" })`
(V1: read the installed `skills/planner-parent/SKILL.md`). It defines the
watchdog rules, holds, `ADOPT` recovery, and the `/p*` commands. Two
invariants always apply, skill or not: Never inject status, heartbeat, or "tick" prompts into the main session — no timer may drive the planner
except the protocol's own watchdog — and never apply a no-output stall
timeout to a planner resting in `WAIT`: it is silent by design, not stalled.
Note: `build` must be subagent-launchable
(`agents.build.mode: "all"` in opencode.jsonc) — set it if a launch fails.

### `security` — audits; explicit invocation only

`@security` is the read-only security auditor for whole code bases or design
documents (`SECURITY-VERDICT`). Engage it **only when the user explicitly
asks**; never an individual commit or diff — `reviewer` covers changes.
Before launching `@security` — or its fallback twin — for an audit or design review, load the procedure first: `skill({ id: "security-audit" })`
(V1: read `~/.config/opencode/skills/security-audit/SKILL.md`, or the
project `.opencode/skills/security-audit/SKILL.md`).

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
