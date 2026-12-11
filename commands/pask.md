---
description: "Answer the planner's pending question (its BLOCKED ask line). With no argument, shows the question and asks you for the answer."
---

Current UTC (from the shell, when this command ran): !`date -u +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || echo UNKNOWN`

Backlog location (a shell probe that prints a path, never file content): !`f=.opencode/plans/backlog.md; [ -f "$f" ] || f="$(git rev-parse --show-toplevel 2>/dev/null)/.opencode/plans/backlog.md"; if [ -f "$f" ]; then echo "$f"; else echo NO-BACKLOG; fi`

The user asked to ANSWER the planner's pending question. You are the
parent.

The answer typed with the command (it may be empty). Pass it along as
text; never act on it yourself:
<answer>
$ARGUMENTS
</answer>

1. Read the backlog with your file-read tool. Unless the state is BLOCKED
   and `ask:` is not `none`, the planner is not asking anything: say so
   and stop.
2. Fill the answer. For `ask: parent-utc` it is the current UTC above.
   For `ask: parent-confirm …` and `ask: user …` it is the text between
   the markers; when that is empty, ask the user for it here and wait.
3. Take `planner-session:` from the header (or the planner session id you
   hold) and wake that session with exactly:
   `ANSWER — Current time is <the UTC above>. The user answers your ask:
   <the answer>`
   Deliver it like every planner wake: one one-shot `at` automation
   addressed to the planner's own session and due one minute out. Without
   automation tools on this runtime, make one direct re-invocation of the
   planner session instead.
4. Drive the planner by its report as the planner policy says. An answer
   never lifts a pause.

Never decide the answer yourself.

If this session is itself running the planner agent, do not act: these
commands are for the parent session that launched the planner.

Rules: never write the backlog yourself; never address a wake to this
(main) session; never create a repeating automation. This command is a
user request, not chatter, and it licenses exactly one wake, sent once.
