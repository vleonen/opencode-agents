import fs from "node:fs"
import path from "node:path"

import { COMMAND_TEMPLATES } from "../generated/commands"
import { SKILL_TEMPLATES } from "../generated/skills"
import { ROLES, type AgentsConfig } from "./config"
import { mergePolicyFile, POLICY_BEGIN, stripPolicyFile } from "./docs"
import { MANIFEST_NAME, readManifest, removeManifest, sha256, writeManifest } from "./manifest"
import type { Env, Targets } from "./paths"
import { resolveTargets } from "./paths"
import { renderPolicy, renderTemplates } from "./templates"

export type FileActionKind = "created" | "updated" | "unchanged" | "skipped" | "removed" | "kept" | "orphaned"

export interface FileAction {
  fileName: string
  action: FileActionKind
  reason?: string
}

export interface InstallOptions {
  config: AgentsConfig
  projectDir?: string
  env?: Env
  homedir?: string
  /** Overwrite files we do not own. */
  force?: boolean
  /** Take ownership of an existing unowned file when its content already matches. */
  adopt?: boolean
  /** Merge the AGENTS.md policy block (default true). */
  writePolicy?: boolean
  /** Override the policy text (defaults to the bundled AGENTS.agents.md). */
  policyText?: string
  /** Install the shortcut commands (default true). */
  writeCommands?: boolean
  /** Install the on-demand skills (default true). */
  writeSkills?: boolean
}

export interface InstallReport {
  targets: Targets
  files: FileAction[]
  commands: FileAction[]
  skills: FileAction[]
  /** Manifest command keys whose template is no longer shipped (left in place). */
  staleCommands: string[]
  /** Manifest skill keys whose template is no longer shipped (left in place). */
  staleSkills: string[]
  policy: "created" | "updated" | "unchanged" | "removed" | "noop"
  /** Owned `-fallback.md` twins whose role no longer has a fallback (left in place). */
  orphaned: string[]
}

function orphanedTwins(config: AgentsConfig, agentDir: string): string[] {
  return ROLES.filter((role) => config.agents[role].fallback === undefined)
    .map((role) => `${role}-fallback.md`)
    .filter((file) => fs.existsSync(path.join(agentDir, file)))
}

interface FileDecision {
  action: FileActionKind
  reason?: string
  /** The content to write when the decision writes (created/updated/force). */
  write?: string
  /** The hash to record in the manifest (write decisions and adoption). */
  recordHash?: string
}

/**
 * The one install decision, shared by agent files, command files, and skill files:
 * create when absent; update when owned; adopt an identical unowned file
 * (record ownership without rewriting); overwrite an unowned file only
 * under --force; otherwise skip.
 */
function decideFile(opts: {
  target: string
  content: string
  recordedHash: string | undefined
  force?: boolean
  adopt?: boolean
  ensureDir: () => void
  skipReason: string
}): FileDecision {
  const hash = sha256(opts.content)
  const exists = fs.existsSync(opts.target)
  if (!exists) {
    opts.ensureDir()
    return { action: "created", write: opts.content, recordHash: hash }
  }
  const same = sha256(fs.readFileSync(opts.target, "utf8")) === hash
  if (opts.recordedHash !== undefined) {
    if (same) return { action: "unchanged", recordHash: hash }
    opts.ensureDir()
    return { action: "updated", write: opts.content, recordHash: hash }
  }
  if (same && opts.adopt) return { action: "unchanged", reason: "adopted existing identical file", recordHash: hash }
  if (opts.force) {
    opts.ensureDir()
    return { action: "updated", reason: "overwrote unowned file (--force)", write: opts.content, recordHash: hash }
  }
  return { action: "skipped", reason: opts.skipReason }
}

function resolve(opts: { config: AgentsConfig; projectDir?: string; env?: Env; homedir?: string }): Targets {
  return resolveTargets({
    scope: opts.config.scope,
    ...(opts.projectDir !== undefined ? { projectDir: opts.projectDir } : {}),
    ...(opts.env !== undefined ? { env: opts.env } : {}),
    ...(opts.homedir !== undefined ? { homedir: opts.homedir } : {}),
  })
}

