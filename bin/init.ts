#!/usr/bin/env node
/**
 * opencode-agents CLI — install the bundled subagents + fallback twins.
 *
 * Usage:
 *   opencode-agents init [options]        install (default command)
 *   opencode-agents inspect [options]     dry-run: show what init would do
 *   opencode-agents uninstall [options]   remove owned files, commands + policy block
 *
 * Options:
 *   --scope global|project    install target (default: global)
 *   --dir <path>              project directory for --scope project (default: cwd)
 *   --set <agent>[.<field>]=<model>
 *                             set a model; field is `model`/`primary` (default) or `fallback`
 *                             e.g. --set designer=zai-coding-plan/glm-5.4
 *                                  --set designer.fallback=deepseek/deepseek-v4-pro
 *                                  --set designer.fallback=   (clears the twin: primary-only)
 *                             or a numeric field: planner.reportIntervalMinutes (minutes between
 *                             planner progress reports, default 60, clamped 1-480)
 *                                  --set planner.reportIntervalMinutes=15
 *                             or set the fallback retry policy:
 *                                  --set fallbackPolicy.maxRetries=1
 *                                  --set fallbackPolicy.retryDelaySeconds=30
 *                                  --set fallbackPolicy.stallTimeoutMinutes=10
 *   --add-root <agent>=<dir>  allow <agent> to edit <dir> without approval
 *                             (project-relative; `.` = whole project). Repeatable.
 *   --config <file>           base JSON config to start from
 *   --yes, -y                 accept defaults without prompting
 *   --non-interactive         never prompt (same as --yes)
 *   --force                   overwrite files not owned by opencode-agents
 *   --adopt                   take ownership of existing files whose content already matches
 *   --no-policy               do not merge the AGENTS.md policy block
 *   --no-commands             do not install the shortcut commands
 *   --no-skills               do not install the on-demand skills
 *   --keep-config             on uninstall, keep opencode-agents.json
 *   --help, -h
 */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import readline from "node:readline/promises"
import process from "node:process"

import {
  clampFallbackPolicyField,
  clampReportInterval,
  type AgentsConfig,
  type FallbackPolicy,
  type Role,
  ROLES,
  configWarnings,
  defaultConfig,
  defaultFallbackPolicy,
  isRole,
  readConfig,
  writeConfig,
} from "../src/core/config"
import { type FileAction, type InstallOptions, install, inspect, uninstall } from "../src/core/install"
import { parseModifyRootsInput, parseScopeInput } from "../src/core/input"
import { type Scope, type Targets, resolveGlobalConfigDir, resolveTargets } from "../src/core/paths"

type Command = "init" | "inspect" | "uninstall" | "help"

interface Args {
  command: Command
  scope?: Scope
  dir?: string
  sets: string[]
  roots: string[]
  configFile?: string
  nonInteractive: boolean
  force: boolean
  adopt: boolean
  writePolicy: boolean
  writeCommands: boolean
  writeSkills: boolean
  keepConfig: boolean
}

