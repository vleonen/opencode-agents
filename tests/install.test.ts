import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { COMMAND_TEMPLATES } from "../src/generated/commands"
import { defaultConfig, writeConfig } from "../src/core/config"
import { POLICY_BEGIN } from "../src/core/docs"
import { install, inspect, uninstall } from "../src/core/install"
import { sha256 } from "../src/core/manifest"
import { resolveTargets } from "../src/core/paths"
import { renderTemplates } from "../src/core/templates"

const FILES = [
  "designer.md",
  "designer-fallback.md",
  "planner.md",
  "planner-fallback.md",
  "qa.md",
  "qa-fallback.md",
  "reviewer.md",
  "reviewer-fallback.md",
  "security.md",
  "security-fallback.md",
]

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "opencode-agents-inst-"))
}

function globalEnv(): { env: { OPENCODE_CONFIG_DIR: string } } {
  return { env: { OPENCODE_CONFIG_DIR: tmp() } }
}

describe("install", () => {
  it("installs all agents, the policy block, and a manifest", () => {
    const { env } = globalEnv()
    const report = install({ config: defaultConfig("global"), env })
    expect(report.files).toHaveLength(10)
    expect(report.files.every((f) => f.action === "created")).toBe(true)
    expect(report.policy).toBe("created")

    const t = resolveTargets({ scope: "global", env })
    for (const name of FILES) expect(fs.existsSync(path.join(t.agentDir, name))).toBe(true)
    expect(fs.readFileSync(t.agentsMdPath, "utf8")).toContain(POLICY_BEGIN)
    expect(fs.existsSync(path.join(t.agentDir, ".opencode-agents.manifest.json"))).toBe(true)
  })

  it("is idempotent on re-run", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const second = install({ config, env })
    expect(second.files.every((f) => f.action === "unchanged")).toBe(true)
    expect(second.commands.every((c) => c.action === "unchanged")).toBe(true)
    expect(second.policy).toBe("unchanged")
  })

  it("installs the eight shortcut commands and the manifest commands section", () => {
    const { env } = globalEnv()
    const report = install({ config: defaultConfig("global"), env })
    expect(report.commands.map((c) => c.fileName).sort()).toEqual([
      "oa.md",
      "pask.md",
      "pmatrix.md",
      "ppause.md",
      "presume.md",
      "pstatus.md",
      "psteer.md",
      "pstop.md",
    ])
    expect(report.commands.every((c) => c.action === "created")).toBe(true)

    const t = resolveTargets({ scope: "global", env })
    const manifest = JSON.parse(
      fs.readFileSync(path.join(t.agentDir, ".opencode-agents.manifest.json"), "utf8"),
    ) as { commands?: Record<string, string> }
    expect(Object.keys(manifest.commands ?? {}).sort()).toEqual(report.commands.map((c) => c.fileName).sort())
    expect(fs.existsSync(path.join(t.commandDir, "pstatus.md"))).toBe(true)
    expect(fs.readFileSync(path.join(t.commandDir, "pstatus.md"), "utf8")).toContain("never wakes the planner")
  })

  it("skips installing commands with writeCommands: false", () => {
    const { env } = globalEnv()
    const report = install({ config: defaultConfig("global"), env, writeCommands: false })
    expect(report.commands).toHaveLength(0)
    const t = resolveTargets({ scope: "global", env })
    expect(fs.existsSync(t.commandDir)).toBe(false)
    const manifest = JSON.parse(
      fs.readFileSync(path.join(t.agentDir, ".opencode-agents.manifest.json"), "utf8"),
    ) as { commands?: Record<string, string> }
    expect(manifest.commands).toBeUndefined()
  })

  it("treats commands like agents for ownership: skip, force, adopt", () => {
    const { env } = globalEnv()
    const t = resolveTargets({ scope: "global", env })
    fs.mkdirSync(t.commandDir, { recursive: true })
    fs.writeFileSync(path.join(t.commandDir, "pstatus.md"), "custom\n")

    const config = defaultConfig("global")
    const skipped = install({ config, env })
    expect(skipped.commands.find((c) => c.fileName === "pstatus.md")?.action).toBe("skipped")
    expect(fs.readFileSync(path.join(t.commandDir, "pstatus.md"), "utf8")).toBe("custom\n")

    const forced = install({ config, env, force: true })
    expect(forced.commands.find((c) => c.fileName === "pstatus.md")?.action).toBe("updated")
    expect(fs.readFileSync(path.join(t.commandDir, "pstatus.md"), "utf8")).not.toBe("custom\n")

    // adopt: an identical unowned command is taken over on the next run
    fs.rmSync(path.join(t.agentDir, ".opencode-agents.manifest.json"))
    const rendered = COMMAND_TEMPLATES.find((c) => c.fileName === "pstatus.md")
    expect(rendered).toBeDefined()
    fs.writeFileSync(path.join(t.commandDir, "pstatus.md"), rendered?.content ?? "")
    const adopted = install({ config, env, adopt: true })
    const pstatus = adopted.commands.find((c) => c.fileName === "pstatus.md")
    expect(pstatus?.action).toBe("unchanged")
    expect(pstatus?.reason).toContain("adopted")
    // Adoption records ownership in the manifest without rewriting the file.
    const manifest = JSON.parse(
      fs.readFileSync(path.join(t.agentDir, ".opencode-agents.manifest.json"), "utf8"),
    ) as { commands?: Record<string, string> }
    expect(manifest.commands?.["pstatus.md"]).toBeDefined()
  })

  it("updates owned commands when the template changes", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    fs.writeFileSync(path.join(t.commandDir, "pstatus.md"), "stale\n")
    const report = install({ config, env })
    expect(report.commands.find((c) => c.fileName === "pstatus.md")?.action).toBe("updated")
    expect(fs.readFileSync(path.join(t.commandDir, "pstatus.md"), "utf8")).toContain("never wakes the planner")
  })

  it("updates owned files when the model changes", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    config.agents.designer.model = "zai-coding-plan/glm-5.2"
    const report = install({ config, env })
    expect(report.files.find((f) => f.fileName === "designer.md")?.action).toBe("updated")
    const t = resolveTargets({ scope: "global", env })
    expect(fs.readFileSync(path.join(t.agentDir, "designer.md"), "utf8")).toContain("model: zai-coding-plan/glm-5.2")
    expect(report.files.find((f) => f.fileName === "qa.md")?.action).toBe("unchanged")
  })

  it("skips unowned files and overwrites them only with --force", () => {
    const { env } = globalEnv()
    const t = resolveTargets({ scope: "global", env })
    fs.mkdirSync(t.agentDir, { recursive: true })
    fs.writeFileSync(path.join(t.agentDir, "designer.md"), "custom\n")

    const config = defaultConfig("global")
    const skipped = install({ config, env })
    expect(skipped.files.find((f) => f.fileName === "designer.md")?.action).toBe("skipped")
    expect(fs.readFileSync(path.join(t.agentDir, "designer.md"), "utf8")).toBe("custom\n")

    const forced = install({ config, env, force: true })
    expect(forced.files.find((f) => f.fileName === "designer.md")?.action).toBe("updated")
  })

  it("adopts an identical unowned file, then manages it", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    const t = resolveTargets({ scope: "global", env })
    fs.mkdirSync(t.agentDir, { recursive: true })
    const rendered = renderTemplates(config).find((r) => r.fileName === "designer.md")
    expect(rendered).toBeDefined()
    fs.writeFileSync(path.join(t.agentDir, "designer.md"), rendered?.content ?? "")

    const report = install({ config, env, adopt: true })
    expect(report.files.find((f) => f.fileName === "designer.md")?.action).toBe("unchanged")

    config.agents.designer.model = "zai-coding-plan/glm-5.2"
    const next = install({ config, env })
    expect(next.files.find((f) => f.fileName === "designer.md")?.action).toBe("updated")
  })

  it("creates nine files for a primary-only role", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    config.agents.qa.fallback = undefined
    const report = install({ config, env })
    expect(report.files).toHaveLength(9)
    const t = resolveTargets({ scope: "global", env })
    expect(fs.existsSync(path.join(t.agentDir, "qa-fallback.md"))).toBe(false)
  })

  it("orphans a twin when its fallback is cleared and drops it from the policy", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })

    config.agents.qa.fallback = undefined
    const report = install({ config, env })

    // The twin file stays on disk, is reported orphaned, and is not rewritten.
    expect(report.orphaned).toContain("qa-fallback.md")
    expect(fs.existsSync(path.join(t.agentDir, "qa-fallback.md"))).toBe(true)
    expect(report.files.some((f) => f.fileName === "qa-fallback.md")).toBe(false)

    // The policy no longer references the removed twin, but the roles section stays.
    const agentsMd = fs.readFileSync(t.agentsMdPath, "utf8")
    expect(agentsMd).toContain("## Agent roles")
    expect(agentsMd).not.toContain("qa-fallback")
    expect(agentsMd).toContain("designer-fallback")
  })
})

