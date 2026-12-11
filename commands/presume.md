---
description: "Resume the planner batch after /ppause, or take over driving a batch again: one wake with a fresh UTC, then the watchdog as usual."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked to RESUME the planner batch. You are the parent. Read the
backlog, then take exactly one branch.

1. Read the backlog with your file-read tool. On NO-BACKLOG there is no
   batch to resume: say so and stop.
2. Take the first branch that matches the header:
   a. `stopped:` is set, or the state is COMPLETE: the batch is over. Wake
      nothing; tell the user a new goal or budget starts a new engagement.
   b. `paused:` is set. Wake the planner session with exactly:
      `RESUME — Current time is <the UTC above>. The user resumes this
      batch: clear paused:, move the budget end later by the length of the
      pause, re-base the in-flight deadlines, open the gate, run the full
      pass, and report.`
   c. No hold, steps in flight, `wake-at` already past: a wake was lost.
      Wake the planner session with exactly:
      `WATCHDOG <that wake-at> — Current time is <the UTC above>. Resume
      from the backlog header.`
   d. No hold, steps in flight, `wake-at` in the future, and no active
      `planner-watchdog-<planner session id>` in automation.list(): arm
      one watchdog there and wake nothing now. Without automation tools
      on this runtime, deliver one direct re-invocation of the planner
      session with
      `WATCHDOG <that wake-at> — Current time is <the UTC above>. Resume
      from the backlog header.`
      instead of arming.
   e. No hold, nothing in flight, and the state is CONTINUE: work remains
      but the batch lost its driver. Wake the planner session with
      exactly:
      `RESUME — Current time is <the UTC above>. Nothing is in flight;
      resume the batch from the backlog header.`
   f. Anything else: wake nothing; show the pending `ask:` and point to
      `/pask`.
3. For a wake from 2b or 2c: deliver it like every planner wake — one
   one-shot `at` automation addressed to the planner's own session and
   due one minute out; without automation tools on this runtime, one
   direct re-invocation of the planner session instead. If the planner
   session is gone, delete every automation named `planner-watchdog-` for
   it, then start a fresh planner on the same backlog with
   `ADOPT — Current time is <the UTC above>.` followed by the same
   instruction.
4. When the `tags.set_status` tool exists and you woke the planner, tag
   the planner session `wip`.

Then drive the planner by its reports as the planner policy says: on WAIT
arm one watchdog at the report's `wake-at`; on CONTINUE re-invoke with the
current UTC; stop on COMPLETE or BLOCKED.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Text typed after the command name is not part of this command: ignore it.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses exactly one wake, sent once.
