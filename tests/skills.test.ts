import { describe, expect, it } from "vitest"

import { SKILL_TEMPLATES } from "../src/generated/skills"

describe("skills", () => {
  it("ships exactly the two on-demand driver skills", () => {
    expect(SKILL_TEMPLATES.map((s) => s.name).sort()).toEqual(["planner-parent", "security-audit"])
  })

  it("stays out of the model's available list (autoinvoke false)", () => {
    for (const s of SKILL_TEMPLATES) {
      expect(s.content).toMatch(/name: .+/)
      expect(s.content).toMatch(/description: .+/)
      expect(s.content).toContain("metadata:")
      expect(s.content).toContain("opencode/autoinvoke: false")
      expect(s.content).not.toContain("{{")
    }
  })

  it("carries the relocated parent protocol in planner-parent", () => {
    const skill = SKILL_TEMPLATES.find((s) => s.name === "planner-parent")?.content ?? ""
    const flat = skill.replace(/\s+/g, " ")
    for (const phrase of [
      "do not resume it on this idle",
      "Arm its watchdog",
      "WATCHDOG <",
      "never to the main session",
      "is a hold, whatever its status token",
      "not a lost wake. `stopped:` is terminal",
      "never schedule, repeat, or imitate a command",
      "dead letters",
      "nothing collected and nothing in flight",
      "from that rule only when no task can proceed",
      "overrun-confirmation or timestamp request",
      "must carry the current UTC time",
      "never via session tags or user-facing questions",
      "relaunch the slice through `general`",
      "survive the restart",
      "handle once, ignore the rest",
      "silent by design, not stalled",
      "or its fallback twin",
      "wake-at",
      "ADOPT",
      "is a wait, whatever its status token",
      "cannot launch subagents",
      "an arrival time",
      "never as a time remaining",
      "/pstatus",
      "/pmatrix",
      "/ppause",
      "/presume",
      "/pstop",
      "/psteer <message>",
      "/pask [answer]",
    ]) {
      expect(flat).toContain(phrase)
    }
  })

  it("carries the audit procedure in security-audit", () => {
    const skill = SKILL_TEMPLATES.find((s) => s.name === "security-audit")?.content ?? ""
    const flat = skill.replace(/\s+/g, " ")
    for (const phrase of [
      "SECURITY-VERDICT",
      "only when the user explicitly asks",
      "never an individual commit or diff",
      "coverage",
      "verify SEC-n",
      "or its fallback twin",
    ]) {
      expect(flat).toContain(phrase)
    }
  })
})
