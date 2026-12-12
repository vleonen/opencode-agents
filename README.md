# opencode-agents

An [OpenCode](https://opencode.ai) **plugin + CLI** that ships a small bundle of
reusable subagents and installs them into the OpenCode configuration of your
choice — globally or per project.

| Subagent | Role | Fallback twin |
|---|---|---|
| `designer` | Turns a request into an implementation-ready design brief (read-only) | `designer-fallback` |
| `qa` | Runs and maintains test / benchmark harnesses — hardware-aware: sizes runs to the machine, keeps benchmarks and other exclusive workloads isolated | `qa-fallback` |
| `reviewer` | Reviews changes for bugs, style, and security | `reviewer-fallback` |
| `planner` | Plans and orchestrates multi-task batches — **user-invoked only**; tracks progress in `.opencode/plans/backlog.md`; schedules dispatches to the machine profile `qa` reports | `planner-fallback` |
| `security` | Read-only security review of the whole code base or a design document — **user-invoked only**; evidence-cited findings and a `SECURITY-VERDICT` | `security-fallback` |

Each subagent has a same-behavior **fallback twin** on a different model
provider, so a provider-side failure (quota, rate limit, exhausted balance, or an
unavailable model) does not block the task.

## How it works

Neither OpenCode V1 nor V2 has a native per-agent model fallback: an agent's
`model` is a single `provider/model` reference, and a plugin cannot register new
agents. This package therefore:

1. installs the agents as real Markdown files (so models and permissions work
   natively), and
2. merges a **policy** into `AGENTS.md` that (a) says when to run each subagent
   (`designer` before structural code, `reviewer` before finalizing, `qa` for
   tests/benchmarks) and (b) tells the orchestrator to retry a task with the
   `-fallback` twin when the primary agent fails on a *provider* error (never on
   ordinary task failures), following the configurable retry policy
   (retries, rate-limit cool-down, stall timeout — see
   [Fallback retry policy](#fallback-retry-policy)). The `planner` and `security`
   agents are the exceptions: the policy forbids auto-delegating to them — they
   run only on an explicit user request.

The plugin only **installs/heals**; the orchestrator follows the guidance. This
is best-effort, not runtime-enforced.

## Install

### Plugin

The plugin loads from the global or project plugin directory, or from config.
The config key differs by runtime:

```jsonc
// OpenCode V2: ~/.config/opencode/opencode.jsonc  (or a project opencode.jsonc)
{ "plugins": ["opencode-agents"] }

// OpenCode V1: the key is `plugin` (V1 warns on `plugins` and ignores it)
{ "plugin": ["opencode-agents"] }
```

On load, the plugin reads `opencode-agents.json` (project first, then global) and
installs/heals the agents, the shortcut commands (honouring a persisted
`commands: false`), and the `AGENTS.md` policy block. It never prompts and
never uninstalls. If no config exists it logs a hint to run the CLI.

V1 only auto-discovers **single-file** plugins from
`~/.config/opencode/plugins/*.{ts,js}`, and a config `["path", {options}]` tuple
was unreliable there. To use the plugin on V1, drop a single-file build into the
plugins directory (that is what `docker/check.sh` mounts) and pass options via
the `OPENCODE_AGENTS_*` environment variables.

### CLI

```bash
opencode-agents init                 # interactive: pick models from `opencode models`
opencode-agents init --scope project --dir .
opencode-agents init --yes --set designer.model=zai-coding-plan/glm-5.4
opencode-agents init --yes --set planner.reportIntervalMinutes=15
opencode-agents inspect              # dry-run, no writes
opencode-agents uninstall            # remove owned files + policy + config
```

`init` writes `opencode-agents.json` and installs the agents (ten files: five
roles plus their fallback twins).

## Set up in a new project

From the project root, run `init`:

```bash
opencode-agents init
```

In a terminal it asks, in order:

1. **Scope** — install into this project (`<proj>/.opencode/agents`) or globally.
2. **Models** — the primary/fallback model for each agent (defaults from
   `opencode models`).
3. **Directories** — the paths `qa` and `planner` may edit without approval
   (comma-separated; `.` = whole project; `none` to clear; blank keeps the
   default — planner ships `.opencode/plans`).

It then writes `<proj>/.opencode/opencode-agents.json`, installs the ten agent
files into `<proj>/.opencode/agents/`, the eight shortcut commands into
`<proj>/.opencode/commands/`, the two on-demand driver skills into
`<proj>/.opencode/skills/`, and merges the subagent policy (agent
roles + model fallback) into `<proj>/AGENTS.md`. OpenCode discovers
`.opencode/agents/*.md` as project agents, so designer/qa/reviewer/planner/
security (and their twins) join the project's agent pipeline. A fresh project
inherits your global model choices.

Non-interactive equivalent (for CI or repeatable setup):

```bash
opencode-agents init --scope project --dir . --add-root qa=. --non-interactive
```

Add more directories or roles by repeating `--add-root <role>=<dir>`;
project-specific shell rules (a VM helper allow-list, a `sudo` exception, etc.)
go in the config's `permissions` array. Preview with
`opencode-agents inspect --scope project --dir .` and remove everything with
`opencode-agents uninstall --scope project --dir .`.

## CLI reference

| Flag | Meaning |
|---|---|
| `--scope global\|project` | Install target. A fresh interactive `init` asks; otherwise default: the existing config's scope, else `global`. |
| `--dir <path>` | Project directory for `--scope project` (default: cwd). |
| `--set <agent>[.<field>]=<model>` | Set a model. `<field>` is `model`/`primary` (default) or `fallback`. An empty `fallback` (e.g. `--set qa.fallback=`) clears the twin, making the agent primary-only. Also accepts numeric fields: `--set planner.reportIntervalMinutes=<n>` (max minutes a planner quiet wait may run before its watchdog cuts it for a progress report), and `fallbackPolicy.<field>=<n>` with `<field>` = `maxRetries` / `retryDelaySeconds` / `stallTimeoutMinutes`. |
| `--no-commands` | Skip installing the `/p*` shortcut commands (see [Shortcut commands](#shortcut-commands)). |
| `--add-root <agent>=<dir>` | Add a modification directory (`modifyRoots`). Project-relative; `.` = whole project. Repeatable. |
| `--config <file>` | Base JSON config to start from. |
| `--yes`, `-y`, `--non-interactive` | Never prompt; use defaults / flags. |
| `--force` | Overwrite files not owned by opencode-agents. |
| `--adopt` | Take ownership of existing files whose content already matches. |
| `--no-policy` | Skip the `AGENTS.md` policy block. |
| `--keep-config` | On `uninstall`, keep `opencode-agents.json`. |
| `--help`, `-h` | Show help. |

Re-running `init` reuses the existing config, so it does not reset your model
choices.

## Config file

`opencode-agents.json` (in the scope directory — see below):

```json
{
  "version": 1,
  "scope": "global",
  "fallbackPolicy": { "maxRetries": 1, "retryDelaySeconds": 30, "stallTimeoutMinutes": 10 },
  "agents": {
    "designer": { "model": "zai-coding-plan/glm-5.4", "fallback": "deepseek/deepseek-v4-pro" },
    "reviewer": { "model": "zai-coding-plan/glm-5.4", "fallback": "deepseek/deepseek-v4-pro" },
    "qa": { "model": "zai-coding-plan/glm-5.3-flash" },
    "planner": { "model": "zai-coding-plan/glm-5.3-flash", "fallback": "deepseek/deepseek-flash", "modifyRoots": [".opencode/plans"], "reportIntervalMinutes": 60 },
    "security": { "model": "zai-coding-plan/glm-5.4", "fallback": "deepseek/deepseek-v4-pro" }
  }
}
```

Config files are **forward-compatible**: an `agents` entry for a role your
installed version does not know yet (or that predates a newly added role) is
fine — absent roles are filled from defaults on load, while your explicit
choices are preserved verbatim. `init` reuses the existing config, so upgrading
never resets your model choices.

`fallback` is optional: omit it (or set it empty) for a **primary-only** agent.
Such a role renders only its primary agent, is omitted from the policy's
*fallback* table (it still appears in the agent-roles section), and an
already-installed twin is left in place and reported `orphaned` (so you can set a
fallback again later and it is reused). `twinMode` and `twinHidden` are ignored
without a fallback.

```json
{
  "agents": {
    "qa": { "model": "zai-coding-plan/glm-5.3-flash", "permissions": [
      { "action": "shell", "resource": "vm/vm-ssh.sh *", "effect": "allow" }
    ] }
  }
}
```

`reportIntervalMinutes` (optional, default `60`, clamped `1`–`480`) caps how
long the planner may rest in a quiet wait: a `WAIT` report declares a
`wake-at` never later than one interval past the last report, and the
parent's watchdog cuts the wait there, so a progress report and a budget
check still land even when no worker finishes. Any role's entry accepts it,
but only the planner uses it today; set it from the CLI with
`--set planner.reportIntervalMinutes=15`.

### Fallback retry policy

`fallbackPolicy` (optional, global — not per-role) controls the retry guidance
the AGENTS.md block gives the orchestrator:

```json
{
  "fallbackPolicy": {
    "maxRetries": 1,
    "retryDelaySeconds": 30,
    "stallTimeoutMinutes": 10
  }
}
```

| Field | Default | Meaning |
|---|---|---|
| `maxRetries` | `1` | Twin re-launches per task after a provider error. `1` keeps the documented one-hop contract; `0` disables the fallback (report the error immediately). |
| `retryDelaySeconds` | `30` | Cool-down before launching the twin. Rendered as applying to **rate-limit (429) errors only** — quota/balance errors fall back immediately, because no sane delay outlasts a quota window and a drained balance never heals by waiting. `0` retries immediately. |
| `stallTimeoutMinutes` | `10` | Treat a subagent producing no output for this many minutes as failed by timeout and apply the fallback. `0` disables stall detection. Not rendered when `maxRetries` is `0` (there is no fallback to apply). |

Values are non-negative integers, clamped to sanity caps (`maxRetries` ≤ 10,
`retryDelaySeconds` ≤ 3600, `stallTimeoutMinutes` ≤ 120); invalid values fall
back to the default field-by-field.

These are **guidance, not enforcement**: OpenCode exposes no hook for a plugin to
retry provider calls, so the orchestrator model follows the rendered sentences
between subagent launches (same trust model as the rest of the policy). A config
without the section parses with the defaults, and the section is ignored when no
role has a fallback twin (a warning is reported only when non-default values are
set). Set it with `--set fallbackPolicy.retryDelaySeconds=60` (fields:
`maxRetries`, `retryDelaySeconds`, `stallTimeoutMinutes`). Note the limits of
the guidance model: the policy reaches the *main session's* orchestrator, while
the `planner`'s own internal dispatch loop follows its hard-coded "retry once"
wording, and a stall timeout is a heuristic the orchestrator applies between
check-ins — neither is a hard timer.

### Twin visibility

`twinMode` (optional, default `"subagent"`) and `twinHidden` (optional, default
`false`) control how the `-fallback` twins are registered:

| Field | Values | Effect |
|---|---|---|
| `twinMode` | `"subagent"` (default) / `"all"` | `subagent` keeps the twin out of the agent selector / Tab cycle while remaining launchable by the orchestrator and via `@twin`. `all` makes it selectable as a main agent too. |
| `twinHidden` | `false` (default) / `true` | Sets `hidden: true`, removing the twin from listings **and** the `@` autocomplete. The OpenCode docs also say hidden agents are dropped from the subagent catalog, which would break the automatic fallback — prefer `twinMode: "subagent"` and leave this `false` unless you invoke the twin by command. |

Prefer the default: `mode: subagent` hides a twin from selection without giving up
the fallback path. `hidden` additionally removes it from the `@` menu and is
therefore only advisable when you trigger the twin through a command.

### Permission overlays

`permissions` (optional, default `[]`) appends project/user rules to the bundled
template's `{{PERMISSION_OVERRIDES}}` slot — after the template's base rules and
before its final guards — for **both** the agent and its `-fallback` twin.
Because permission evaluation is last-match-wins, overlay rules override the
template's base allows, while the template **guards still win**: the `designer`
is always denied `edit`/`shell`/`subagent`, and the `reviewer` is always denied
`shell`; no overlay or `modifyRoots` entry can grant those. The `qa` template
keeps one rule in that same defensive tail: `taskset *` always **asks**, no
matter what an overlay grants (its command form executes arbitrary programs);
`lscpu *` is a plain allow. Every shipped role (and its twin) also carries a
non-overridable `question` deny — workers report to the orchestrator, they
never prompt the user. `question` is one of the runtime's scalar-typed
permission keys (question/websearch/doom_loop): the deny renders as
`question: deny`, never as a pattern map — a nested map under these keys
makes the whole agent file invalid. Malformed rules are dropped defensively.

The built-in `build` and `general` agents are not shipped by this plugin, so
the deny does not reach them from here; to cover them too, set it in your
project's native `opencode.jsonc`, which this tool never touches:

```jsonc
{ "agents": { "build": { "permissions": [{ "action": "question", "resource": "*", "effect": "deny" }] },
              "general": { "permissions": [{ "action": "question", "resource": "*", "effect": "deny" }] } } }
```

Rules use the V2 shape `{ "action", "resource", "effect" }` in
`opencode-agents.json`. The **installed** agent files render them as a
V1-native `permission:` map (`shell`→`bash`, `subagent`→`task`,
`write`/`patch`→`edit`), which both runtimes honor: V1 reads it directly, and V2
translates the legacy frontmatter to its native `permissions` array. This is why
the shipped guardrails apply on V1 as well as V2. Each tool key keeps the
original rule order, and a rule that repeats a resource keeps its last effect.

This is the supported way for a project to declare its own agent rules: put them
in a project-scoped `opencode-agents.json` (`--scope project`) and they are
re-rendered into the owned agent files on every install/heal, so an upgrade never
loses them. `opencode-agents uninstall` also never removes or rewrites anything
outside the files it owns.

A project can alternatively use native OpenCode config
(`<project>/.opencode/opencode.jsonc` with `agents.<id>.permissions`), which this
tool never touches; that is equivalent for permission rules but cannot be applied
to the twin without a second entry.

### Modification directories (`modifyRoots`)

`modifyRoots` (optional, default `[]`) lists the directories a role may edit
**without approval**, per agent. Each entry is a **project-relative** directory;
the installer renders it as an `edit` allow rule (`"src"` → `"src/**"`), and `.`
means the whole project (`"**"`). Entries render before the `permissions`
overlays, so an explicit `permissions` rule wins on conflict, and like
`permissions` they apply to both the agent and its `-fallback` twin. On the
read-only `designer`, `modifyRoots` is moot (its edit guard wins) and the CLI
warns — use `qa` (or another role) for edit autonomy. `planner` is the one role
that ships a non-empty default (`[".opencode/plans"]`), rendered after its
template's `edit "*": deny` gate so the plans directory stays writable while
everything else is denied; relocate or extend it with `--add-root
planner=<dir>`.

```json
{
  "agents": {
    "qa": { "model": "zai-coding-plan/glm-5.3-flash", "modifyRoots": ["src", "tests", "benchmark"] }
  }
}
```

This replaces the old shipping default that hard-coded `~/src/**` and `~/dev/**`
for `qa`: OpenCode matches `edit` permissions against a **worktree-relative**
path, so absolute or `~`-anchored patterns never matched. They are now dropped
with a warning — list the project directories you actually need.

Note: the wildcard engine treats `*` as matching across `/`, so `.` (`"**"`)
also matches absolute *external* resources; combined with `qa`'s
`external_directory: allow`, `.` therefore also stops prompting for edits outside
the project. For a strict project-only boundary, list explicit subdirectories
instead of `.`, or tighten `external_directory` to `ask`.

### The planner (`planner`)

The planner plans and runs **batches** of tasks unattended: one explicit user
invocation (`@planner plan the next 4 hours`) hands it a goal and a budget, and
it maintains the backlog in `.opencode/plans/backlog.md`, dispatching
`designer` → `build` → `qa` → `reviewer` per task and updating statuses as it
goes.

- **Explicit invocation only.** The installed `AGENTS.md` policy instructs the
  orchestrator never to auto-delegate to it; it is not part of the normal
  design/implement/verify loop. The description shipped in `planner.md` says the
  same, since subagent descriptions are what a launching model sees.
- **Write scope.** Shell is denied; edits are denied everywhere except its
  `modifyRoots` (default `.opencode/plans`). Project/user overlays can widen or
  narrow this per project.
- **Implementation dispatch targets `build`.** The built-in `build` agent is
  `mode: primary`, so it is not subagent-launchable until the user overrides it
  once in `opencode.jsonc`:
  `{ "agents": { "build": { "mode": "all" } } }` — `build` stays the default
  primary agent while becoming launchable. Until then the planner falls back to
  `general` and records the hint in the backlog.
- **Nested dispatch depth.** The planner launches its workers from inside a
  subagent, which requires `experimental.subagent_depth: 2` in `opencode.json`.
  The default of `1` means a subagent cannot start another subagent, so the
  planner's first dispatch fails with "Subagent depth limit reached". `2` is
  sufficient: the dispatch chain is one hop deep by design (`@planner` →
  worker), and nothing spawns deeper.
- **Stalled dispatches.** The planner runs a fixed recovery ladder per task,
  expressed as transitions on the task's `dispatch:` sub-state. Its first
  rung is checking, not messaging: a follow-up to a still-running session is
  a dead letter, so when a step passes its deadline (2× the class's rolling
  mean, or 2× its own expected duration for long-blocking runs) the planner
  dispatches one read-only probe, extends the deadline once if the probe
  proves the worker alive, then restarts fresh with a narrower scope. A
  finished session with a bad report is resumed (by recorded session id); a
  resume that makes no progress restarts with a narrower scope; provider
  errors fall back to the twin — at most three recovery attempts, then the
  task is blocked and the batch moves on. A class's first run has no
  rolling mean: it gets twice its recorded expected duration, else a
  15-minute default.
- **Hardware-aware scheduling.** Every task in the backlog carries a workload
  class (`parallel` or `exclusive`), and every final `qa` report ends with a
  machine-profile line (`machine: <N> cores, <M> MiB free, load <x>`) and,
  for exclusive workloads, an `exclusive: yes` marker. The planner keeps at
  most `MAX_INFLIGHT = min(4, max(1, floor(cores / 2)))` `parallel`-class
  dispatches in flight — capped at 4 because each is a provider session —
  and only when their file paths cannot collide in the shared working tree;
  each dispatch prompt states its core share, so concurrent qa runs cannot
  each claim the whole machine. Timing-sensitive `exclusive` workloads run
  with nothing else in flight; a regress-type run may overlap only
  non-colliding dispatches and one read-only probe. Edits are gated on
  no-live-regress: no `build` dispatch touches a path an in-flight run reads
  or sources. Long-blocking regress work runs on `qa` with its pre-flight
  checklist (no conflicting VM or lock) and expected duration; a pre-flight
  conflict reports `exclusive: deferred (machine busy)` and reschedules
  instead of counting a recovery attempt. With no profile known it stays
  sequential. Like the compaction thresholds, the cap is a prose constant in
  `agents/planner.md` — edit and re-run `npm run gen` to change it.
- **Operating contract.** Every planner turn must land something — a
  collected dispatch result, an on-disk verification, changed plan state,
  the interval report, or an explicit stop. A turn that rests in `WAIT`
  (dispatches in flight) is a wait turn, not an empty one; three consecutive
  boundaries with nothing collected and nothing in flight block the stalled
  tasks (`EMPTY_BOUNDARY_LIMIT`); the batch ends `BLOCKED` from that rule
  only when no task can proceed. Wall-clock time comes only from parent UTC
  timestamps, watchdog deadlines, and worker `finished:` lines — the
  hand-off and every re-invocation should carry a UTC timestamp, and the
  hand-off timestamp is the budget anchor (file timestamps are local, not
  UTC). ETAs are arrival times (see "Arrival estimates" below), rewritten
  at every report and re-planned on a 2× overrun; follow-ups to a
  still-running worker are dead letters
  (probe → extend → restart fresh); and dispatch prompts never push to any
  remote but the project-designated one. The planner verifies with
  read/grep/glob — shell is denied — so live-state evidence comes from
  worker reports or the single guarded probe. Dispatch prompts also carry
  the worker session contract: workers signal blocked/complete only through
  their reports — never via session tags or user-facing questions (both are
  orchestrator-only; the `question` tool is denied for every shipped role
  and its twin).
- **Progress reporting.** The planner is a state machine with one resting
  state per idle turn, and it ends each turn with a
  `PLANNER-STATUS: WAIT | CONTINUE | COMPLETE | BLOCKED` report plus an ETA
  line. `WAIT` means workers are in flight: the report carries `in-flight:`
  and a `wake-at` deadline, and the parent must not resume it on that idle —
  it arms a watchdog (a one-shot automation addressed to the planner's own
  session, never posting to the main conversation) at the `wake-at`
  instead. The runtime wakes the planner when a worker lands;
  `reportIntervalMinutes` caps how long a quiet wait may run before the
  watchdog cuts it for a progress report. `CONTINUE` means nothing is in
  flight and work remains: the parent re-invokes the same planner session
  with the current UTC time. `COMPLETE` and `BLOCKED` end the loop (a
  `BLOCKED` that asks for a timestamp or an overrun confirmation is
  answered, then re-invoked). The planner cannot read a clock — wall-clock
  time reaches it through parent-provided UTC timestamps, watchdog
  deadlines, and worker `finished:` lines — so until a `finished:`
  timestamp has been recorded it reports after every task transition
  instead. A watchdog never produces a user-facing message; on-demand
  status is `/pstatus` or a read of `.opencode/plans/backlog.md` (the
  header carries `state:`, `wake-at:`, the holds, the batch arrival, and
  the in-flight set). An ETA is an arrival time — the UTC moment a task,
  or the whole batch, is expected to finish — never a time remaining: it
  reads `eta: pending` until the first timestamped completion, then comes
  from rolling per-class duration means (1× for the estimate, 2× for the
  deadline); shell-less workers (designer, reviewer) report without
  timestamps. For questions mid-run, read the backlog — the planner keeps
  the header current after every dispatch.
- **Arrival estimates.** Every task block that is not done carries an
  `eta:` line and the header's `eta:` is the latest of them — the batch
  arrival. The planner recomputes all of them at every report with a
  one-pass queue model over the backlog alone: a step's expected duration
  is its own recorded `expected:` when it is long-blocking, else its
  rolling per-class mean (the overall mean for a class without samples);
  a task in flight lands its current step at its dispatch time plus that
  duration — never earlier than the planner's clock anchor — and then
  runs its remaining steps (`design`, `build`, `verify`, `finalize`)
  back-to-back; a queued task starts when a slot frees (at most
  `MAX_INFLIGHT`), every task in its `after:` list has arrived, and the
  anchor has passed, taking slots in backlog order; an `exclusive` task
  takes every slot until it arrives. The model is deliberately coarse: it
  predicts no recovery, reopen, re-plan, fallback twin, or file-path
  collision, and it treats every exclusive run as fully serializing. An
  unknown arrival is a word, not a guess: `pending` (no duration basis, a
  step dispatched on a stale clock, an unknown arrival upstream), `held`
  (a pause or stop, or an ended engagement), `blocked` (waiting on a
  decision); `done` means nothing is left to arrive.
- **Context management.** The template defines `COMPACT_THRESHOLD = 50%` and
  `HARD_LIMIT = 70%`: at phase boundaries it flushes all resume state to the
  backlog file and compacts only above the threshold; mid-phase it finishes the
  current task only before flushing. The backlog, not the conversation, is the
  source of truth, so compaction (or a fresh context) is lossless. Both numbers
  are prose constants in `agents/planner.md` — edit and re-run `npm run gen` to
  change them.
- **Unattended runs** also need the implementing agent's edits to be permitted
  without prompts; `build`'s defaults allow workspace access, so this works
  without extra setup once `build` is launchable.

### Shortcut commands

`init` also installs eight slash commands (a second artifact class, owned in
the manifest like the agents; skip with `--no-commands`). Global:
`<configDir>/commands/`. Project: `<proj>/.opencode/commands/`. Each command
expands to a prompt in the current session; the main session then acts as the
planner's parent using primitives it already has — the backlog file, one
planner wake, and the watchdog automation. They are never timer sources: one
user command licenses exactly one wake, one-shot, addressed to the planner's
own session.

| Command | What it does |
|---|---|
| `/pstatus` | Batch status, read-only, from the stored backlog estimates: state, holds, the per-task arrival matrix (one line per unfinished task — status, step, arrival clock time with `PAST`/`OVERDUE` marks — plus the batch arrival and its freshness), in-flight workers, `wake-at`, watchdog due, budget left, pending ask, lost-wake detection. Never wakes the planner. Kept terse on purpose: a status read should not carry a recipe. |
| `/pmatrix` | Recompute the arrival matrix against the current UTC (the planner's own recipe, now in place of its clock anchor), flagging `recomputed now` where an arrival moved. Use when `/pstatus` looks stale. Read-only. |
| `/ppause` | Hold the batch: a `PAUSE` wake records `paused:` in the backlog header and the gate closes — nothing more is dispatched (workers in flight keep running, landings are still collected); watchdog automations are deleted. A pause does not spend budget. |
| `/presume` | Continue after `/ppause`, recover a lost wake, or re-arm the watchdog — one `RESUME`/`WATCHDOG`/`ADOPT` wake with fresh UTC by branch; the budget end moves later by the pause length and in-flight deadlines are re-based. |
| `/pstop` | Stop for good: a `STOP` wake records `stopped:` (terminal); the watchdog is deleted; in-flight workers finish on their own and are collected. |
| `/psteer <message>` | One instruction mid-batch (decision, scope change, dropped task), absorbed on the planner's next wake. Never lifts a pause. |
| `/pask [answer]` | Answer the planner's pending question (its `BLOCKED` `ask:` line). With no argument, shows the question and waits for yours. |
| `/oa` | Install overview: roles, models, fallback twins, `modifyRoots`, report interval, and this command list. Read-only. |

Notes: bare names like `/status` or `/resume` are shadowed by the TUI's
built-in commands on V2, hence the short `p` prefix. `/pstatus` still costs a
main-session model turn — a command is a prompt, not a zero-token read. The
automation steps (watchdog arming/deletion) need a V2 build with the
automation tools; on the pinned runtimes (V1 1.18.31, V2 2.0.16) the commands
degrade to a direct re-invocation of the planner session. Holds travel with
the backlog: a fresh parent session or a restart rehydrates them from the
header, and `/presume` takes over from there.

### The security auditor (`security`)
`@security` is a read-only auditor for work as a whole — never per commit or
diff (`reviewer` covers changes). It has two modes: a **code base audit**
(attack surface, trust boundaries, authorization, injection, secrets,
dependencies, configuration) and a **design review** (security requirements,
abuse cases, STRIDE, missing controls in a design document or designer
brief).

- **Explicit invocation only.** The installed `AGENTS.md` policy instructs
  the orchestrator never to auto-delegate to it, and the description shipped
  in `security.md` says the same.
- **Task forms.** `map` returns the attack surface; `audit <scope>` audits
  the whole code base, a subsystem, or named areas; `review <doc>` reviews a
  design document; `verify SEC-n` re-checks one earlier finding in a fresh
  context (the auditor that verifies a finding is not the one that found
  it).
- **Large code bases.** Run it as a procedure: `map` first, then one
  parallel `audit <area>` per mapped area, launched by the orchestrator (all
  one hop deep, so no `subagent_depth` change). Alternatively Tab-select
  `security` as the main agent for a long single-session audit and continue
  by area. Runs are additive; re-running improves coverage.
- **Report discipline.** Findings are `confirmed` (a source trace from entry
  point to dangerous operation, with severity) or `needs-validation` (an
  exact open fact, no severity); refuted candidates are listed under
  "Ruled out", defense-in-depth gaps under "Hardening". The report ends with
  a `SECURITY-VERDICT: PASS | FAIL` line plus a `coverage: full | partial`
  marker — a `PASS` means no confirmed critical/high finding *in what was
  covered*, not that the system is secure.
- **Limits.** Strictly read-only: it cannot run scanners, tests, or the
  code, and it sees the working tree only (no git history, deployment, or
  logs). When a check needs one of those, the report names the exact command
  for you (or `@qa`) to run.
- **Model tier.** Strong, like designer/reviewer: security review is
  reasoning-heavy, and the audit runs only when you ask for it.

### On-demand driver skills

The detailed parent protocols are not part of the always-loaded policy: the
`### planner` and `### security` sections in the installed `AGENTS.md` are
short stubs (explicit-invocation guards, the `WAIT`-is-not-stalled
exemption, and a load rule), and the full driving instructions ship as two
on-demand skills — `planner-parent` (watchdog arming, holds, `ADOPT`
recovery, the `/p*` command contract) and `security-audit` (map → parallel
area audits → merge → verify). Both set `opencode/autoinvoke: false`, so
they add **zero bytes** to sessions that never run the planner or an audit;
the main session loads one by ID (`skill({ id: "planner-parent" })`) at the
moment it matters, and V1 sessions read the installed `SKILL.md` directly.
This keeps ~2,000 tokens off every request of every agent (the planner
parent rule alone was 59% of the policy block) while paying for the
protocol only when a batch is actually driven.
- OpenCode loads **only** `AGENTS.md` (V1 and V2); `instructions` entries are not
  resolved and `AGENTS.agents.md` here is a build-time template, not an
  auto-loaded file.
- Fallback is orchestrated via `AGENTS.md` guidance, not enforced by the
  runtime, and applies **between** subagent launches (a plugin cannot swap the
  model of an in-flight request).
- One hop only: if the twin's provider is also exhausted, there is no third rung.
- **Agent catalog after upgrades.** Changing agent files while OpenCode is
  running (an upgrade, or a plugin heal with content changes) can make the
  running server drop custom agents from its catalog: new launches fail with
  `Agent not found` until restart. Restart OpenCode after upgrading agents
  mid-campaign. Background workers of a failed planner keep running — collect
  them via a takeover dispatch (the planner dedupes re-delivered failure
  notifications by session-id, so the repeated errors are safe to ignore).
  Until then its backlog header may still carry a pre-arrival `eta:` (a
  remaining duration); `/pstatus` labels it `legacy` and points to
  `/pmatrix`, which recomputes the matrix from the header facts.


## Scopes

| Scope | Agents dir | Commands dir | Skills dir | Policy file | Config file |
|---|---|---|---|---|---|
| `global` (default) | `~/.config/opencode/agent` | `~/.config/opencode/commands` | `~/.config/opencode/skills` | `~/.config/opencode/AGENTS.md` | `~/.config/opencode/opencode-agents.json` |
| `project` | `<project>/.opencode/agents` | `<project>/.opencode/commands` | `<project>/.opencode/skills` | `<project>/AGENTS.md` | `<project>/.opencode/opencode-agents.json` |

`$OPENCODE_CONFIG_DIR` overrides the global config dir; otherwise
`$XDG_CONFIG_HOME/opencode` then `~/.config/opencode`.

## Runtime support (V1 / V2)

The installed agents, the `AGENTS.md` policy, and the file/CLI machinery work on
both runtimes:

- **OpenCode V2** reads `plugins`, discovers `agent/`/`agents/` markdown, and
  translates the agents' legacy `permission:` frontmatter to its native
  `permissions` array.
- **OpenCode V1** reads `plugin`, discovers `agent/`/`agents/` markdown, and
  reads the `permission:` map directly — so the guardrails below apply there too.

One V2-only nuance: `twinMode: "all"` together with `twinHidden: true` (V1's
`hidden` only applies to `mode: subagent`). `docker/check.sh` asserts the
permission guardrails on both runtimes.

## Models and credentials

`init` lists the models registered in your OpenCode (`opencode models`). The
chosen provider must be authenticated on each machine (`opencode auth login
<provider>`). The CLI warns when a twin is not on an independent provider from
its primary, since a provider-wide limit would then fail both.

## Uninstall

`opencode-agents uninstall` removes the files it owns (tracked by hash in
`<agentsDir>/.opencode-agents.manifest.json`), the installed shortcut commands
(`<commandsDir>/`, pruning the directory once drained), the on-demand skills
(`<skillsDir>/`, same drain rule), the `AGENTS.md` policy
block, and `opencode-agents.json`. Files you edited after install are kept. Use
`--keep-config` to retain the config.

## Security notes

- `designer` is read-only (edit/shell/subagent denied).
- `security` is read-only (edit/shell/subagent denied). It cannot run
  scanners or tests; it names the command, and the caller runs it.
- `reviewer` cannot run shell, but may edit files.
- `planner` cannot run shell and may edit only its `modifyRoots` (default
  `.opencode/plans`), but it **may launch subagents** — that is its job. It is
  invoked explicitly, never auto-delegated. It runs on the invoking session's
  permissions for anything its children do: `build`/`general` execute edits and
  (for `build`) workspace tools under their own defaults.
- `qa` is intentionally permissive. By default its edits prompt (the template
  gate is `edit: "*" ask`); declare the directories it may change without
  prompting via `modifyRoots` (project-relative). Its read-only shell allow-list
  is prefix-based on raw command text; commands such as `find`, `xargs`, `awk`,
  `sort`, and `timeout` can still mutate state despite being allow-listed, and
  `sudo /usr/local/bin/set-cpu-governor.sh` in its prompt needs its own allow rule
  to avoid a prompt. Review `agents/qa.md` before installing in a sensitive
  environment.

## Caveats
- The shortcut commands are prompts, not code: each invocation costs a
  main-session model turn, and their automation steps need a V2 build with the
  automation tools (the pinned runtimes degrade to direct planner
  re-invocation). Never put them on a timer — one command is one user-caused
  wake, and a repeating trigger is exactly the tick chatter commit e454b15
  banned. On the pinned runtimes, text typed after `/psteer` or `/pask` is
  substituted before shell blocks are matched, so an argument containing
  `` !`…` `` runs as a shell command outside the permission flow — keep shell
  metacharacters out of command arguments.

- Each twin duplicates its primary's system prompt; edit both when prompts change
  (the manifest detects drift but does not sync it).
- A planner batch mostly lives as long as the session that invoked it: a
  persisted watchdog fires once after the parent closes (the planner runs
  its overdue checks then), but later `WAIT` reports arm nothing, so from
  there the batch advances only on worker landings until the parent
  returns. The backlog file persists statuses, results, and the wake
  contract (`protocol: 2` header), so the next `@planner` invocation — or a
  fresh parent resuming the old session with `ADOPT` — picks up from it
  rather than starting over.
- A `security` audit sees the working tree only, and one pass never covers a
  large code base; its `coverage` line states what was reviewed. `PASS` means
  no confirmed critical/high finding in that scope — not that the system is
  secure.

## Development

```bash
npm install
npm run gen            # regenerate src/generated/agents.ts and src/generated/commands.ts
npm run gen:check      # fail if the generated module is stale
npm run typecheck
npm test
npm run build          # bundle the CLI to dist/bin.mjs
bash docker/typecheck.sh   # strict SDK type-compat guard
bash docker/check.sh       # container verification on V1 + V2 opencode
bash docker/check-visibility.sh  # twin visibility (mode: subagent vs hidden) on v2
```

`agents/*.md` and `AGENTS.agents.md` are the source of truth; `src/generated/agents.ts`
is generated by `scripts/gen-agents.mjs` and committed.

## License

MIT