export function install(opts: InstallOptions): InstallReport {
  const targets = resolve(opts)
  const manifest = readManifest(targets.agentDir)
  const rendered = renderTemplates(opts.config)
  const files: FileAction[] = []
  const commands: FileAction[] = []
  const skills: FileAction[] = []
  const skipReason =
    "existing file is not owned by opencode-agents; use --force to overwrite or --adopt to take over an identical file"
  // Create directories lazily, so an all-skipped run leaves no stray directory.
  let dirReady = false
  let commandDirReady = false
  let skillDirReady = false
  const ensureDir = (): void => {
    if (!dirReady) {
      fs.mkdirSync(targets.agentDir, { recursive: true })
      dirReady = true
    }
  }
  const ensureCommandDir = (): void => {
    if (!commandDirReady) {
      fs.mkdirSync(targets.commandDir, { recursive: true })
      commandDirReady = true
    }
  }
  const ensureSkillDir = (relativeDir: string): void => {
    if (!skillDirReady) {
      fs.mkdirSync(targets.skillDir, { recursive: true })
      skillDirReady = true
    }
    fs.mkdirSync(path.join(targets.skillDir, relativeDir), { recursive: true })
  }

  for (const r of rendered) {
    const decision = decideFile({
      target: path.join(targets.agentDir, r.fileName),
      content: r.content,
      recordedHash: manifest.files[r.fileName],
      force: opts.force,
      adopt: opts.adopt,
      ensureDir,
      skipReason,
    })
    if (decision.write !== undefined) {
      fs.writeFileSync(path.join(targets.agentDir, r.fileName), decision.write)
    }
    if (decision.recordHash !== undefined) {
      manifest.files[r.fileName] = decision.recordHash
    }
    files.push({ fileName: r.fileName, action: decision.action, ...(decision.reason ? { reason: decision.reason } : {}) })
  }

  if (opts.writeCommands !== false) {
    const commandHashes = manifest.commands ?? {}
    for (const c of COMMAND_TEMPLATES) {
      const decision = decideFile({
        target: path.join(targets.commandDir, c.fileName),
        content: c.content,
        recordedHash: commandHashes[c.fileName],
        force: opts.force,
        adopt: opts.adopt,
        ensureDir: ensureCommandDir,
        skipReason,
      })
      if (decision.write !== undefined) {
        fs.writeFileSync(path.join(targets.commandDir, c.fileName), decision.write)
      }
      if (decision.recordHash !== undefined) {
        commandHashes[c.fileName] = decision.recordHash
      }
      commands.push({ fileName: c.fileName, action: decision.action, ...(decision.reason ? { reason: decision.reason } : {}) })
    }
    if (Object.keys(commandHashes).length > 0) manifest.commands = commandHashes
    else delete manifest.commands
  }

  if (opts.writeSkills !== false) {
    const skillHashes = manifest.skills ?? {}
    for (const sk of SKILL_TEMPLATES) {
      const target = path.join(targets.skillDir, sk.fileName)
      const decision = decideFile({
        target,
        content: sk.content,
        recordedHash: skillHashes[sk.fileName],
        force: opts.force,
        adopt: opts.adopt,
        ensureDir: () => ensureSkillDir(path.dirname(sk.fileName)),
        skipReason,
      })
      if (decision.write !== undefined) {
        fs.writeFileSync(target, decision.write)
      }
      if (decision.recordHash !== undefined) {
        skillHashes[sk.fileName] = decision.recordHash
      }
      skills.push({ fileName: sk.fileName, action: decision.action, ...(decision.reason ? { reason: decision.reason } : {}) })
    }
    if (Object.keys(skillHashes).length > 0) manifest.skills = skillHashes
    else delete manifest.skills
  }

  const staleCommands = Object.keys(manifest.commands ?? {}).filter(
    (name) => !COMMAND_TEMPLATES.some((c) => c.fileName === name),
  )
  const staleSkills = Object.keys(manifest.skills ?? {}).filter(
    (name) => !SKILL_TEMPLATES.some((sk) => sk.fileName === name),
  )

  writeManifest(targets.agentDir, manifest)

  let policy: InstallReport["policy"] = "noop"
  if (opts.writePolicy !== false) {
    const text = opts.policyText ?? renderPolicy(opts.config)
    if (text.trim() === "") {
      // No role has a fallback: remove any previously written policy block.
      policy = stripPolicyFile(targets.agentsMdPath) ? "removed" : "noop"
    } else {
      policy = mergePolicyFile(targets.agentsMdPath, text)
    }
  }

  return {
    targets,
    files,
    commands,
    skills,
    staleCommands,
    staleSkills,
    policy,
    orphaned: orphanedTwins(opts.config, targets.agentDir),
  }
}

