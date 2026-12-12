import fs from "node:fs"
import path from "node:path"

import type { Scope } from "./paths"
import { isRecord, nonEmptyString } from "./util"

export const ROLES = ["designer", "qa", "reviewer", "planner", "security"] as const
export type Role = (typeof ROLES)[number]

export const CONFIG_VERSION = 1

export type PermissionEffect = "allow" | "ask" | "deny"

/** Where the fallback twin may run: `subagent` (not selectable, still launchable) or `all`. */
export type TwinMode = "subagent" | "all"

/** Extra permission rules appended to an agent's template; last match wins. */
export interface PermissionRule {
  action: string
  resource: string
  effect: PermissionEffect
}

export interface AgentChoice {
  /** Model for the primary agent, `provider/model` (optional `#variant`). */
  model: string
  /** Model for the fallback twin. Omit (or set empty) for a primary-only agent with no twin. */
  fallback?: string
  /** Project/user rules rendered into the template's override slot (never overwritten by upgrades). */
  permissions: PermissionRule[]
  /**
   * Project-relative directories this agent may edit without approval, rendered
   * as `edit` allow rules. `.` allows the whole project. Empty by default
   * (edits then fall through to the template's `edit` gate).
   */
  modifyRoots: string[]
  /** Mode for the fallback twin. Default `subagent`: excluded from the agent selector, still launchable. */
  twinMode: TwinMode
  /** Hide the fallback twin from listings (`hidden: true`). Default false. */
  twinHidden: boolean
  /**
   * Max minutes a planner quiet wait (`WAIT`) may run before its watchdog
   * cuts it for a progress report, rendered into the planner templates
   * (`{{REPORT_INTERVAL}}`). Only the planner uses it today. Default 60,
   * clamped to 1..480.
   */
  reportIntervalMinutes: number
}

export interface AgentsConfig {
  version: number
  scope: Scope
  agents: Record<Role, AgentChoice>
  /** Retry guidance for the model fallback, rendered into the AGENTS.md policy block. */
  fallbackPolicy: FallbackPolicy
  /**
   * Whether the shortcut commands are installed (default true). Persisted so
   * a plugin heal honours a CLI `--no-commands` install instead of
   * reinstalling them on every server start.
   */
  commands?: boolean
  /**
   * Whether the on-demand skills are installed (default true). Persisted so
   * a plugin heal honours a CLI `--no-skills` install.
   */
  skills?: boolean
}

/**
 * Knobs for the fallback retry, applied by the *orchestrator* between subagent
 * launches (this plugin has no runtime hook into provider errors — the policy
 * text is the enforcement). Global, not per-role.
 */
export interface FallbackPolicy {
  /**
   * Twin re-launches per task after a provider error. `1` (default) matches the
   * documented one-hop contract; `0` disables the fallback entirely.
   */
  maxRetries: number
  /**
   * Cool-down in seconds before launching the twin. Rendered as applying to
   * rate-limit errors only: quota/balance errors fall back immediately, since
   * no sane delay outlasts a quota window and a drained balance never heals.
   */
  retryDelaySeconds: number
  /**
   * Treat a subagent producing no output for this many minutes as failed by
   * timeout and apply the fallback. `0` disables stall detection.
   */
  stallTimeoutMinutes: number
}

/** `1` retry, a 30s rate-limit cool-down, a 10-minute stall timeout. */
export function defaultFallbackPolicy(): FallbackPolicy {
  return { maxRetries: 1, retryDelaySeconds: 30, stallTimeoutMinutes: 10 }
}

const PERMISSION_EFFECTS = new Set<PermissionEffect>(["allow", "ask", "deny"])

/**
 * Sanity caps for the fallback-policy integers (clamped, not rejected): a
 * deliberate out-of-bounds value is degraded to the cap instead of silently
 * reverting to the default, so intent survives.
 */
const FALLBACK_POLICY_CAPS = { maxRetries: 10, retryDelaySeconds: 3600, stallTimeoutMinutes: 120 } as const