function usage(): string {
  return [
    "opencode-agents — install reusable subagents (designer, qa, reviewer, planner, security) + fallback twins",
    "",
    "Usage:",
    "  opencode-agents init [options]        install (default)",
    "  opencode-agents inspect [options]     dry-run",
    "  opencode-agents uninstall [options]   remove owned files + policy block",
    "",
    "Options:",
    "  --scope global|project    install target (a fresh interactive `init` asks;",
    "                            otherwise defaults to existing config, else global)",
    "  --dir <path>              project directory for --scope project (default: cwd)",
    "  --set <agent>[.<field>]=<model>   field: model|primary (default), fallback, or reportIntervalMinutes;",
    "                                    an empty fallback clears the twin (primary-only agent);",
    "                                    fallbackPolicy.<field>=<n> sets the retry policy",
    "                                    (field: maxRetries|retryDelaySeconds|stallTimeoutMinutes)",
    "  --add-root <agent>=<dir>  allow <agent> to edit <dir> without approval",
    "                            (project-relative; `.` = whole project). Repeatable.",
    "  --config <file>           base JSON config",
    "  --yes, -y                 accept defaults, no prompts",
    "  --non-interactive         never prompt",
    "  --force                   overwrite files not owned by opencode-agents",
    "  --adopt                   take ownership of identical existing files",
    "  --no-policy               skip the AGENTS.md policy block",
    "  --no-commands             do not install the shortcut commands",
    "  --no-skills               do not install the on-demand skills",
    "  --keep-config             on uninstall, keep opencode-agents.json",
    "  --help, -h                show this help",
    "",
    "Examples:",
    "  opencode-agents init                                  # interactive; asks project vs global",
    "  opencode-agents init --scope project --dir .          # install into this project",
    "  opencode-agents init --scope project --dir . --add-root qa=. --non-interactive",
    "  opencode-agents init --yes --set qa.fallback=deepseek/deepseek-flash",
    "  opencode-agents init --yes --set planner.reportIntervalMinutes=15",
    "  opencode-agents init --yes --set fallbackPolicy.retryDelaySeconds=60",
  ].join("\n")
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: "init",
    sets: [],
    roots: [],
    nonInteractive: false,
    force: false,
    adopt: false,
    writePolicy: true,
    writeCommands: true,
    writeSkills: true,
    keepConfig: false,
  }
  const rest = [...argv]
  const first = rest[0]
  if (first === "init" || first === "inspect" || first === "uninstall") {
    args.command = first
    rest.shift()
  } else if (first === "help" || first === "--help" || first === "-h") {
    args.command = "help"
    return args
  }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    switch (a) {
      case "--help":
      case "-h":
        args.command = "help"
        return args
      case "--scope": {
        const v = rest[++i]
        if (v !== "global" && v !== "project") throw new Error(`--scope must be global or project (got ${v ?? "nothing"})`)
        args.scope = v
        break
      }
      case "--dir":
        args.dir = rest[++i] ?? ""
        break
      case "--set":
        args.sets.push(rest[++i] ?? "")
        break
      case "--add-root":
        args.roots.push(rest[++i] ?? "")
        break
      case "--config":
        args.configFile = rest[++i] ?? ""
        break
      case "--yes":
      case "-y":
        args.nonInteractive = true
        break
      case "--non-interactive":
        args.nonInteractive = true
        break
      case "--force":
        args.force = true
        break
      case "--adopt":
        args.adopt = true
        break
      case "--no-policy":
        args.writePolicy = false
        break
      case "--no-commands":
        args.writeCommands = false
        break
      case "--no-skills":
        args.writeSkills = false
        break
      case "--keep-config":
        args.keepConfig = true
        break
      default:
        throw new Error(`unknown argument: ${a}`)
    }
  }
  return args
}

function applySet(config: AgentsConfig, expr: string): void {
  const eq = expr.indexOf("=")
  if (eq < 0) throw new Error(`--set expects <agent>[.<field>]=<model>, <agent>.reportIntervalMinutes=<n>, or fallbackPolicy.<field>=<n> (got "${expr}")`)
  const key = expr.slice(0, eq).trim()
  const value = expr.slice(eq + 1).trim()
  const parts = key.split(".")
  if (parts.length > 2) throw new Error(`--set key has too many segments (expected <agent> or <agent>.<field>): ${key}`)
  const [headPart, fieldPart] = parts
  if (headPart === "fallbackPolicy") {
    applyFallbackPolicySet(config, fieldPart ?? "", value, expr)
    return
  }
  if (!headPart || !isRole(headPart)) throw new Error(`--set references an unknown agent: ${key}`)
  const role: Role = headPart
  const field = fieldPart ?? "model"
  if (field === "model" || field === "primary") {
    if (value === "") throw new Error(`--set ${field} needs a model (got "${expr}")`)
    config.agents[role].model = value
  } else if (field === "fallback") {
    // An empty value clears the fallback, making the agent primary-only.
    config.agents[role].fallback = value === "" ? undefined : value
  } else if (field === "reportIntervalMinutes") {
    if (!/^\d+$/.test(value)) throw new Error(`--set ${field} needs a non-negative integer (got "${expr}")`)
    // Digits-only can still exceed Number's range (Infinity), so clamp like the parse path does.
    config.agents[role].reportIntervalMinutes = clampReportInterval(Number(value))
  } else {
    throw new Error(`--set field must be model|primary|fallback|reportIntervalMinutes (got "${field}")`)
  }
}

/** The policy fields, derived from the source of truth so the list cannot drift. */
const FALLBACK_POLICY_FIELDS = Object.keys(defaultFallbackPolicy()) as Array<keyof FallbackPolicy>