describe("uninstall", () => {
  it("removes owned files and the policy, keeps edited files", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    writeConfig(t.configPath, config)
    fs.appendFileSync(path.join(t.agentDir, "designer.md"), "\n# user edit\n")

    const report = uninstall({ config, env })
    expect(report.files.find((f) => f.fileName === "designer.md")?.action).toBe("kept")
    expect(report.files.find((f) => f.fileName === "qa.md")?.action).toBe("removed")
    expect(fs.existsSync(path.join(t.agentDir, "designer.md"))).toBe(true)
    expect(fs.existsSync(path.join(t.agentDir, "qa.md"))).toBe(false)
    expect(report.policy).toBe("removed")
    expect(fs.existsSync(path.join(t.agentDir, ".opencode-agents.manifest.json"))).toBe(false)
    expect(report.config).toBe("removed")
  })

  it("installs the two on-demand skills, records them, and drains the skills dir", () => {
    const { env } = globalEnv()
    const report = install({ config: defaultConfig("global"), env })
    expect(report.skills.map((sk) => sk.fileName).sort()).toEqual([
      "planner-parent/SKILL.md",
      "security-audit/SKILL.md",
    ])
    expect(report.skills.every((sk) => sk.action === "created")).toBe(true)

    const t = resolveTargets({ scope: "global", env })
    expect(fs.readFileSync(path.join(t.skillDir, "planner-parent", "SKILL.md"), "utf8")).toContain(
      "opencode/autoinvoke: false",
    )
    const manifest = JSON.parse(
      fs.readFileSync(path.join(t.agentDir, ".opencode-agents.manifest.json"), "utf8"),
    ) as { skills?: Record<string, string> }
    expect(Object.keys(manifest.skills ?? {}).sort()).toEqual([
      "planner-parent/SKILL.md",
      "security-audit/SKILL.md",
    ])

    const uninstalled = uninstall({ config: defaultConfig("global"), env })
    expect(uninstalled.skills.every((sk) => sk.action === "removed")).toBe(true)
    expect(fs.existsSync(t.skillDir)).toBe(false)
  })

  it("honors writeSkills: false and staleSkills reporting", () => {
    const { env } = globalEnv()
    const report = install({ config: defaultConfig("global"), env, writeSkills: false })
    expect(report.skills).toHaveLength(0)
    const t = resolveTargets({ scope: "global", env })
    expect(fs.existsSync(t.skillDir)).toBe(false)

    install({ config: defaultConfig("global"), env })
    const manifestPath = path.join(t.agentDir, ".opencode-agents.manifest.json")
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      skills?: Record<string, string>
    }
    manifest.skills = { ...manifest.skills, "legacy/SKILL.md": "abc" }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    const again = install({ config: defaultConfig("global"), env })
    expect(again.staleSkills).toEqual(["legacy/SKILL.md"])
  })

  it("removes owned commands, prunes the commands dir, and keeps edited ones", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    writeConfig(t.configPath, config)
    fs.writeFileSync(path.join(t.commandDir, "pstatus.md"), "custom\n")
    fs.mkdirSync(path.join(t.commandDir, "planner"), { recursive: true })
    fs.writeFileSync(path.join(t.commandDir, "planner", "extra.md"), "unowned\n")

    const report = uninstall({ config, env })
    expect(report.commands.find((c) => c.fileName === "pstatus.md")?.action).toBe("kept")
    expect(report.commands.find((c) => c.fileName === "ppause.md")?.action).toBe("removed")
    // Edited file survives; unowned file in a nested dir survives; pruned dirs stay.
    expect(fs.existsSync(path.join(t.commandDir, "pstatus.md"))).toBe(true)
    expect(fs.existsSync(path.join(t.commandDir, "planner", "extra.md"))).toBe(true)
    expect(fs.existsSync(path.join(t.commandDir, "ppause.md"))).toBe(false)

    // A second uninstall (no commands recorded anymore) removes nothing more.
    const second = uninstall({ config, env })
    expect(second.commands).toHaveLength(0)
    expect(fs.existsSync(t.commandDir)).toBe(true)
  })

  it("removes the whole commands dir when nothing unowned remains", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    uninstall({ config, env })
    expect(fs.existsSync(t.commandDir)).toBe(false)
  })

  it("prunes nested command dirs only when they drain", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    // Hand-record a nested owned command, as a future shipped set might.
    const manifestPath = path.join(t.agentDir, ".opencode-agents.manifest.json")
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      commands?: Record<string, string>
    }
    manifest.commands = { ...manifest.commands, "planner/deep.md": "not-the-real-hash" }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    fs.mkdirSync(path.join(t.commandDir, "planner"), { recursive: true })
    fs.writeFileSync(path.join(t.commandDir, "planner", "deep.md"), "nested\n")

    const report = uninstall({ config, env })
    // The hash does not match what we wrote -> kept, and the dir survives with it.
    expect(report.commands.find((c) => c.fileName === "planner/deep.md")?.action).toBe("kept")
    expect(fs.existsSync(path.join(t.commandDir, "planner", "deep.md"))).toBe(true)
    expect(fs.existsSync(t.commandDir)).toBe(true)

    // Once the file matches the recorded hash, the next uninstall prunes the chain.
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ version: 1, files: {}, commands: { "planner/deep.md": sha256("nested\n") } }, null, 2),
    )
    uninstall({ config, env })
    expect(fs.existsSync(path.join(t.commandDir, "planner", "deep.md"))).toBe(false)
    expect(fs.existsSync(t.commandDir)).toBe(false)
  })

  it("removes owned skills and drains the skills dir on uninstall", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    writeConfig(t.configPath, config)
    fs.mkdirSync(path.join(t.skillDir, "planner-parent"), { recursive: true })
    fs.writeFileSync(path.join(t.skillDir, "planner-parent", "user.md"), "unowned\n")

    const report = uninstall({ config, env })
    expect(report.skills.find((sk) => sk.fileName === "planner-parent/SKILL.md")?.action).toBe("removed")
    expect(report.skills.find((sk) => sk.fileName === "security-audit/SKILL.md")?.action).toBe("removed")
    // The unowned file keeps its directory alive; the drain stops there.
    expect(fs.existsSync(path.join(t.skillDir, "planner-parent", "user.md"))).toBe(true)
    expect(fs.existsSync(path.join(t.skillDir, "security-audit"))).toBe(false)

    const second = uninstall({ config, env })
    expect(second.skills).toHaveLength(0)
  })

  it("keeps the skills on uninstall with removeSkills: false", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    const report = uninstall({ config, env, removeSkills: false })
    expect(report.skills).toHaveLength(0)
    expect(fs.existsSync(path.join(t.skillDir, "pstatus.md").replace("pstatus.md", "planner-parent/SKILL.md"))).toBe(true)
  })

  it("keeps the commands on uninstall with removeCommands: false", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    const report = uninstall({ config, env, removeCommands: false })
    expect(report.commands).toHaveLength(0)
    expect(fs.existsSync(path.join(t.commandDir, "pstatus.md"))).toBe(true)
  })

  it("keeps the config on uninstall with removeConfig: false", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    install({ config, env })
    const t = resolveTargets({ scope: "global", env })
    writeConfig(t.configPath, config)
    const report = uninstall({ config, env, removeConfig: false })
    expect(report.config).toBe("kept")
    expect(fs.existsSync(t.configPath)).toBe(true)
  })
})

describe("inspect", () => {
  it("reports planned actions without writing", () => {
    const { env } = globalEnv()
    const config = defaultConfig("global")
    const t = resolveTargets({ scope: "global", env })

    const before = inspect({ config, env })
    expect(before.entries.every((e) => e.action === "created")).toBe(true)
    expect(fs.existsSync(t.agentDir)).toBe(false)

    install({ config, env })
    const after = inspect({ config, env })
    expect(after.entries.every((e) => e.action === "unchanged")).toBe(true)
    expect(after.commandEntries.every((c) => c.action === "unchanged")).toBe(true)
    expect(after.commandEntries).toHaveLength(8)
    expect(after.policyPresent).toBe(true)

    // writeCommands: false hides the command entries and writes nothing.
    const noCommands = inspect({ config, env, writeCommands: false })
    expect(noCommands.commandEntries).toHaveLength(0)
  })
})
