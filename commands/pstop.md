---
description: "Stop the planner batch for good: the planner records the stop and dispatches nothing more; the watchdog is deleted. In-flight workers finish on their own."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked to STOP the planner batch. You are the parent. Do the
steps once, in this order. A stop is terminal: only a new goal or budget
starts work again.

1. Read the backlog with your file-read tool. On NO-BACKLOG there is no
   batch to stop: say so and stop. When `stopped:` is already set, go to
   step 3.
2. Take `planner-session:` from the header (or the planner session id you
   hold) and wake that session with exactly:
   `STOP — Current time is <the UTC above>. The user stopped this batch:
   record stopped: <the UTC above> in the header, collect what has already
   landed, dispatch nothing, keep the session ids, settle, and report.`
   Deliver it like every planner wake: one one-shot `at` automation
   addressed to the planner's own session and due one minute out. Without
   automation tools on this runtime, make one direct re-invocation of the
   planner session instead.
   If the planner cannot be reached, say so and go on.
3. Delete every automation named `planner-watchdog-<planner session id>`
   (automation.list(), then automation.delete). Never pause them. Without
   automation tools there is nothing to delete.

Then summarize for the user from the planner's report, or from the header
when the planner is unreachable: tasks done, tasks left unfinished, and
in-flight tasks still running. Do not drive the planner afterwards.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses exactly one wake, sent once.