export interface UninstallOptions {
  config: AgentsConfig
  projectDir?: string
  env?: Env
  homedir?: string
  /** Remove the AGENTS.md policy block (default true). */
  removePolicy?: boolean
  /** Remove the opencode-agents.json config (default true). */
  removeConfig?: boolean
  /** Remove the installed shortcut commands (default true). */
  removeCommands?: boolean
  /** Remove the installed on-demand skills (default true). */
  removeSkills?: boolean
}

export interface UninstallReport {
  targets: Targets
  files: FileAction[]
  commands: FileAction[]
  skills: FileAction[]
  policy: "removed" | "noop"
  config: "removed" | "kept" | "absent"
}

/** Remove a directory and its now-empty parents, stopping at commandsDir (inclusive). */
function pruneEmptyDirs(dir: string, stopAt: string): void {
  let current = dir
  while (current === stopAt || current.startsWith(stopAt + path.sep)) {
    try {
      fs.rmdirSync(current)
    } catch {
      return // not empty (or already gone) — stop here
    }
    if (current === stopAt) return
    current = path.dirname(current)
  }
}

export function uninstall(opts: UninstallOptions): UninstallReport {
  const targets = resolve(opts)
  const manifest = readManifest(targets.agentDir)
  const files: FileAction[] = []
  const commands: FileAction[] = []
  const skills: FileAction[] = []

  for (const [fileName, recordedHash] of Object.entries(manifest.files)) {
    const target = path.join(targets.agentDir, fileName)
    if (!fs.existsSync(target)) {
      files.push({ fileName, action: "kept", reason: "already absent" })
      continue
    }
    if (sha256(fs.readFileSync(target, "utf8")) === recordedHash) {
      fs.rmSync(target)
      files.push({ fileName, action: "removed" })
    } else {
      files.push({ fileName, action: "kept", reason: "modified since install" })
    }
  }
  if (opts.removeCommands !== false) {
    for (const [name, recordedHash] of Object.entries(manifest.commands ?? {})) {
      const target = path.join(targets.commandDir, name)
      if (!fs.existsSync(target)) {
        commands.push({ fileName: name, action: "kept", reason: "already absent" })
        continue
      }
      if (sha256(fs.readFileSync(target, "utf8")) === recordedHash) {
        fs.rmSync(target)
        commands.push({ fileName: name, action: "removed" })
      } else {
        commands.push({ fileName: name, action: "kept", reason: "modified since install" })
      }
      pruneEmptyDirs(path.dirname(target), targets.commandDir)
    }
    try {
      fs.rmdirSync(targets.commandDir)
    } catch {
      /* still has (unowned) content — leave it */
    }
  }

  if (opts.removeSkills !== false) {
    for (const [name, recordedHash] of Object.entries(manifest.skills ?? {})) {
      const target = path.join(targets.skillDir, name)
      if (!fs.existsSync(target)) {
        skills.push({ fileName: name, action: "kept", reason: "already absent" })
        continue
      }
      if (sha256(fs.readFileSync(target, "utf8")) === recordedHash) {
        fs.rmSync(target)
        skills.push({ fileName: name, action: "removed" })
      } else {
        skills.push({ fileName: name, action: "kept", reason: "modified since install" })
      }
      pruneEmptyDirs(path.dirname(target), targets.skillDir)
    }
    try {
      fs.rmdirSync(targets.skillDir)
    } catch {
      /* still has (unowned) content — leave it */
    }
  }
  removeManifest(targets.agentDir)

  const policy = opts.removePolicy !== false && stripPolicyFile(targets.agentsMdPath) ? "removed" : "noop"

  let config: UninstallReport["config"] = "absent"
  if (fs.existsSync(targets.configPath)) {
    if (opts.removeConfig === false) {
      config = "kept"
    } else {
      fs.rmSync(targets.configPath)
      config = "removed"
    }
  }

  return { targets, files, commands, skills, policy, config }
}

