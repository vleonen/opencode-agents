# AGENTS.md

Contributor guide for the `opencode-agents` repo: an OpenCode **plugin + CLI** that
installs up to ten agent files (`designer`, `qa`, `reviewer`, `planner`,
`security` and, per role, an optional `-fallback` twin) into a global or
project scope and merges a fallback policy block into `AGENTS.md`.

Pure Node ESM, zero runtime deps, no CI. Node >= 20 (build targets `node20`).
`README.md` is the user-facing reference; keep it in sync when behavior changes.

## Source of truth and codegen

- `agents/*.md`, `commands/*.md`, `skills/*/SKILL.md` and `AGENTS.agents.md` are hand-edited templates.
- `src/generated/agents.ts`, `src/generated/commands.ts` and
  `src/generated/skills.ts` are **generated and
  committed** by `scripts/gen-agents.mjs` —
  never edit by hand.
- After changing any template: `npm run gen`. `npm test` (via
  `tests/generated.test.ts`) and `prepack` fail when the generated module is stale.
- Order after a template edit: `npm run gen` → `npm run typecheck` → `npm test`.
- Render-time placeholders: `{{MODEL}}`, `{{FALLBACK_MODEL}}`, `{{TWIN_MODE}}`,
  `{{TWIN_HIDDEN}}`, `{{REPORT_INTERVAL}}` (from
  `agents.planner.reportIntervalMinutes`, default 60, clamp 1–480),
  `{{PERMISSION_OVERRIDES}}`; policy: `{{FALLBACK_TABLE_ROWS}}`,
  `{{FALLBACK_RULES}}`, `{{FALLBACK_RETRY_SENTENCE}}`, `{{FALLBACK_BUDGET_SENTENCE}}`
  (all only inside the optional fallback section, after the
  `<!-- fallback-section -->` sentinel in `AGENTS.agents.md`). `renderTemplates`
  throws if any `{{` survives; `renderPolicy` likewise throws on a surviving
  `{{` in the rendered fallback body (the two sentence placeholders are filled
  from `config.fallbackPolicy` — see `fallbackSentences`).
- Templates author permission rules in the V2 array shape; `renderTemplates`
  rewrites the frontmatter to a **V1-native `permission:` map** (`shell`→`bash`,
  `subagent`→`task`, `write`/`patch`→`edit`) so both runtimes honor it (V2
  translates the legacy frontmatter via `ConfigMigrateV1.migrateAgent`). Never
  emit a `permissions:` array: V1 would ignore it and V2 would treat it as a
  provider request option. `docker/check.sh` asserts the rules on both runtimes,
  and `tests/templates.test.ts` guards against a `permissions:` regression.
  Hard role guards (designer/security `edit`/`shell`/`subagent`, reviewer
  `shell`) must be the *last* rules, placed after the `{{PERMISSION_OVERRIDES}}`
  slot — overlays and `modifyRoots` render into that slot, and last-match-wins
  would otherwise let them override the guard. qa's `taskset *` ask is a soft
  tail rule in the same region: it is not a role guard (qa keeps shell
  access), but its position after the slot keeps overlays from widening an
  execution primitive, and `configWarnings` flags a qa overlay that sets it.
  Every role also ends with a `question` deny in that tail — workers report
  to the orchestrator and never prompt the user — so it is non-overridable
  for all five roles and their twins, and `configWarnings` flags any overlay
  that tries to loosen a trailing guard. `question` is one of the runtime's
  scalar-typed permission keys (question/websearch/doom_loop): it renders as
  `question: deny`, never as a pattern map — a nested map under these keys
  invalidates the whole agent file.
  `planner` uses the opposite
  pattern deliberately: broad gates *first* and no trailing
  edit/shell/subagent guard (its only trailing rule is the `question` deny),
  so its
  `modifyRoots` default (`.opencode/plans`) renders after the gates and wins.
  `configWarnings` treats designer and security as read-only (`READ_ONLY_ROLES`)
  so a `modifyRoots` entry on them warns instead of silently doing nothing.