/** Sanity range for the planner's report interval (clamped, not rejected). */
export const REPORT_INTERVAL_DEFAULT = 60
const REPORT_INTERVAL_MIN = 1
const REPORT_INTERVAL_MAX = 480

/**
 * Clamp onto the report-interval range; shared by parseConfig and the CLI's
 * --set so both paths agree. A deliberate out-of-range value keeps its intent
 * (0 means "as frequent as possible" -> 1; huge means "rarely" -> 480).
 */
export function clampReportInterval(value: number): number {
  return Math.min(Math.max(value, REPORT_INTERVAL_MIN), REPORT_INTERVAL_MAX)
}

/** Defensive parse: a non-negative finite integer clamped to the range, else the default. */
function parseReportInterval(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) {
    return REPORT_INTERVAL_DEFAULT
  }
  return clampReportInterval(raw)
}

/** Clamp onto the field's cap; shared by parseFallbackPolicy and the CLI's --set so both paths agree. */
export function clampFallbackPolicyField(field: keyof FallbackPolicy, value: number): number {
  return Math.min(value, FALLBACK_POLICY_CAPS[field])
}

/** Defensive parse of one policy integer: finite non-negative integers only, clamped to the field's cap, else the default. */
function parsePolicyInt(raw: unknown, fallback: number, field: keyof FallbackPolicy): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0) return fallback
  return clampFallbackPolicyField(field, raw)
}

/** Absent or malformed section → defaults, so a config predating the section stays valid. */
function parseFallbackPolicy(raw: unknown): FallbackPolicy {
  const defaults = defaultFallbackPolicy()
  if (!isRecord(raw)) return defaults
  return {
    maxRetries: parsePolicyInt(raw.maxRetries, defaults.maxRetries, "maxRetries"),
    retryDelaySeconds: parsePolicyInt(raw.retryDelaySeconds, defaults.retryDelaySeconds, "retryDelaySeconds"),
    stallTimeoutMinutes: parsePolicyInt(raw.stallTimeoutMinutes, defaults.stallTimeoutMinutes, "stallTimeoutMinutes"),
  }
}

/** Defensive parse: keep well-formed rules, drop the rest. */
function parsePermissions(raw: unknown): PermissionRule[] {
  if (!Array.isArray(raw)) return []
  const out: PermissionRule[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const action = nonEmptyString(item.action)
    const resource = typeof item.resource === "string" ? item.resource : undefined
    const effect = item.effect
    if (!action || resource === undefined || typeof effect !== "string") continue
    if (!PERMISSION_EFFECTS.has(effect as PermissionEffect)) continue
    out.push({ action, resource, effect: effect as PermissionEffect })
  }
  return out
}

/** Defensive parse: keep non-empty strings, drop the rest. */
function parseModifyRoots(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const item of raw) {
    const value = nonEmptyString(item)
    if (value) out.push(value)
  }
  return out
}

/** Built-in recommendations, keyed off the primary provider (z.ai) and a different-provider twin. */
export function defaultChoices(): Record<Role, AgentChoice> {
  // A factory, not a shared literal: spreading one object would alias the
  // modifyRoots array across roles, so --add-root on one role would mutate all.
  const shared = () => ({
    twinMode: "subagent" as const,
    twinHidden: false,
    modifyRoots: [] as string[],
    reportIntervalMinutes: REPORT_INTERVAL_DEFAULT,
  })
  return {
    designer: { model: "zai-coding-plan/glm-5.4", fallback: "deepseek/deepseek-v4-pro", permissions: [], ...shared() },
    reviewer: { model: "zai-coding-plan/glm-5.4", fallback: "deepseek/deepseek-v4-pro", permissions: [], ...shared() },
    qa: { model: "zai-coding-plan/glm-5.3-flash", fallback: "deepseek/deepseek-flash", permissions: [], ...shared() },
    // Quota economy: the planner runs on the flash tier like qa; full-tier
    // models burn more quota. Its default write scope is the plans directory
    // (rendered after the template's edit gate).
    planner: {
      model: "zai-coding-plan/glm-5.3-flash",
      fallback: "deepseek/deepseek-flash",
      permissions: [],
      ...shared(),
      modifyRoots: [".opencode/plans"],
    },
    // Security review is reasoning-heavy: full model like designer/reviewer.
    // Read-only: its edit/shell/subagent denies are non-overridable guards.
    security: { model: "zai-coding-plan/glm-5.4", fallback: "deepseek/deepseek-v4-pro", permissions: [], ...shared() },
  }
}