/** `--set fallbackPolicy.<field>=<n>`: a plain non-negative integer on the global retry policy. */
function applyFallbackPolicySet(config: AgentsConfig, field: string, value: string, expr: string): void {
  if (!(FALLBACK_POLICY_FIELDS as string[]).includes(field)) {
    throw new Error(`--set fallbackPolicy field must be maxRetries|retryDelaySeconds|stallTimeoutMinutes (got "${field || "(empty)"}")`)
  }
  if (!/^\d+$/.test(value)) {
    throw new Error(`--set fallbackPolicy.${field} needs a non-negative integer (got "${expr}")`)
  }
  // Digits-only can still exceed Number's range (Infinity), so clamp like the parse path does.
  const key = field as keyof FallbackPolicy
  config.fallbackPolicy[key] = clampFallbackPolicyField(key, Number(value))
}

function applyRoot(config: AgentsConfig, expr: string): void {
  const eq = expr.indexOf("=")
  if (eq < 0) throw new Error(`--add-root expects <agent>=<dir> (got "${expr}")`)
  const rolePart = expr.slice(0, eq).trim()
  const dir = expr.slice(eq + 1).trim()
  if (!isRole(rolePart)) throw new Error(`--add-root references an unknown agent: ${rolePart || "(empty)"}`)
  if (dir === "") throw new Error(`--add-root needs a directory (got "${expr}")`)
  config.agents[rolePart].modifyRoots.push(dir)
}

/** Registered models from the running opencode, as `provider/model`. */
function listModels(): string[] {
  try {
    const out = execFileSync("opencode", ["models"], { encoding: "utf8", timeout: 20_000 })
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.includes("/"))
  } catch {
    return []
  }
}

function groupByProvider(models: string[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const m of models) {
    const provider = m.slice(0, m.indexOf("/"))
    const list = groups.get(provider) ?? []
    list.push(m)
    groups.set(provider, list)
  }
  return groups
}

function printModels(models: string[]): void {
  const groups = groupByProvider(models)
  let i = 0
  for (const [provider, list] of groups) {
    process.stdout.write(`  ${provider}\n`)
    for (const m of list) process.stdout.write(`    ${String(++i).padStart(3)}  ${m}\n`)
  }
}

async function pick(
  rl: readline.Interface,
  label: string,
  models: string[],
  current: string,
  allowNone = false,
): Promise<string> {
  for (;;) {
    const ans = (await rl.question(`${label} [${current}]: `)).trim()
    if (ans === "") return current === "none" ? "" : current
    if (allowNone && /^(none|no|-)$/i.test(ans)) return ""
    if (/^\d+$/.test(ans)) {
      const idx = Number(ans)
      if (models.length > 0 && idx >= 1 && idx <= models.length) return models[idx - 1] as string
      process.stdout.write(`  ! enter a number between 1 and ${models.length}\n`)
      continue
    }
    if (ans.includes("/")) return ans
    process.stdout.write(
      allowNone
        ? "  ! enter a list number, a provider/model, `none`, or blank to keep\n"
        : "  ! enter a list number, a provider/model, or blank to keep the default\n",
    )
  }
}

async function promptModels(config: AgentsConfig): Promise<void> {
  const models = listModels()
  if (models.length === 0) {
    process.stdout.write("! `opencode models` returned nothing — using defaults (edit opencode-agents.json later).\n\n")
    return
  }
  process.stdout.write("\nAvailable models:\n")
  printModels(models)
  process.stdout.write("\nPress Enter to accept the default in brackets; type `none` to remove a fallback.\n\n")

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (const role of ROLES) {
      const choice = config.agents[role]
      choice.model = await pick(rl, `${role} model`, models, choice.model)
      const fallback = await pick(rl, `${role} fallback`, models, choice.fallback ?? "none", true)
      choice.fallback = fallback === "" ? undefined : fallback
    }
  } finally {
    rl.close()
  }
  process.stdout.write("\n")
}

/** Ask where a fresh `init` should install. Returns the chosen scope. */
async function promptScope(projectDir: string, globalAgentDir: string, fallback: Scope): Promise<Scope> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    const answer = await rl.question(
      `Install scope — [p]roject (${path.join(projectDir, ".opencode", "agents")}) ` +
        `or [g]lobal (${globalAgentDir})? [${fallback === "project" ? "p" : "g"}]: `,
    )
    return parseScopeInput(answer, fallback)
  } finally {
    rl.close()
  }
}

/**
 * Roles with a meaningful modifyRoots default the user may want to relocate.
 * `planner` ships `.opencode/plans`; `qa` ships none and asks here.
 */