- `agents.<role>.modifyRoots` (project-relative directories) renders `edit`
  allow rules *before* `permissions`, so explicit rules win. Edit permission
  resources are **worktree-relative** in both runtimes (V2
  `FileAccess.resolve`, V1 `path.relative(worktree, filePath)`), so `~`/absolute
  entries never match — `configWarnings` flags them and `.` maps to `**`. Mind
  the wildcard `*`→`.*`: `**` also matches external absolute resources.
- `bin/init.ts` prompts only when stdin is a TTY and `--non-interactive` is
  absent: scope (fresh `init` with no project config and no `--scope`), models,
  then the `modifyRoots` prompts (qa, planner — `MODIFY_ROOT_ROLES`). The pure
  parsers live in `src/core/input.ts` and are unit-tested; a non-interactive
  fresh `init` with no `--scope` still defaults to global and prints a hint when
  the directory looks like a project.

## Layout

| Path | Role |
|---|---|
| `src/index.ts` | Plugin entrypoint — loaded **directly** by OpenCode, not bundled. |
| `bin/init.ts` | CLI (`init` / `inspect` / `uninstall`); bundled to `dist/bin.mjs`. |
| `src/core/` | Install/uninstall/inspect, scopes, config + CLI-input parse, policy render + merge, manifest, templates. |
| `agents/`, `commands/`, `skills/`, `AGENTS.agents.md` | Template sources (see above). |
| `docker/` | Verification harnesses (not shipped). |
| `tests/` | Vitest; each test isolates via a temp `OPENCODE_CONFIG_DIR`. |

`ROLES` in `src/core/config.ts` is the single list of agent roles (mirrored by
hand in `scripts/gen-agents.mjs`; adding a role means both places plus new
`agents/<role>.md` + `agents/<role>-fallback.md`, then `npm run gen`).

`parseConfig` is **forward-compatible**: a role entry that is *absent* is filled
from `defaultChoices()`, so adding a role never invalidates existing configs; a
*present but model-less* entry and a config with no role entries at all still
parse to `null`. The `fallbackPolicy` section is forward-compatible too, with
softer recovery: absent → `defaultFallbackPolicy()` (1 / 30 / 10), and a
per-field invalid value falls back to that field's default (valid non-negative
integers are clamped to `FALLBACK_POLICY_CAPS`) instead of rejecting the config.
The same applies per-field to `reportIntervalMinutes` (absent → 60, invalid →
default, clamp 1..480). `defaultChoices()` builds each role's `modifyRoots`
via a factory so the arrays are never shared between roles.

## Commands

```bash
npm install
npm run gen          # regenerate src/generated/agents.ts, commands.ts and skills.ts
npm run gen:check    # fail if the generated module is stale
npm run typecheck
npm test             # vitest run
npx vitest run tests/install.test.ts   # single file
npx vitest run -t "is idempotent on re-run"  # single test
npm run build        # bundle the CLI to dist/bin.mjs
```

Docker verification (needs Docker + network; containers install opencode
1.18.31 and 2.0.16 from opencode.ai — these are the only integration checks):

```bash
bash docker/bundle.sh            # build mountable bundles into docker/.out
bash docker/typecheck.sh         # strict SDK type-compat in a scratch copy
bash docker/check.sh             # live V1 + V2 load/install checks
bash docker/check-visibility.sh  # twin mode/hidden behavior on v2
```

## Non-obvious constraints

- The plugin must have **no runtime `@opencode/plugin` import** and no bare imports
  besides `node:*`; `docker/bundle.sh` fails otherwise. SDK types are structural on
  purpose, and `docker/v2-type-compat.ts` fails the build if they drift.
- `src/index.ts` must keep a plain-object default export; every other runtime export
  must be a function or type-only, or the OpenCode 1.x loader aborts. It must support
  both V1 (`server`) and V2 (`setup`) shells — `isV2Context` routes between them.