export function defaultConfig(scope: Scope): AgentsConfig {
  return { version: CONFIG_VERSION, scope, agents: defaultChoices(), fallbackPolicy: defaultFallbackPolicy() }
}

export function isRole(v: string): v is Role {
  return (ROLES as readonly string[]).includes(v)
}

/**
 * Structural, defensive parse. Returns null when the shape is unusable.
 * Forward-compatible: a config written before a role existed (the entry is
 * absent) parses with that role filled from defaults, so adding a role never
 * invalidates existing configs; a present but unusable entry (no model) or a
 * config with no role entries at all is rejected.
 */
export function parseConfig(data: unknown): AgentsConfig | null {
  if (!isRecord(data)) return null
  const scope: Scope | null = data.scope === "project" ? "project" : data.scope === "global" ? "global" : null
  if (!scope) return null
  const agentsRaw = isRecord(data.agents) ? data.agents : {}
  const agents = {} as Record<Role, AgentChoice>
  let present = 0
  for (const role of ROLES) {
    if (!isRecord(agentsRaw[role])) continue
    const raw = agentsRaw[role] as Record<string, unknown>
    const model = nonEmptyString(raw.model)
    if (!model) return null
    present++
    const fallback = nonEmptyString(raw.fallback) ?? undefined
    const twinMode: TwinMode = raw.twinMode === "all" ? "all" : "subagent"
    const twinHidden = raw.twinHidden === true
    agents[role] = {
      model,
      fallback,
      permissions: parsePermissions(raw.permissions),
      modifyRoots: parseModifyRoots(raw.modifyRoots),
      twinMode,
      twinHidden,
      reportIntervalMinutes: parseReportInterval(raw.reportIntervalMinutes),
    }
  }
  if (present === 0) return null
  const defaults = defaultChoices()
  for (const role of ROLES) {
    if (agents[role] === undefined) agents[role] = defaults[role]
  }
  const version = typeof data.version === "number" && Number.isFinite(data.version) ? data.version : CONFIG_VERSION
  const config: AgentsConfig = { version, scope, agents, fallbackPolicy: parseFallbackPolicy(data.fallbackPolicy) }
  if (data.commands === false) config.commands = false
  if (data.skills === false) config.skills = false
  return config
}

export function readConfig(configPath: string): AgentsConfig | null {
  try {
    return parseConfig(JSON.parse(fs.readFileSync(configPath, "utf8")))
  } catch {
    return null
  }
}

