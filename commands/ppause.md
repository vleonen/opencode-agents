---
description: "Pause the planner batch: the planner dispatches nothing more (workers in flight keep running) and nothing wakes it until /presume."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked to PAUSE the planner batch. You are the parent. Do the
steps once, in this order.

1. Read the backlog with your file-read tool. Nothing to pause when the
   header is COMPLETE, already `stopped:`, or no task is planned or
   in-progress: say so and stop. When `paused:` is already set, go to
   step 3.
2. Mark the pause the only way it can be marked: by one planner turn.
   Take `planner-session:` from the header (or the planner session id you
   hold from launching it) and wake that session with exactly:
   `PAUSE — Current time is <the UTC above>. The user paused this batch:
   record paused: <the UTC above> in the header, keep collecting what has
   already landed, dispatch nothing, settle, and report.`
   Deliver it like every planner wake: one one-shot `at` automation
   addressed to the planner's own session and due one minute out. Without
   automation tools on this runtime, make one direct re-invocation of the
   planner session instead.
   If the planner cannot be reached, say so and go on.
3. Make sure nothing wakes the planner: call automation.list() and delete
   every automation named `planner-watchdog-<planner session id>`. Delete,
   do not pause: a paused one-shot fires late when resumed, with a stale
   deadline. Without automation tools there is nothing to delete.
4. When the `tags.set_status` tool exists, tag the planner session (not
   this one) `paused`; otherwise skip this step silently.

Then tell the user in three lines: the batch is paused (or could not be
marked because the planner is unreachable), which in-flight tasks keep
running, and that `/presume` continues it with the budget clock moved by
the length of the pause.

Drive the planner by its reports afterwards; a report carrying `paused:`
is a hold: re-invoke nothing, arm nothing, count no stall.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses exactly one wake, sent once.
