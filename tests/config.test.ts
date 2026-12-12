import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import {
  CONFIG_VERSION,
  configWarnings,
  defaultChoices,
  defaultConfig,
  defaultFallbackPolicy,
  parseConfig,
  readConfig,
  writeConfig,
} from "../src/core/config"

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "opencode-agents-cfg-"))
}

describe("config", () => {
  it("builds sane defaults", () => {
    const c = defaultConfig("global")
    expect(c.version).toBe(CONFIG_VERSION)
    expect(c.scope).toBe("global")
    expect(c.agents.designer.model).toBe("zai-coding-plan/glm-5.4")
    expect(c.agents.reviewer.model).toBe("zai-coding-plan/glm-5.4")
    expect(Object.keys(c.agents).sort()).toEqual(["designer", "planner", "qa", "reviewer", "security"])
    expect(c.agents.planner.model).toBe("zai-coding-plan/glm-5.3-flash")
    expect(c.agents.planner.fallback).toBe("deepseek/deepseek-flash")
    expect(c.agents.planner.modifyRoots).toEqual([".opencode/plans"])
    expect(c.agents.planner.twinMode).toBe("subagent")
    expect(c.agents.planner.twinHidden).toBe(false)
    expect(c.agents.security.model).toBe("zai-coding-plan/glm-5.4")
    expect(c.agents.security.fallback).toBe("deepseek/deepseek-v4-pro")
    expect(c.agents.security.modifyRoots).toEqual([])
    expect(c.agents.security.twinMode).toBe("subagent")
    expect(c.agents.security.twinHidden).toBe(false)
  })

  it("fills absent roles from defaults (a config predating a role stays valid)", () => {
    const c = parseConfig({
      scope: "global",
      agents: {
        designer: { model: "myorg/designer", fallback: "other/twin" },
        reviewer: { model: "myorg/reviewer" },
        qa: { model: "myorg/qa", fallback: "other/qa-twin", modifyRoots: ["src"] },
      },
    })
    expect(c).not.toBeNull()
    // The user's own choices survive verbatim.
    expect(c?.agents.designer.model).toBe("myorg/designer")
    expect(c?.agents.designer.fallback).toBe("other/twin")
    expect(c?.agents.qa.modifyRoots).toEqual(["src"])
    // The roles the config predates are filled from defaults, not rejected.
    expect(c?.agents.planner).toEqual(defaultChoices().planner)
    expect(c?.agents.security).toEqual(defaultChoices().security)
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })

  it("rejects a config with no recognizable role entries", () => {
    expect(parseConfig({ scope: "global", agents: { unknown: { model: "a/b" } } })).toBeNull()
    expect(parseConfig({ scope: "global", agents: {} })).toBeNull()
  })

  it("round-trips through parseConfig", () => {
    const c = defaultConfig("project")
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })

  it("rejects malformed shapes", () => {
    expect(parseConfig(null)).toBeNull()
    expect(parseConfig({})).toBeNull()
    expect(parseConfig({ scope: "global" })).toBeNull()
    expect(parseConfig({ scope: "nope", agents: {} })).toBeNull()
    expect(
      parseConfig({
        scope: "global",
        agents: {
          designer: { model: "a/b", fallback: "c/d" },
          qa: { fallback: "c/d" },
          reviewer: { model: "a/b", fallback: "c/d" },
          planner: { model: "a/b", fallback: "c/d" },
        },
      }),
    ).toBeNull()
  })

  it("supports a primary-only agent (missing/empty fallback)", () => {
    const c = parseConfig({
      scope: "global",
      agents: {
        designer: { model: "a/b" },
        reviewer: { model: "a/b", fallback: "" },
        qa: { model: "a/b", fallback: "c/d" },
      },
    })
    expect(c).not.toBeNull()
    expect(c?.agents.designer.fallback).toBeUndefined()
    expect(c?.agents.reviewer.fallback).toBeUndefined()
    expect(c?.agents.qa.fallback).toBe("c/d")
  })

  it("warns when twin knobs are set without a fallback", () => {
    const c = defaultConfig("global")
    c.agents.qa.fallback = undefined
    c.agents.qa.twinHidden = true
    expect(configWarnings(c).some((w) => w.includes("ignored because no fallback"))).toBe(true)
  })

  it("parses and preserves permission overlays, dropping malformed rules", () => {
    const c = parseConfig({
      scope: "project",
      agents: {
        designer: { model: "a/b", fallback: "c/d" },
        reviewer: { model: "a/b", fallback: "c/d" },
        qa: {
          model: "a/b",
          fallback: "c/d",
          permissions: [
            { action: "shell", resource: "vm/vm-ssh.sh *", effect: "allow" },
            { action: "shell", resource: "x", effect: "nope" },
            { action: "", resource: "y", effect: "ask" },
            "not-an-object",
          ],
        },
      },
    })
    expect(c?.agents.qa.permissions).toEqual([{ action: "shell", resource: "vm/vm-ssh.sh *", effect: "allow" }])
    expect(c?.agents.designer.permissions).toEqual([])
  })

  it("parses and preserves modifyRoots, dropping malformed entries", () => {
    const c = parseConfig({
      scope: "project",
      agents: {
        designer: { model: "a/b", fallback: "c/d" },
        reviewer: { model: "a/b", fallback: "c/d" },
        qa: { model: "a/b", fallback: "c/d", modifyRoots: ["src", "", "  ", 5, "./tests/"] },
      },
    })
    expect(c?.agents.qa.modifyRoots).toEqual(["src", "./tests/"])
    expect(c?.agents.designer.modifyRoots).toEqual([])
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })

  it("warns that modifyRoots is ignored on the read-only roles (designer, security)", () => {
    const c = defaultConfig("global")
    c.agents.designer.modifyRoots = ["."]
    c.agents.security.modifyRoots = ["."]
    const warnings = configWarnings(c)
    expect(warnings.some((w) => w.startsWith("designer:") && w.includes("read-only"))).toBe(true)
    expect(warnings.some((w) => w.startsWith("security:") && w.includes("read-only"))).toBe(true)
  })

  it("warns when a modifyRoots entry is absolute or home-anchored", () => {
    const c = defaultConfig("global")
    c.agents.qa.modifyRoots = ["/home/x/proj", "~/dev", "src"]
    const warnings = configWarnings(c)
    expect(warnings.some((w) => w.includes('"/home/x/proj"'))).toBe(true)
    expect(warnings.some((w) => w.includes('"~/dev"'))).toBe(true)
    expect(warnings.some((w) => w.includes('"src"'))).toBe(false)
  })

  it("does not share the modifyRoots array across roles", () => {
    const c = defaultConfig("global")
    c.agents.qa.modifyRoots.push("src")
    expect(c.agents.designer.modifyRoots).toEqual([])
    expect(c.agents.reviewer.modifyRoots).toEqual([])
    expect(c.agents.security.modifyRoots).toEqual([])
    expect(c.agents.planner.modifyRoots).toEqual([".opencode/plans"])
  })

  it("defaults twin visibility to subagent-only and visible", () => {
    const c = defaultConfig("global")
    expect(c.agents.qa.twinMode).toBe("subagent")
    expect(c.agents.qa.twinHidden).toBe(false)
  })

  it("parses twinMode and twinHidden, defaulting unknown modes", () => {
    const c = parseConfig({
      scope: "project",
      agents: {
        designer: { model: "a/b", fallback: "c/d", twinMode: "all", twinHidden: true },
        reviewer: { model: "a/b", fallback: "c/d", twinMode: "nonsense" },
        qa: { model: "a/b", fallback: "c/d" },
      },
    })
    expect(c?.agents.designer.twinMode).toBe("all")
    expect(c?.agents.designer.twinHidden).toBe(true)
    expect(c?.agents.reviewer.twinMode).toBe("subagent")
    expect(c?.agents.qa.twinHidden).toBe(false)
  })

  it("warns when a twin is hidden", () => {
    const c = defaultConfig("global")
    c.agents.qa.twinHidden = true
    expect(configWarnings(c).some((w) => w.includes("twinHidden"))).toBe(true)
  })

  it("warns when a qa overlay tries to widen taskset", () => {
    const c = defaultConfig("global")
    c.agents.qa.permissions = [{ action: "shell", resource: "taskset *", effect: "allow" }]
    expect(configWarnings(c).some((w) => w.startsWith("qa:") && w.includes("taskset"))).toBe(true)
    // The bash spelling renders identically and warns the same way.
    const viaBash = defaultConfig("global")
    viaBash.agents.qa.permissions = [{ action: "bash", resource: "taskset *", effect: "allow" }]
    expect(configWarnings(viaBash).some((w) => w.startsWith("qa:") && w.includes("taskset"))).toBe(true)
    // An ask overlay is fine (same effect the template enforces) and stays silent.
    const fine = defaultConfig("global")
    fine.agents.qa.permissions = [{ action: "shell", resource: "taskset *", effect: "ask" }]
    expect(configWarnings(fine)).toEqual([])
    // Non-shell actions and non-taskset resources stay silent.
    const silent = defaultConfig("global")
    silent.agents.qa.permissions = [
      { action: "edit", resource: "taskset *", effect: "allow" },
      { action: "shell", resource: "taskset-foo *", effect: "allow" },
    ]
    expect(configWarnings(silent)).toEqual([])
  })

  it("strictly types twinMode and twinHidden", () => {
    const c = parseConfig({
      scope: "global",
      agents: {
        designer: { model: "a/b", fallback: "c/d", twinMode: 5, twinHidden: "true" },
        reviewer: { model: "a/b", fallback: "c/d", twinMode: "subagent", twinHidden: 0 },
        qa: { model: "a/b", fallback: "c/d" },
      },
    })
    expect(c?.agents.designer.twinMode).toBe("subagent")
    expect(c?.agents.designer.twinHidden).toBe(false)
    expect(c?.agents.reviewer.twinHidden).toBe(false)
  })

  it("reads and writes a file", () => {
    const dir = tmp()
    const file = path.join(dir, "opencode-agents.json")
    expect(readConfig(file)).toBeNull()
    const c = defaultConfig("global")
    writeConfig(file, c)
    expect(readConfig(file)).toEqual(c)
    expect(fs.readFileSync(file, "utf8").endsWith("\n")).toBe(true)
  })

  it("warns when a twin is not on an independent provider", () => {
    expect(configWarnings(defaultConfig("global"))).toEqual([])

    const same = defaultConfig("global")
    same.agents.qa.fallback = same.agents.qa.model
    expect(configWarnings(same).some((w) => w.startsWith("qa:"))).toBe(true)

    const sameProvider = defaultConfig("global")
    sameProvider.agents.reviewer.fallback = "zai-coding-plan/glm-5.2"
    expect(configWarnings(sameProvider).some((w) => w.includes("share provider"))).toBe(true)
  })

  it("defaults the fallback policy to 1 retry, 30s delay, 10min stall", () => {
    const c = defaultConfig("global")
    expect(c.fallbackPolicy).toEqual({ maxRetries: 1, retryDelaySeconds: 30, stallTimeoutMinutes: 10 })
  })

  it("fills an absent fallbackPolicy section from defaults (a config predating it stays valid)", () => {
    const c = parseConfig({
      scope: "global",
      agents: { designer: { model: "a/b", fallback: "c/d" } },
    })
    expect(c?.fallbackPolicy).toEqual(defaultFallbackPolicy())
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c)
  })

  it("parses a valid fallbackPolicy and drops invalid values to defaults", () => {
    const base = { scope: "global", agents: { designer: { model: "a/b", fallback: "c/d" } } }
    expect(parseConfig({ ...base, fallbackPolicy: { maxRetries: 2, retryDelaySeconds: 60, stallTimeoutMinutes: 5 } })?.fallbackPolicy).toEqual({
      maxRetries: 2,
      retryDelaySeconds: 60,
      stallTimeoutMinutes: 5,
    })
    // Invalid entries fall back field-by-field, not section-by-section.
    expect(
      parseConfig({
        ...base,
        fallbackPolicy: { maxRetries: -1, retryDelaySeconds: 1.5, stallTimeoutMinutes: "ten", maxJunk: 3 },
      })?.fallbackPolicy,
    ).toEqual(defaultFallbackPolicy())
  })

  it("treats a malformed fallbackPolicy section as absent", () => {
    const base = { scope: "global", agents: { designer: { model: "a/b", fallback: "c/d" } } }
    for (const section of [null, "twin", 5, [], true]) {
      expect(parseConfig({ ...base, fallbackPolicy: section })?.fallbackPolicy).toEqual(defaultFallbackPolicy())
    }
    // Null/true field values fall back per field; valid neighbors survive.
    expect(
      parseConfig({ ...base, fallbackPolicy: { maxRetries: null, retryDelaySeconds: true, stallTimeoutMinutes: 20 } })
        ?.fallbackPolicy,
    ).toEqual({ maxRetries: 1, retryDelaySeconds: 30, stallTimeoutMinutes: 20 })
  })

  it("clamps out-of-range fallbackPolicy values to sanity caps", () => {
    const base = { scope: "global", agents: { designer: { model: "a/b", fallback: "c/d" } } }
    expect(
      parseConfig({ ...base, fallbackPolicy: { maxRetries: 99, retryDelaySeconds: 1e21, stallTimeoutMinutes: 5000 } })
        ?.fallbackPolicy,
    ).toEqual({ maxRetries: 10, retryDelaySeconds: 3600, stallTimeoutMinutes: 120 })
  })

  it("warns when an overlay tries to loosen a trailing guard", () => {
    // designer: a question allow is shadowed by the trailing question deny
    const d = defaultConfig("global")
    d.agents.designer.permissions = [{ action: "question", resource: "approve_*", effect: "allow" }]
    expect(configWarnings(d).some((w) => w.startsWith("designer:") && w.includes("question"))).toBe(true)
    // reviewer: a shell allow is shadowed by the trailing shell deny
    const r = defaultConfig("global")
    r.agents.reviewer.permissions = [{ action: "shell", resource: "safe *", effect: "allow" }]
    expect(configWarnings(r).some((w) => w.startsWith("reviewer:") && w.includes("shell"))).toBe(true)
    // planner: a question allow is shadowed by the trailing question deny
    const p = defaultConfig("global")
    p.agents.planner.permissions = [{ action: "question", resource: "*", effect: "allow" }]
    expect(configWarnings(p).some((w) => w.startsWith("planner:") && w.includes("question"))).toBe(true)
    // qa shell allows are legitimate (no trailing shell guard) and stay silent
    const q = defaultConfig("global")
    q.agents.qa.permissions = [{ action: "shell", resource: "vm/vm-ssh.sh *", effect: "allow" }]
    expect(configWarnings(q)).toEqual([])
  })

  it("defaults the planner report interval to 60 minutes", () => {
    const c = defaultConfig("global")
    expect(c.agents.planner.reportIntervalMinutes).toBe(60)
  })

  it("parses planner.reportIntervalMinutes and degrades invalid values to the default (config predating it stays valid)", () => {
    expect(parseConfig({ scope: "global", agents: { planner: { model: "a/b", reportIntervalMinutes: 15 } } })?.agents.planner.reportIntervalMinutes).toBe(15)
    // Absent field (a config predating it) parses to the default.
    expect(parseConfig({ scope: "global", agents: { planner: { model: "a/b" } } })?.agents.planner.reportIntervalMinutes).toBe(60)
    for (const bad of [-1, 0.5, "ten", null, true]) {
      expect(
        parseConfig({ scope: "global", agents: { planner: { model: "a/b", reportIntervalMinutes: bad } } })?.agents.planner
          .reportIntervalMinutes,
      ).toBe(60)
    }
  })

  it("clamps planner.reportIntervalMinutes to 1..480 (0 keeps its intent, huge values degrade to the cap)", () => {
    const planner = (reportIntervalMinutes: unknown) =>
      parseConfig({ scope: "global", agents: { planner: { model: "a/b", reportIntervalMinutes } } })?.agents.planner
        .reportIntervalMinutes
    expect(planner(0)).toBe(1)
    expect(planner(2000)).toBe(480)
    expect(planner(1e21)).toBe(480)
  })

  it("warns when maxRetries is 0 while fallback twins exist, and not otherwise", () => {
    const c = defaultConfig("global")
    c.fallbackPolicy.maxRetries = 0
    expect(configWarnings(c).some((w) => w.includes("maxRetries is 0"))).toBe(true)
    expect(configWarnings(defaultConfig("global"))).toEqual([])
  })

  it("warns when fallbackPolicy is customized but no role has a fallback twin", () => {
    const c = defaultConfig("global")
    for (const role of ["designer", "qa", "reviewer", "planner", "security"] as const) c.agents[role].fallback = undefined
    expect(configWarnings(c)).toEqual([])
    c.fallbackPolicy.retryDelaySeconds = 120
    expect(configWarnings(c).some((w) => w.includes("no role has a fallback model"))).toBe(true)
    // Default values are not reported as a customization.
    c.fallbackPolicy = defaultFallbackPolicy()
    expect(configWarnings(c)).toEqual([])
  })
})

describe("config skills flag", () => {
  it("parses skills: false and defaults to absent", () => {
    const off = defaultConfig("global")
    off.skills = false
    expect(parseConfig(JSON.parse(JSON.stringify(off)))?.skills).toBe(false)
    const on = defaultConfig("global")
    expect(parseConfig(JSON.parse(JSON.stringify(on)))?.skills).toBeUndefined()
  })
})