- Ownership: install records `filename -> sha256` in
  `<agentDir>/.opencode-agents.manifest.json`. Unowned files are skipped unless
  `--force`; `--adopt` takes over byte-identical files; `uninstall` removes only files
  whose hash still matches, so user edits survive. Do not bypass the manifest.
- Scopes: global = `<configDir>/agent` + `<configDir>/commands` + `<configDir>/skills` +
  `AGENTS.md` + `opencode-agents.json`; project = `<proj>/.opencode/agents` +
  `<proj>/.opencode/commands` + `<proj>/.opencode/skills` + `<proj>/AGENTS.md` +
  `<proj>/.opencode/opencode-agents.json`.
  `configDir` resolves `$OPENCODE_CONFIG_DIR` → `$XDG_CONFIG_HOME/opencode` → `~/.config/opencode`.
- The policy block is delimited by line-anchored `<!-- BEGIN opencode-agents -->`
  and `<!-- END opencode-agents -->` markers; `upsertPolicy`/`stripPolicy` must stay
  idempotent and repair malformed or duplicated markers without data loss. A
  marker only counts as such on its own line, so docs that *mention* the markers
  (like this file) are never mistaken for a policy block.
- A role may be **primary-only** (no `fallback`): `renderTemplates` omits its
  `-fallback.md`, `renderPolicy` drops it from the policy's fallback table and
  rules (it stays in the agent-roles section), and an old twin is reported
  `orphaned` and left on disk — still a live `mode: subagent` agent, reused when a
  fallback is set again. `--set <role>.fallback=` clears it; `twinMode`/`twinHidden`
  are ignored (warned) without a fallback.
- Command templates (`commands/*.md`) carry strict format rules the runtimes
  enforce silently: frontmatter must be exactly one double-quoted `description`
  (V2 2.0.16 silently drops a bad command file; V1 1.18.31 throws and breaks
  config load); shell blocks are single-line POSIX and must exit 0 (V2 aborts
  the command on failure); never put `$ARGUMENTS` or `$<digit>` inside a shell
  block (arguments are substituted before shell blocks are matched, so it would
  run as shell). Never use `@` file/agent tokens. Names are flat and short
  (`pstatus.md` → `/pstatus`): bare English names are shadowed by V2 TUI
  built-ins.
- Skill templates (`skills/<id>/SKILL.md`) must set
  `metadata.opencode/autoinvoke: false`: an on-demand driver skill adds zero
  bytes to sessions that never use it, and staying out of `<available_skills>`
  is the whole point of the policy-stub architecture. Skills are loaded by ID
  on V2 (`skill({ id })`) and read as files on V1 — the policy stubs name both
  paths. The planner protocol pins live in `tests/skills.test.ts`, not in the
  policy assertions (the policy only pins the stub invariants).
- `renderPolicy` always writes the agent-roles section (the agents are always
  installed) and appends the fallback section — split from `AGENTS.agents.md` at
  `<!-- fallback-section -->` — only when at least one role has a fallback.
- `AGENTS.agents.md` is a **build-time policy template**, not an auto-loaded
  instruction file. OpenCode V2 loads only `AGENTS.md`; `instructions` entries are not
  resolved.
- The fallback is orchestrator guidance written into `AGENTS.md`, not runtime-enforced;
  it applies only *between* subagent launches and is one hop.
- The planner's `eta:` is an **arrival time** everywhere (report, backlog
  header, task lines, `/pstatus`, `/pmatrix`): an ISO-8601 UTC timestamp or
  one word — `pending`, `held`, `blocked`, `done` — never a remaining
  duration. `agents/planner.md` and `commands/pmatrix.md` each carry the
  same one-pass arrival recipe: `tests/commands.test.ts` pins the shared
  phrases, and `tests/templates.test.ts` bans the retired `to batch
  completion` grammar.