const MODIFY_ROOT_ROLES = ["qa", "planner"] as const

/** Ask each configured role for its modification directories. Blank keeps, `none` clears. */
async function promptModifyRoots(config: AgentsConfig): Promise<void> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (const role of MODIFY_ROOT_ROLES) {
      const current = config.agents[role].modifyRoots
      const answer = (
        await rl.question(
          `${role} directories to allow editing without approval (comma-separated; "." = whole project; ` +
            `"none" to clear; blank keeps [${current.length > 0 ? current.join(", ") : "none"}]): `,
        )
      ).trim()
      if (answer === "") continue
      if (/^(none|no|-)$/i.test(answer)) {
        config.agents[role].modifyRoots = []
        continue
      }
      config.agents[role].modifyRoots = parseModifyRootsInput(answer)
    }
  } finally {
    rl.close()
  }
}

function printReport(
  title: string,
  targets: Targets,
  files: FileAction[],
  policy: string,
  orphaned: string[] = [],
): void {
  process.stdout.write(`${title} — scope ${targets.scope}\n`)
  process.stdout.write(`  agents dir : ${targets.agentDir}\n`)
  process.stdout.write(`  AGENTS.md  : ${targets.agentsMdPath}\n`)
  process.stdout.write(`  config     : ${targets.configPath}\n\n`)
  for (const f of files) {
    const extra = f.reason ? `  (${f.reason})` : ""
    process.stdout.write(`  ${f.action.padEnd(9)} ${f.fileName}${extra}\n`)
  }
  for (const file of orphaned) {
    process.stdout.write(`  ${"orphaned".padEnd(9)} ${file}  (kept; no fallback configured)\n`)
  }
  process.stdout.write(`  policy: ${policy}\n`)
}

function printNamedActions(label: string, dir: string, files: FileAction[], slash = false): void {
  if (files.length === 0) return
  process.stdout.write(`  ${label}: ${dir}\n`)
  for (const f of files) {
    const extra = f.reason ? `  (${f.reason})` : ""
    const name = slash ? `/${f.fileName.replace(/\.md$/, "")}` : f.fileName
    process.stdout.write(`  ${f.action.padEnd(9)} ${name}${extra}\n`)
  }
}

function printInspectReport(report: ReturnType<typeof inspect>): void {
  process.stdout.write(`Inspect — scope ${report.targets.scope}\n`)
  process.stdout.write(`  agents dir : ${report.targets.agentDir}\n`)
  process.stdout.write(`  commands dir: ${report.targets.commandDir}\n`)
  process.stdout.write(`  AGENTS.md  : ${report.targets.agentsMdPath}\n`)
  process.stdout.write(`  config     : ${report.targets.configPath}\n\n`)
  for (const e of report.entries) {
    process.stdout.write(
      `  ${e.action.padEnd(9)} ${e.fileName}  (exists=${e.exists} owned=${e.owned})\n`,
    )
  }
  for (const file of report.orphaned) {
    process.stdout.write(`  ${"orphaned".padEnd(9)} ${file}  (kept; no fallback configured)\n`)
  }
  printNamedActions("commands dir", report.targets.commandDir, report.commandEntries.map((e) => ({ fileName: e.fileName, action: e.action })), true)
  printNamedActions("skills dir", report.targets.skillDir, report.skillEntries.map((e) => ({ fileName: e.fileName, action: e.action })))
  process.stdout.write(`  policy block present: ${report.policyPresent}\n`)
}

function printFallbackPolicy(config: AgentsConfig): void {
  const p = config.fallbackPolicy
  process.stdout.write(
    `  fallback policy: maxRetries=${p.maxRetries} retryDelaySeconds=${p.retryDelaySeconds} stallTimeoutMinutes=${p.stallTimeoutMinutes}\n`,
  )
  process.stdout.write(`  planner report interval: ${config.agents.planner.reportIntervalMinutes} minutes\n`)
}