export interface InspectEntry {
  fileName: string
  target: string
  exists: boolean
  owned: boolean
  action: FileActionKind
}

export interface InspectReport {
  targets: Targets
  entries: InspectEntry[]
  commandEntries: InspectEntry[]
  skillEntries: InspectEntry[]
  manifestPresent: boolean
  policyPresent: boolean
  /** Owned `-fallback.md` twins whose role no longer has a fallback (left in place). */
  orphaned: string[]
}

/** Dry run: report what install would do without touching the filesystem. */
export function inspect(opts: InstallOptions): InspectReport {
  const targets = resolve(opts)
  const manifest = readManifest(targets.agentDir)
  const rendered = renderTemplates(opts.config)

  const decide = (target: string, content: string, recordedHash: string | undefined): FileActionKind => {
    const exists = fs.existsSync(target)
    const owned = recordedHash !== undefined
    const same = exists && sha256(fs.readFileSync(target, "utf8")) === sha256(content)
    if (!exists) return "created"
    if (owned) return same ? "unchanged" : "updated"
    if (same && opts.adopt) return "unchanged"
    if (opts.force) return "updated"
    return "skipped"
  }

  const entries: InspectEntry[] = rendered.map((r) => {
    const target = path.join(targets.agentDir, r.fileName)
    return {
      fileName: r.fileName,
      target,
      exists: fs.existsSync(target),
      owned: manifest.files[r.fileName] !== undefined,
      action: decide(target, r.content, manifest.files[r.fileName]),
    }
  })

  const commandEntries: InspectEntry[] =
    opts.writeCommands === false
      ? []
      : COMMAND_TEMPLATES.map((c) => {
          const target = path.join(targets.commandDir, c.fileName)
          return {
            fileName: c.fileName,
            target,
            exists: fs.existsSync(target),
            owned: (manifest.commands ?? {})[c.fileName] !== undefined,
            action: decide(target, c.content, (manifest.commands ?? {})[c.fileName]),
          }
        })

  const skillEntries: InspectEntry[] =
    opts.writeSkills === false
      ? []
      : SKILL_TEMPLATES.map((sk) => {
          const target = path.join(targets.skillDir, sk.fileName)
          return {
            fileName: sk.fileName,
            target,
            exists: fs.existsSync(target),
            owned: (manifest.skills ?? {})[sk.fileName] !== undefined,
            action: decide(target, sk.content, (manifest.skills ?? {})[sk.fileName]),
          }
        })

  const policyPresent =
    fs.existsSync(targets.agentsMdPath) && fs.readFileSync(targets.agentsMdPath, "utf8").includes(POLICY_BEGIN)

  return {
    targets,
    entries,
    commandEntries,
    skillEntries,
    manifestPresent: fs.existsSync(path.join(targets.agentDir, MANIFEST_NAME)),
    policyPresent,
    orphaned: orphanedTwins(opts.config, targets.agentDir),
  }
}