export function writeConfig(configPath: string, config: AgentsConfig): void {
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`)
}

function providerOf(ref: string): string {
  const i = ref.indexOf("/")
  return i < 0 ? ref : ref.slice(0, i)
}

/**
 * Roles whose templates end in non-overridable edit/shell/subagent deny
 * guards (guards LAST, after the overlay slot): `modifyRoots` can never
 * apply to them, so warn instead of silently ignoring it.
 */
const READ_ONLY_ROLES: ReadonlySet<Role> = new Set<Role>(["designer", "security"])

/**
 * Trailing-guard actions per role: each template ends with a same-action
 * deny rule placed after the overlay slot, so an overlay that tries to
 * loosen one of these actions is shadowed by last-match-wins (a silent
 * no-op the config warns about). qa's `taskset` ask is the ask-shaped
 * special case, handled separately above.
 */
const TRAILING_GUARD_ACTIONS: Record<Role, readonly string[]> = {
  designer: ["edit", "shell", "subagent", "question"],
  qa: ["question"],
  reviewer: ["shell", "question"],
  planner: ["question"],
  security: ["edit", "shell", "subagent", "question"],
}

/**
 * Non-fatal configuration warnings. The fallback twin is only useful when it
 * runs on a different provider than the primary, so flag a twin that does not.
 */
export function configWarnings(config: AgentsConfig): string[] {
  const out: string[] = []
  const hasFallbacks = ROLES.some((role) => config.agents[role].fallback !== undefined)
  const { fallbackPolicy } = config
  if (!hasFallbacks) {
    const defaults = defaultFallbackPolicy()
    const customized =
      fallbackPolicy.maxRetries !== defaults.maxRetries ||
      fallbackPolicy.retryDelaySeconds !== defaults.retryDelaySeconds ||
      fallbackPolicy.stallTimeoutMinutes !== defaults.stallTimeoutMinutes
    if (customized) {
      out.push("fallbackPolicy is set but no role has a fallback model — the policy is ignored until a fallback twin exists")
    }
  } else if (fallbackPolicy.maxRetries === 0) {
    out.push(
      "fallbackPolicy.maxRetries is 0 — the fallback twins are installed but the policy tells the orchestrator to report provider errors without retrying, so the twins will never be used",
    )
  }
  for (const role of ROLES) {
    const choice = config.agents[role]
    for (const root of choice.modifyRoots) {
      if (root.startsWith("/") || root === "~" || root.startsWith("~/")) {
        out.push(
          `${role}: modifyRoots entry "${root}" is absolute or home-anchored — edit permissions match project-relative paths, so this entry will not apply; use a project-relative directory (or "." for the whole project)`,
        )
      }
    }
    if (READ_ONLY_ROLES.has(role) && choice.modifyRoots.length > 0) {
      out.push(
        `${role}: modifyRoots is ignored — ${role} is read-only (its edit/shell/subagent denies are non-overridable guards)`,
      )
    }
    if (role === "qa") {
      for (const rule of choice.permissions) {
        const resource = rule.resource.trim()
        const isTaskset =
          (rule.action === "shell" || rule.action === "bash") &&
          (resource === "taskset" || resource.startsWith("taskset "))
        if (isTaskset && rule.effect !== "ask") {
          out.push(
            `qa: permission rule "${rule.resource}" (${rule.effect}) never applies — the template's tail rule keeps taskset at ask because its command form executes arbitrary programs`,
          )
        }
      }
    }
    // Every role's template ends with a same-action trailing guard; an overlay
    // that tries to loosen one is shadowed by last-match-wins and is a silent
    // no-op. The taskset rule above is the ask-shaped special case.
    for (const rule of choice.permissions) {
      const guarded = TRAILING_GUARD_ACTIONS[role]?.includes(rule.action) ?? false
      if (guarded && rule.effect !== "deny") {
        out.push(
          `${role}: permission rule "${rule.resource}" (${rule.action}/${rule.effect}) never applies — the template's trailing guard keeps ${rule.action} denied for this role`,
        )
      }
    }
    const { model, fallback } = choice
    if (fallback === undefined) {
      if (choice.twinMode !== "subagent" || choice.twinHidden) {
        out.push(`${role}: twinMode/twinHidden are ignored because no fallback model is set`)
      }
      continue
    }
    if (model === fallback) {
      out.push(`${role}: fallback equals model (${model}) — the twin will hit the same limits`)
    } else if (providerOf(model) === providerOf(fallback)) {
      out.push(
        `${role}: model and fallback share provider "${providerOf(model)}" — a provider-wide limit would fail both`,
      )
    }
    if (choice.twinHidden) {
      out.push(
        `${role}: twinHidden is set — OpenCode drops hidden agents from the subagent catalog, breaking the automatic fallback; leave twinHidden false (twinMode: "subagent" already hides the twin from selection)`,
      )
    }
  }
  return out
}