async function run(): Promise<number> {
  let args: Args
  try {
    args = parseArgs(process.argv.slice(2))
  } catch (err) {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n\n${usage()}\n`)
    return 2
  }

  if (args.command === "help") {
    process.stdout.write(`${usage()}\n`)
    return 0
  }

  const projectDir = args.dir && args.dir.trim() !== "" ? args.dir : process.cwd()
  const interactive = !args.nonInteractive && process.stdin.isTTY === true
  const globalConfigDir = resolveGlobalConfigDir(process.env)
  const globalAgentDir = path.join(globalConfigDir, "agent")
  const hasProjectMarker =
    fs.existsSync(path.join(projectDir, ".git")) || fs.existsSync(path.join(projectDir, ".opencode"))
  const projectConfig = readConfig(path.join(projectDir, ".opencode", "opencode-agents.json"))
  const globalConfig = readConfig(path.join(globalConfigDir, "opencode-agents.json"))

  // Build the base config and the effective scope. Precedence: an explicit
  // --config, then an existing project config, then (interactive `init` only) a
  // scope prompt, then an explicit --scope, then the global config, then global.
  // A fresh project inherits the global config's model choices.
  let config: AgentsConfig
  let scope: Scope
  if (args.configFile) {
    const loaded = readConfig(args.configFile)
    if (!loaded) {
      process.stderr.write(`error: could not read a valid config from ${args.configFile}\n`)
      return 2
    }
    config = loaded
    scope = args.scope ?? config.scope
  } else if (projectConfig) {
    config = projectConfig
    scope = args.scope ?? "project"
  } else if (interactive && args.command === "init" && args.scope === undefined) {
    scope = await promptScope(projectDir, globalAgentDir, hasProjectMarker ? "project" : "global")
    config = globalConfig ?? defaultConfig(scope)
  } else {
    scope = args.scope ?? globalConfig?.scope ?? "global"
    config = globalConfig ?? defaultConfig(scope)
    if (args.command === "init" && args.scope === undefined && hasProjectMarker) {
      process.stderr.write(
        `note: installing globally; pass --scope project to install into ${path.join(projectDir, ".opencode")}\n`,
      )
    }
  }
  config.scope = scope
  // Persist the shortcut-command and skill choices so a plugin heal honours them.
  if (args.writeCommands === false) config.commands = false
  if (args.writeSkills === false) config.skills = false
  const projectDirOpt = scope === "project" ? { projectDir } : {}
  const targets = resolveTargets({ scope, ...projectDirOpt })

  for (const set of args.sets) {
    try {
      applySet(config, set)
    } catch (err) {
      process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`)
      return 2
    }
  }

  for (const root of args.roots) {
    try {
      applyRoot(config, root)
    } catch (err) {
      process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`)
      return 2
    }
  }

  for (const warning of configWarnings(config)) process.stderr.write(`warning: ${warning}\n`)

  const installOpts: InstallOptions = {
    config,
    ...projectDirOpt,
    force: args.force,
    adopt: args.adopt,
    writePolicy: args.writePolicy,
    writeCommands: args.writeCommands,
    writeSkills: args.writeSkills,
  }

  if (args.command === "uninstall") {
    const report = uninstall({
      ...installOpts,
      removeConfig: !args.keepConfig,
      removeCommands: args.writeCommands,
      removeSkills: args.writeSkills,
    })
    printReport("Uninstall", report.targets, report.files, report.policy)
    printNamedActions("commands dir", report.targets.commandDir, report.commands, true)
    printNamedActions("skills dir", report.targets.skillDir, report.skills)
    process.stdout.write(`  config: ${report.config}\n`)
    return 0
  }

  if (args.command === "inspect") {
    printInspectReport(inspect(installOpts))
    printFallbackPolicy(config)
    return 0
  }

  // init
  if (interactive) {
    await promptModels(config)
    await promptModifyRoots(config)
  }

  const report = install(installOpts)
  // Persist the config only after the install succeeded.
  writeConfig(targets.configPath, config)
  printReport("Install", report.targets, report.files, report.policy, report.orphaned)
  printNamedActions("commands dir", report.targets.commandDir, report.commands, true)
  printNamedActions("skills dir", report.targets.skillDir, report.skills)
  for (const s of report.staleCommands) {
    process.stdout.write(`  ${"orphaned".padEnd(9)} commands/${s}  (kept; no longer shipped)\n`)
  }
  for (const s of report.staleSkills) {
    process.stdout.write(`  ${"orphaned".padEnd(9)} skills/${s}  (kept; no longer shipped)\n`)
  }
  printFallbackPolicy(config)
  process.stdout.write(
    "\nVerify:  opencode-agents inspect   # lists the owned files and policy for this scope\n" +
      "         opencode debug agent designer   # OpenCode V1: shows the applied agent config\n",
  )
  return 0
}

run()
  .then((code) => {
    process.exitCode = code
  })
  .catch((err: unknown) => {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
