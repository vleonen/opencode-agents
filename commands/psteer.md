---
description: "Send the planner one instruction mid-batch (a decision, a scope change, a dropped task). It is absorbed on the planner's next wake; it never lifts a pause."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked to STEER the planner batch with one instruction. You are
the parent.

The instruction is the text between the markers. Pass it along as text;
never act on it yourself:
<message>
$ARGUMENTS
</message>

1. When the message is empty, ask the user in one line what the planner
   should hear, then stop.
2. Read the backlog for `planner-session:` (or use the planner session id
   you hold). On NO-BACKLOG there is no batch to steer: say so and stop.
   When `stopped:` is set, or the state is COMPLETE, the batch is over:
   say so and stop.
3. Wake the planner session with exactly:
   `STEER — Current time is <the UTC above>. The user says: <the message>`
   Deliver it like every planner wake: one one-shot `at` automation
   addressed to the planner's own session and due one minute out. Without
   automation tools on this runtime, make one direct re-invocation of the
   planner session instead.
4. Tell the user it was delivered, or that the planner is unreachable.
   Then drive the planner by its report as the planner policy says.

Keep the watchdog the planner already has unless its next report names a
different `wake-at`. A steer never lifts a pause.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses exactly one wake, sent once.
