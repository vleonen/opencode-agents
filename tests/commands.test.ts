import { execFileSync } from "node:child_process"

import { describe, expect, it } from "vitest"

import { COMMAND_TEMPLATES } from "../src/generated/commands"
import { defaultConfig } from "../src/core/config"
import { renderTemplates } from "../src/core/templates"

describe("commands", () => {
  const byName = (name: string): string =>
    COMMAND_TEMPLATES.find((c) => c.name === name)?.content ?? ""

  it("ships exactly the eight shortcut commands", () => {
    expect(COMMAND_TEMPLATES.map((c) => c.name).sort()).toEqual([
      "oa",
      "pask",
      "pmatrix",
      "ppause",
      "presume",
      "pstatus",
      "psteer",
      "pstop",
    ])
  })

  it("has a frontmatter of exactly one double-quoted description", () => {
    for (const c of COMMAND_TEMPLATES) {
      const lines = c.content.split("\n")
      expect(lines[0]).toBe("---")
      expect(lines[1]).toMatch(/^description: ".*"$/)
      const closing = lines.findIndex((l, i) => i > 1 && l === "---")
      expect(closing).toBe(2)
      // No runtime dispatch keys: the command stays a prompt in the current session.
      for (const key of ["agent:", "model:", "subagent:", "subtask:", "variant:"]) {
        expect(c.content.slice(0, c.content.indexOf("---", 4))).not.toContain(key)
      }
    }
  })

  it("passes the body lint: no placeholders, no @ tokens, exit-0 shell", () => {
    const noArgumentCommands = ["oa", "pstatus", "pmatrix", "ppause", "presume", "pstop"]
    for (const c of COMMAND_TEMPLATES) {
      expect(c.content).not.toContain("{{")
      expect(c.content).not.toMatch(/@/)
      // Shell blocks are single-line, POSIX, and actually exit 0.
      const shellBlocks = [...c.content.matchAll(/!`([^`]*)`/g)].map((m) => m[1] ?? "")
      for (const block of shellBlocks) {
        expect(block).not.toContain("\n")
        expect(block).not.toMatch(/\$ARGUMENTS|\$\d/)
        expect(() => execFileSync("sh", ["-c", block], { stdio: "pipe" })).not.toThrow()
      }
      if (noArgumentCommands.includes(c.name)) {
        expect(c.content).not.toContain("$ARGUMENTS")
        expect(c.content).not.toMatch(/\$\d/)
      }
    }
    // Argument-bearing commands keep their placeholder outside shell blocks.
    for (const name of ["psteer", "pask"]) {
      const c = byName(name)
      expect(c).toContain("$ARGUMENTS")
      const shellBlocks = [...c.matchAll(/!`([^`]*)`/g)].map((m) => m[1] ?? "")
      for (const block of shellBlocks) expect(block).not.toContain("$ARGUMENTS")
    }
    // Read-only commands say so in their description.
    for (const name of ["pstatus", "pmatrix"]) {
      expect(byName(name)).toContain("never wakes the planner")
    }
  })

  it("guards against running inside the planner session", () => {
    for (const c of COMMAND_TEMPLATES) {
      expect(c.content).toContain(
        "If this session is itself running the planner agent, do not act",
      )
    }
  })

  it("never licenses a repeating automation or a main-session wake", () => {
    for (const c of COMMAND_TEMPLATES) {
      expect(c.content).toContain("never create a repeating automation")
      expect(c.content).toContain("never address a wake to this")
    }
  })

  it("keeps the wake keywords pointed at the planner session", () => {
    expect(byName("pstatus")).toContain("planner-watchdog-")
    expect(byName("pstatus")).toContain("automation.list()")
    expect(byName("pstatus")).toContain("eta: pending (no completed tasks yet)")
    expect(byName("pstatus")).toContain("/pmatrix")
    expect(byName("ppause")).toContain("PAUSE — Current time is")
    expect(byName("presume")).toContain("RESUME — Current time is")
    expect(byName("presume")).toContain("WATCHDOG <")
    expect(byName("presume")).toContain("ADOPT — Current time is")
    expect(byName("pstop")).toContain("STOP — Current time is")
    expect(byName("psteer")).toContain("STEER — Current time is")
    expect(byName("pask")).toContain("ANSWER — Current time is")
    for (const name of ["ppause", "presume", "pstop"]) {
      // Watchdog one-shots are deleted, never paused.
      expect(byName(name).replace(/\s+/g, " ").toLowerCase()).toContain(
        "delete every automation named",
      )
    }
    expect(byName("ppause")).toContain("a paused one-shot fires late")
    expect(byName("pstop")).toContain("Never pause them")
    // Read-only commands never wake anything.
    for (const name of ["pstatus", "pmatrix", "oa"]) {
      expect(byName(name)).not.toContain("wake that session")
    }
  })

  it("stays terse: /pstatus stores, /pmatrix recomputes", () => {
    // The reduction is the point of the split: the default status path must
    // stay small, and the recipe is paid only when /pmatrix is invoked.
    // Byte budgets are UTF-8 (the em dashes cost 3 bytes each).
    expect(Buffer.byteLength(byName("pstatus"), "utf8")).toBeLessThanOrEqual(3500)
    expect(Buffer.byteLength(byName("pmatrix"), "utf8")).toBeLessThanOrEqual(4200)
    expect(byName("pstatus")).not.toContain("recomputed now")
    expect(byName("pstatus")).toContain("run /pmatrix")
    expect(byName("pstatus")).toContain("next report due by <wake-at>")
    const pmatrix = byName("pmatrix").replace(/\s+/g, " ")
    expect(pmatrix).toContain("recomputed now (planner: ~<time>)")
    expect(pmatrix).toContain("recomputed from header facts")
  })

  it("pstatus reports arrivals, never durations", () => {
    const flat = byName("pstatus").replace(/\s+/g, " ")
    for (const phrase of [
      "An ETA is an arrival",
      "Never report a remaining duration as the ETA",
      "PAST",
      "OVERDUE",
      "legacy (remaining duration",
      "eta: pending (no completed tasks yet)",
    ]) {
      expect(flat).toContain(phrase)
    }
    expect(flat).not.toContain("to batch completion")
    expect(flat).not.toContain("<estimate")
  })

  it("mirrors the arrival recipe between the planner and /pmatrix", () => {
    const rendered = renderTemplates(defaultConfig("global"))
    const sources = ["planner.md", "planner-fallback.md"].map(
      (file) => rendered.find((r) => r.fileName === file)?.content ?? "",
    )
    sources.push(byName("pmatrix"))
    for (const content of sources) {
      const flat = content.replace(/\s+/g, " ")
      for (const phrase of [
        "MAX_INFLIGHT = min(4, max(1, floor(cores / 2)))",
        "falling back to the overall mean",
        "`design`, `build`, `verify`, `finalize`",
        "in backlog order",
        "takes every slot",
      ]) {
        expect(flat).toContain(phrase)
      }
    }
  })

  it("mirrors every wake keyword into the planner templates", () => {
    const rendered = renderTemplates(defaultConfig("global"))
    for (const file of ["planner.md", "planner-fallback.md"]) {
      const planner = rendered.find((r) => r.fileName === file)?.content ?? ""
      const flat = planner.replace(/\s+/g, " ")
      for (const keyword of [
        "PAUSE",
        "RESUME",
        "STOP",
        "STEER",
        "ANSWER",
        "ADOPT",
        "Current time is <ISO-8601 UTC>",
      ]) {
        expect(flat).toContain(keyword)
      }
    }
  })
})
