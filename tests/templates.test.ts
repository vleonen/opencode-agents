import { describe, expect, it } from "vitest"

import { defaultConfig } from "../src/core/config"
import { AGENT_TEMPLATES, POLICY_TEMPLATE } from "../src/generated/agents"
import { renderPolicy, renderTemplates } from "../src/core/templates"

describe("renderTemplates", () => {
  const rendered = renderTemplates(defaultConfig("global"))

  it("renders every agent and its twin", () => {
    expect(rendered.map((r) => r.fileName).sort()).toEqual([
      "designer-fallback.md",
      "designer.md",
      "planner-fallback.md",
      "planner.md",
      "qa-fallback.md",
      "qa.md",
      "reviewer-fallback.md",
      "reviewer.md",
      "security-fallback.md",
      "security.md",
    ])
  })

  it("substitutes the chosen models and leaves no placeholder", () => {
    const cfg = defaultConfig("global")
    for (const r of rendered) {
      expect(r.content).not.toContain("{{")
      const expected = r.kind === "primary" ? cfg.agents[r.role].model : cfg.agents[r.role].fallback
      expect(r.content).toContain(`model: ${expected}`)
    }
  })

  it("gives the twin a different model than the primary", () => {
    for (const role of ["designer", "qa", "reviewer", "planner", "security"] as const) {
      const primary = rendered.find((r) => r.fileName === `${role}.md`)
      const twin = rendered.find((r) => r.fileName === `${role}-fallback.md`)
      expect(primary).toBeDefined()
      expect(twin).toBeDefined()
      expect(primary?.content).not.toBe(twin?.content)
      expect(twin?.content).toContain("Fallback twin")
    }
  })

  it("twin differs from primary only in description, model, mode, and hidden", () => {
    const normalize = (s: string): string =>
      s
        .split("\n")
        .filter(
          (l) =>
            !l.startsWith("description:") &&
            !l.startsWith("model:") &&
            !l.startsWith("mode:") &&
            !l.startsWith("hidden:"),
        )
        .join("\n")
    for (const role of ["designer", "qa", "reviewer", "planner", "security"] as const) {
      const primary = rendered.find((r) => r.fileName === `${role}.md`)?.content ?? ""
      const twin = rendered.find((r) => r.fileName === `${role}-fallback.md`)?.content ?? ""
      expect(primary.length).toBeGreaterThan(0)
      expect(normalize(twin)).toBe(normalize(primary))
    }
  })

  it("removes the override slot when no permissions are configured", () => {
    for (const r of rendered) expect(r.content).not.toContain("PERMISSION_OVERRIDES")
  })

  it("renders a V1 permission map, never the V2 permissions array", () => {
    for (const r of rendered) {
      expect(r.content).toContain("\npermission:\n")
      expect(r.content).not.toContain("permissions:")
      expect(r.content).not.toMatch(/^\s*- \{action:/m)
    }
  })

  it("maps V2 actions onto V1 tool keys (shell->bash, subagent->task)", () => {
    const designer = rendered.find((r) => r.fileName === "designer.md")?.content ?? ""
    expect(designer).toContain("\n  bash:\n")
    expect(designer).toContain("\n  edit:\n")
    expect(designer).toContain("\n  task:\n")
    expect(designer).not.toContain("\n  shell:\n")
    expect(designer).not.toContain("\n  subagent:\n")
  })

  it("keeps the qa shell gate before its allows, and the guards last", () => {
    const qa = rendered.find((r) => r.fileName === "qa.md")?.content ?? ""
    const gate = qa.indexOf('"*": ask')
    const firstAllow = qa.indexOf('"ls *": allow')
    const guard = qa.indexOf('"rm -rf /": deny')
    expect(gate).toBeGreaterThan(-1)
    expect(firstAllow).toBeGreaterThan(gate)
    expect(guard).toBeGreaterThan(firstAllow)
  })

  it("keeps qa hardware-aware: lscpu is allowed, taskset always asks after overlays", () => {
    for (const file of ["qa.md", "qa-fallback.md"]) {
      const qa = rendered.find((r) => r.fileName === file)?.content ?? ""
      const lscpu = qa.indexOf('"lscpu *": allow')
      const tasksetAsk = qa.indexOf('"taskset *": ask')
      const guard = qa.indexOf('"rm -rf /": deny')
      expect(lscpu).toBeGreaterThan(-1)
      // The always-ask rule sits in the defensive tail: after the overlay slot,
      // before the destructive guards.
      expect(tasksetAsk).toBeGreaterThan(lscpu)
      expect(tasksetAsk).toBeLessThan(guard)
      expect(qa).toContain("Workload classes and exclusive runs")
      expect(qa).toContain("machine: <N> cores, <M> MiB free, load <x>")
      expect(qa).toContain("exclusive: yes")
      expect(qa).toContain("exclusive: deferred (machine busy)")
      // A permissive overlay cannot widen taskset: the tail ask wins on position,
      // not just on same-resource collapse.
      const cfg = defaultConfig("global")
      cfg.agents.qa.permissions = [{ action: "shell", resource: "*", effect: "allow" }]
      const wide = renderTemplates(cfg).find((r) => r.fileName === file)?.content ?? ""
      const bash = wide.slice(wide.indexOf("\n  bash:\n"), wide.indexOf("\n  edit:\n"))
      expect(bash.indexOf('"*": allow')).toBeGreaterThan(-1)
      expect(bash.indexOf('"taskset *": ask')).toBeGreaterThan(bash.indexOf('"*": allow'))
    }
    // A same-resource overlay collapses to the template's tail ask.
    const cfg = defaultConfig("global")
    cfg.agents.qa.permissions = [{ action: "shell", resource: "taskset *", effect: "allow" }]
    const qa = renderTemplates(cfg).find((r) => r.fileName === "qa.md")?.content ?? ""
    expect(qa).toContain('"taskset *": ask')
    expect(qa).not.toContain('"taskset *": allow')
  })

  it("injects configured overlays into both the agent and its twin, before the guards", () => {
    const cfg = defaultConfig("global")
    const rule = { action: "shell", resource: "vm/vm-ssh.sh *", effect: "allow" as const }
    cfg.agents.qa.permissions = [rule]
    const qa = renderTemplates(cfg).find((r) => r.fileName === "qa.md")?.content ?? ""
    const qaTwin = renderTemplates(cfg).find((r) => r.fileName === "qa-fallback.md")?.content ?? ""
    expect(qa).toContain('"vm/vm-ssh.sh *": allow')
    expect(qaTwin).toContain('"vm/vm-ssh.sh *": allow')
    expect(qa).not.toContain("PERMISSION_OVERRIDES")
    // overlay rules precede the template's final destructive guards
    expect(qa.indexOf('"vm/vm-ssh.sh *": allow')).toBeLessThan(qa.indexOf('"rm -rf /": deny'))
  })

  it("collapses a repeated resource to its last effect (overlay overrides a base rule)", () => {
    const cfg = defaultConfig("global")
    // The qa template gates all shell behind `"*": ask`; a broad allow must win.
    cfg.agents.qa.permissions = [{ action: "shell", resource: "*", effect: "allow" }]
    const qa = renderTemplates(cfg).find((r) => r.fileName === "qa.md")?.content ?? ""
    const bashGroup = qa.slice(qa.indexOf("\n  bash:\n"), qa.indexOf("\n  edit:\n"))
    expect(bashGroup).toContain('"*": allow')
    expect(bashGroup).not.toContain('"*": ask')
  })

  it("renders modifyRoots as edit allows after the base edit gate", () => {
    const cfg = defaultConfig("global")
    cfg.agents.qa.modifyRoots = ["."]
    const qa = renderTemplates(cfg).find((r) => r.fileName === "qa.md")?.content ?? ""
    const editGroup = qa.slice(qa.indexOf("\n  edit:\n"), qa.indexOf("\n  external_directory:\n"))
    const gate = editGroup.indexOf('"*": ask')
    const allow = editGroup.indexOf('"**": allow')
    expect(gate).toBeGreaterThan(-1)
    expect(allow).toBeGreaterThan(gate)
  })

  it("maps modifyRoots directories to relative globs and applies them to the twin", () => {
    const cfg = defaultConfig("global")
    cfg.agents.qa.modifyRoots = ["src", "./tests/"]
    const files = renderTemplates(cfg)
    const qa = files.find((r) => r.fileName === "qa.md")?.content ?? ""
    const twin = files.find((r) => r.fileName === "qa-fallback.md")?.content ?? ""
    for (const content of [qa, twin]) {
      expect(content).toContain('"src/**": allow')
      expect(content).toContain('"tests/**": allow')
    }
  })

  it("lets an explicit permissions rule override a modifyRoots allow", () => {
    const cfg = defaultConfig("global")
    cfg.agents.qa.modifyRoots = ["."]
    cfg.agents.qa.permissions = [{ action: "edit", resource: "**", effect: "deny" }]
    const qa = renderTemplates(cfg).find((r) => r.fileName === "qa.md")?.content ?? ""
    const editGroup = qa.slice(qa.indexOf("\n  edit:\n"), qa.indexOf("\n  external_directory:\n"))
    expect(editGroup).toContain('"**": deny')
    expect(editGroup).not.toContain('"**": allow')
  })

  it("keeps the designer read-only: its denies are guards after an edit grant", () => {
    const cfg = defaultConfig("global")
    cfg.agents.designer.modifyRoots = ["."]
    cfg.agents.designer.permissions = [{ action: "edit", resource: "**", effect: "allow" }]
    const designer = renderTemplates(cfg).find((r) => r.fileName === "designer.md")?.content ?? ""
    const editGroup = designer.slice(designer.indexOf("\n  edit:\n"), designer.indexOf("\n  bash:\n"))
    const allow = editGroup.indexOf('"**": allow')
    const deny = editGroup.indexOf('"*": deny')
    expect(allow).toBeGreaterThan(-1)
    // The guard `"*": deny` is last, so last-match-wins keeps the designer read-only.
    expect(deny).toBeGreaterThan(allow)
  })

  it("keeps the reviewer shell-denied even when an overlay grants it", () => {
    const cfg = defaultConfig("global")
    cfg.agents.reviewer.permissions = [{ action: "shell", resource: "**", effect: "allow" }]
    const reviewer = renderTemplates(cfg).find((r) => r.fileName === "reviewer.md")?.content ?? ""
    const bashGroup = reviewer.slice(reviewer.indexOf("\n  bash:\n"), reviewer.indexOf("\n---\n"))
    const allow = bashGroup.indexOf('"**": allow')
    const deny = bashGroup.indexOf('"*": deny')
    expect(allow).toBeGreaterThan(-1)
    expect(deny).toBeGreaterThan(allow)
  })

  it("renders twins as subagent-only and visible by default", () => {
    for (const role of ["designer", "qa", "reviewer", "planner", "security"] as const) {
      const twin = rendered.find((r) => r.fileName === `${role}-fallback.md`)?.content ?? ""
      expect(twin).toContain("mode: subagent")
      expect(twin).toContain("hidden: false")
      const primary = rendered.find((r) => r.fileName === `${role}.md`)?.content ?? ""
      expect(primary).toContain("mode: all")
      expect(primary).not.toContain("hidden:")
    }
  })

  it("honors twinMode and twinHidden", () => {
    const cfg = defaultConfig("global")
    cfg.agents.qa.twinMode = "all"
    cfg.agents.qa.twinHidden = true
    const twin = renderTemplates(cfg).find((r) => r.fileName === "qa-fallback.md")?.content ?? ""
    expect(twin).toContain("mode: all")
    expect(twin).toContain("hidden: true")
  })

  it("omits the twin for a primary-only agent", () => {
    const cfg = defaultConfig("global")
    cfg.agents.qa.fallback = undefined
    const files = renderTemplates(cfg).map((r) => r.fileName)
    expect(files).toContain("qa.md")
    expect(files).not.toContain("qa-fallback.md")
    expect(files).toHaveLength(9)
  })

  it("allows the planner to dispatch subagents while denying shell and non-plans edits", () => {
    const planner = rendered.find((r) => r.fileName === "planner.md")?.content ?? ""
    const taskGroup = planner.slice(planner.indexOf("\n  task:\n"), planner.indexOf("\n---\n"))
    expect(taskGroup).toContain('"*": allow')
    const bashGroup = planner.slice(planner.indexOf("\n  bash:\n"), planner.indexOf("\n  task:\n"))
    expect(bashGroup).toContain('"*": deny')
    const editGroup = planner.slice(planner.indexOf("\n  edit:\n"), planner.indexOf("\n  bash:\n"))
    // Default modifyRoots render AFTER the broad edit gate, so plans stay writable.
    const gate = editGroup.indexOf('"*": deny')
    const plansAllow = editGroup.indexOf('".opencode/plans/**": allow')
    expect(gate).toBeGreaterThan(-1)
    expect(plansAllow).toBeGreaterThan(gate)
  })

  it("leaves the planner edit-denied everywhere when modifyRoots is empty", () => {
    const cfg = defaultConfig("global")
    cfg.agents.planner.modifyRoots = []
    const planner = renderTemplates(cfg).find((r) => r.fileName === "planner.md")?.content ?? ""
    const editGroup = planner.slice(planner.indexOf("\n  edit:\n"), planner.indexOf("\n  bash:\n"))
    expect(editGroup).toContain('"*": deny')
    expect(editGroup).not.toContain('"**": allow')
    expect(editGroup).not.toContain('".opencode/plans/**": allow')
  })

  it("lets an explicit planner rule override the modifyRoots allow", () => {
    const cfg = defaultConfig("global")
    // Same-resource rules collapse to the last effect, so the deny replaces the allow.
    cfg.agents.planner.permissions = [{ action: "edit", resource: ".opencode/plans/**", effect: "deny" }]
    const planner = renderTemplates(cfg).find((r) => r.fileName === "planner.md")?.content ?? ""
    const editGroup = planner.slice(planner.indexOf("\n  edit:\n"), planner.indexOf("\n  bash:\n"))
    expect(editGroup).toContain('"*": deny')
    expect(editGroup).toContain('".opencode/plans/**": deny')
    expect(editGroup).not.toContain('".opencode/plans/**": allow')
  })

  it("plans concurrency from the qa machine profile (MAX_INFLIGHT, exclusive runs)", () => {
    for (const file of ["planner.md", "planner-fallback.md"]) {
      const planner = rendered.find((r) => r.fileName === file)?.content ?? ""
      expect(planner).toContain("## Concurrency and hardware budget")
      expect(planner).toContain("MAX_INFLIGHT = min(4, max(1, floor(cores / 2)))")
      expect(planner).toContain("the workload class (parallel | exclusive)")
      expect(planner).toContain("machine: <N> cores, <M> MiB free, load <x>")
      expect(planner).toContain("`exclusive: yes`")
      // Exclusive serialization and the sequential fallback are pinned, not implied.
      // Whitespace-normalized: the template wraps these phrases across lines.
      const flat = planner.replace(/\s+/g, " ")
      expect(flat).toContain("dispatches only when nothing else is in flight")
      expect(flat).toContain("stay sequential (MAX_INFLIGHT = 1)")
    }
  })

  it("renders the planner report interval and arrival protocol", () => {
    for (const file of ["planner.md", "planner-fallback.md"]) {
      const planner = rendered.find((r) => r.fileName === file)?.content ?? ""
      const flat = planner.replace(/\s+/g, " ")
      expect(planner).toContain("REPORT_INTERVAL_MINUTES = 60")
      expect(flat).toContain("eta: pending (no completed tasks yet)")
      expect(flat).toContain("started: <ISO-8601 UTC>")
      expect(flat).toContain("finished: <ISO-8601 UTC>")
      expect(planner).toContain("eta: <arrival of the last task, see below>")
      expect(planner).toContain("eta: 2026-12-10T20:48:40Z (~1h10m from the clock-anchor)")
      expect(planner).toContain("eta: 2026-12-10T19:44:40Z")
      expect(planner).toContain("| after: none |")
      expect(flat).toContain("### Arrival estimates")
      expect(flat).toContain("An `eta:` value is an arrival")
      expect(flat).toContain("No arrival is earlier than the clock-anchor")
      expect(flat).toContain("An `until` is twice the duration")
      expect(flat).toContain("falling back to the overall mean")
      expect(flat).toContain("it predicts no recovery, reopen,")
      expect(planner).not.toContain("to batch completion")
      expect(planner).not.toContain("current task ~")
      expect(planner).not.toContain("estimate, see below")
      expect(planner).not.toContain("{{REPORT_INTERVAL}}")
    }
    const cfg = defaultConfig("global")
    cfg.agents.planner.reportIntervalMinutes = 15
    const planner = renderTemplates(cfg).find((r) => r.fileName === "planner.md")?.content ?? ""
    expect(planner).toContain("REPORT_INTERVAL_MINUTES = 15")
  })

  it("documents the turn-value, clock, dead-letter, ETA and dispatch contracts", () => {
    for (const file of ["planner.md", "planner-fallback.md"]) {
      const planner = rendered.find((r) => r.fileName === file)?.content ?? ""
      const flat = planner.replace(/\s+/g, " ")
      expect(flat).toContain("### Turn-value contract")
      expect(flat).toContain("EMPTY_BOUNDARY_LIMIT = 3")
      expect(flat).toContain("wait turn, not an empty boundary")
      expect(flat).toContain("consecutive empty-boundary count")
      expect(flat).toContain("file timestamps, where visible at all, are local wall time, not UTC")
      expect(flat).toContain("dead letters and never surface")
      expect(flat).toContain("beyond the class's measured envelope (2x its rolling mean")
      expect(flat).toContain("re-plan of the remaining work")
      expect(flat).toContain("File authority outranks worker prose")
      expect(flat).toContain("one-shot qa probe")
      expect(flat).toContain("Gate edits on no-live-regress")
      expect(flat).toContain("long-blocking")
      expect(flat).toContain("pre-flight")
      expect(flat).toContain("push to any remote other than the project's designated remote")
      expect(flat).toContain("asking the parent for exactly one")
      expect(flat).toContain("never sets session tags")
      expect(flat).toContain("never calls the `question` tool")
      expect(flat).toContain("Never emit tick, heartbeat, reminder, or status prompts to the user")
      expect(flat).toContain("Agent not found")
      expect(flat).toContain("never re-act, never re-launch")
      expect(flat).toContain("route every dispatch through `general` until the catalog is restored")
      expect(flat).toContain("never counted against a task's three recovery attempts")
      expect(flat).toContain("Adopting a dead predecessor's dispatches")
      expect(flat).toContain("collection, not a recovery attempt")
    }
  })

  describe("planner wake contract", () => {
    const plannerFiles = ["planner.md", "planner-fallback.md"]
    const renderedPlanners = () =>
      plannerFiles.map((f) => rendered.find((r) => r.fileName === f)?.content ?? "")

    it("renders the four-state grammar in the planner and its twin", () => {
      for (const planner of renderedPlanners()) {
        const flat = planner.replace(/\s+/g, " ")
        expect(planner).toContain("PLANNER-STATUS: WAIT | CONTINUE | COMPLETE | BLOCKED")
        expect(planner).toContain("in-flight: <")
        expect(planner).toContain("wake-at: <ISO-8601 UTC>")
        expect(planner).toContain("ask: parent-utc | parent-confirm <one line> | user <one line>")
        expect(planner).toContain("## The machine")
        expect(planner).toContain("### Settle rule")
        expect(planner).toContain("### Turn-value contract")
        expect(planner).toContain("protocol: 2")
        expect(planner).toContain("state: WAIT")
        expect(planner).toContain("WATCHDOG <")
        expect(planner).toContain("WAKE_FLOOR_MINUTES = 5")
        expect(planner).toContain("DEFAULT_ENVELOPE_MINUTES = 15")
        expect(planner).toContain("PROBE_ENVELOPE_MINUTES = 3")
        expect(planner).toContain("EMPTY_BOUNDARY_LIMIT = 3")
        expect(flat).toContain("until: pending")
        expect(flat).toContain("Never compute a deadline from a stale anchor")
        expect(flat).toContain("never later than report-anchor + REPORT_INTERVAL_MINUTES")
        // Hold contract: paused/stopped are header facts, not resting states.
        expect(planner).toContain("ask: none")
        expect(planner).toContain("paused: none")
        expect(planner).toContain("stopped: none")
        expect(flat).toContain("never resting states — `state:` still comes from the settle rule")
        expect(flat).toContain("the gate is closed")
        expect(flat).toContain("a report carrying a hold timestamp is a hold")
        expect(flat).toContain("record `paused: <UTC>`")
        expect(flat).toContain("clear `paused:`; move the budget end later")
        expect(flat).toContain("record `stopped: <UTC>`")
        expect(flat).toContain("the hold travels with the backlog")
        // ETA persistence: the report's eta is copied into the header.
        expect(flat).toContain("copies the report's eta line")
        expect(flat).toContain("Write every task's `eta:` line")
        expect(flat).toContain("records that fact as the step's `from`")
        // Keyword wakes from the shortcut commands.
        expect(flat).toContain("Parent wakes open with a keyword")
        expect(flat).toContain("Current time is <ISO-8601 UTC>")
      }
    })

    it("retires the busy-wait protocol", () => {
      const banned = [
        "immediately when dispatches are in flight",
        "a wait turn: flush the backlog, report CONTINUE",
        "Wait one more boundary",
        "wait one further boundary",
        "per boundary",
        "current: <",
        "slice boundar",
        "to batch completion",
        "current task ~",
        "estimate, see below",
        "starts count-based",
      ]
      for (const planner of renderedPlanners()) {
        for (const phrase of banned) expect(planner).not.toContain(phrase)
      }
    })

    it("guards the probe behind CHECK", () => {
      for (const planner of renderedPlanners()) {
        const flat = planner.replace(/\s+/g, " ")
        expect(flat).toContain("`in-flight` → `check` is the only edge that may dispatch a probe")
      }
    })

    it("renders the stub parent rule pointing at the on-demand skill", () => {
      const policy = renderPolicy(defaultConfig("global"))
      const flat = policy.replace(/\s+/g, " ")
      for (const phrase of [
        "only when the user explicitly asks",
        "load the parent-driver protocol first",
        '`skill({ id: "planner-parent" })`',
        "or its fallback twin",
        '`skill({ id: "security-audit" })`',
        "silent by design, not stalled",
        "never apply a no-output stall timeout",
        'Never inject status, heartbeat, or "tick" prompts into the main session',
        "never an individual commit or diff",
      ]) {
        expect(flat).toContain(phrase)
      }
      // The detailed parent protocol moved into the on-demand skills.
      for (const phrase of [
        "do not resume it on this idle",
        "Arm its watchdog",
        "WATCHDOG <",
        "never to the main session",
        "is a hold, whatever its status token",
        "not a lost wake. `stopped:` is terminal",
        "never schedule, repeat, or imitate a command",
        "/pstatus",
        "/ppause",
        "dead letters",
        "handle once, ignore the rest",
        "must carry the current UTC time",
        "an arrival time",
        "never as a time remaining",
      ]) {
        expect(flat).not.toContain(phrase)
      }
    })

    it("keeps the always-loaded context lean (byte budgets)", () => {
      // Rank 1+2 acceptance: descriptions and the rendered policy stay small.
      let descBytes = 0
      for (const r of rendered) descBytes += Buffer.byteLength(r.content.match(/^description: .*$/m)?.[0] ?? "", "utf8")
      expect(descBytes).toBeLessThanOrEqual(1100)
      const policyBytes = Buffer.byteLength(renderPolicy(defaultConfig("global")), "utf8")
      expect(policyBytes).toBeLessThanOrEqual(6000) // 4.9 KB stubs + rendered fallback rows/sentences
    })

    it("keeps the planner clockless and gated", () => {
      // Raw template: gate ordering and the clockless envelope, primary and twin.
      for (const fileName of plannerFiles) {
        const raw = AGENT_TEMPLATES.find((t) => t.fileName === fileName)?.content ?? ""
        const idxEditDeny = raw.indexOf('{action: edit, resource: "*", effect: deny}')
        const idxShellDeny = raw.indexOf('{action: shell, resource: "*", effect: deny}')
        const idxSubAllow = raw.indexOf('{action: subagent, resource: "*", effect: allow}')
        const idxOverrides = raw.indexOf("# {{PERMISSION_OVERRIDES}}")
        const idxQuestionDeny = raw.indexOf('{action: question, resource: "*", effect: deny}')
        expect(idxEditDeny).toBeGreaterThan(-1)
        expect(idxShellDeny).toBeGreaterThan(idxEditDeny)
        expect(idxSubAllow).toBeGreaterThan(idxShellDeny)
        expect(idxOverrides).toBeGreaterThan(idxSubAllow)
        expect(idxQuestionDeny).toBeGreaterThan(idxOverrides)
        // The question deny is the last rule line before the closing delimiter.
        const ruleLines = raw.split("\n").filter((l) => l.trim().startsWith("- {action:"))
        expect(ruleLines.length).toBeGreaterThan(0)
        expect(ruleLines[ruleLines.length - 1]).toContain("question")
        // No clock or scheduler primitives in the permission envelope.
        for (const tool of ["sleep", "date", "automation", "execute"]) {
          expect(ruleLines.join("\n")).not.toContain(tool)
        }
      }
      // Rendered: the V1 map keeps the scalar question deny as its last line.
      for (const planner of renderedPlanners()) {
        const permissionBody = planner.slice(
          planner.indexOf("\npermission:\n"),
          planner.indexOf("\n---\n"),
        )
        const lines = permissionBody.trimEnd().split("\n")
        expect(lines[lines.length - 1]).toBe("  question: deny")
      }
    })
  })

  it("denies the question tool for every role and twin, non-overridable", () => {
    // `question` is a scalar-typed V1 permission key: the deny must render as
    // `  question: deny`, not as a nested pattern map — a nested map makes the
    // whole frontmatter invalid and the runtime skips the agent file.
    const questionScalar = (content: string): string | null =>
      content.match(/^ {2}question: (allow|ask|deny)$/m)?.[0] ?? null
    for (const r of rendered) {
      expect(questionScalar(r.content)).toBe("  question: deny")
    }
    // A same-resource overlay collapses to the template's scalar deny.
    const cfg = defaultConfig("global")
    cfg.agents.qa.permissions = [{ action: "question", resource: "*", effect: "allow" }]
    const qa = renderTemplates(cfg).find((r) => r.fileName === "qa.md")?.content ?? ""
    expect(questionScalar(qa)).toBe("  question: deny")
    const cfg2 = defaultConfig("global")
    cfg2.agents.planner.permissions = [{ action: "question", resource: "*", effect: "allow" }]
    const planner = renderTemplates(cfg2).find((r) => r.fileName === "planner.md")?.content ?? ""
    expect(questionScalar(planner)).toBe("  question: deny")
  })

  it("keeps security read-only: its denies are guards after an edit grant", () => {
    const cfg = defaultConfig("global")
    cfg.agents.security.modifyRoots = ["."]
    cfg.agents.security.permissions = [{ action: "edit", resource: "**", effect: "allow" }]
    const security = renderTemplates(cfg).find((r) => r.fileName === "security.md")?.content ?? ""
    const editGroup = security.slice(security.indexOf("\n  edit:\n"), security.indexOf("\n  bash:\n"))
    const allow = editGroup.indexOf('"**": allow')
    const deny = editGroup.indexOf('"*": deny')
    expect(allow).toBeGreaterThan(-1)
    // The guard `"*": deny` is last, so last-match-wins keeps security read-only.
    expect(deny).toBeGreaterThan(allow)
    const bashGroup = security.slice(security.indexOf("\n  bash:\n"), security.indexOf("\n  task:\n"))
    expect(bashGroup).toContain('"*": deny')
    const taskGroup = security.slice(security.indexOf("\n  task:\n"), security.indexOf("\n---\n"))
    expect(taskGroup).toContain('"*": deny')
    expect(taskGroup).not.toContain('"*": allow')
  })

  it("documents the whole-codebase and design-review contract in the security prompt", () => {
    const security = rendered.find((r) => r.fileName === "security.md")?.content ?? ""
    expect(security).toContain("SECURITY-VERDICT")
    expect(security).toContain("trust boundaries")
    expect(security).toContain("STRIDE")
    expect(security).toContain("Ruled out")
    expect(security).toContain("needs-validation")
    expect(security).toContain("never for an individual commit or diff")
  })

  it("always renders the agent roles; the fallback table lists only roles with a twin", () => {
    const cfg = defaultConfig("global")
    cfg.agents.qa.fallback = undefined
    const policy = renderPolicy(cfg)
    expect(policy).toContain("## Agent roles")
    expect(policy).toContain("### `designer`")
    expect(policy).toContain("### `qa`")
    expect(policy).toContain("### `reviewer`")
    expect(policy).toContain("### `planner`")
    expect(policy).toContain("### `security`")
    expect(policy).toContain("only when the user explicitly asks")
    expect(policy).toContain("never an individual commit or diff")
    expect(policy).toContain("| `designer` | `designer-fallback` |")
    expect(policy).toContain("| `reviewer` | `reviewer-fallback` |")
    expect(policy).toContain("| `planner` | `planner-fallback` |")
    expect(policy).toContain("| `security` | `security-fallback` |")
    const flatPolicy = policy.replace(/\s+/g, " ")
    // The parent-driver details live in the planner-parent skill; the stub
    // keeps only the always-on invariants.
    expect(flatPolicy).toContain('Never inject status, heartbeat, or "tick" prompts into the main session')
    expect(flatPolicy).toContain("silent by design, not stalled")
    expect(flatPolicy).toContain("load the parent-driver protocol")
    expect(flatPolicy).not.toContain("dead letters")
    expect(flatPolicy).not.toContain("relaunch the slice through `general`")
    expect(flatPolicy).not.toContain("an automation tick that re-sends the resume prompt")
    expect(policy).not.toContain("qa-fallback")
    expect(policy).not.toContain("{{")
  })

  it("renders the agent roles without the fallback section when no role has a fallback", () => {
    const cfg = defaultConfig("global")
    for (const role of ["designer", "qa", "reviewer", "planner", "security"] as const) cfg.agents[role].fallback = undefined
    const policy = renderPolicy(cfg)
    expect(policy).toContain("## Agent roles")
    expect(policy).toContain("### `planner`")
    expect(policy).not.toContain("## Subagent model fallback")
    expect(policy).not.toContain("{{")
  })

  describe("fallback policy sentences", () => {
    it("renders the default policy: 30s rate-limit wait, once-per-task budget, 10min stall", () => {
      const policy = renderPolicy(defaultConfig("global"))
      expect(policy).toContain(
        "retry the same task with the matching twin. For rate-limit errors (429) wait 30 seconds " +
          "before launching the twin; for quota, balance, or model-unavailable errors fall back immediately:",
      )
      expect(policy).toContain("Retry at most once per task. If the twin also fails, stop and report the error.")
      expect(policy).toContain(
        "If a subagent produces no output for 10 minutes, treat it as failed by timeout and apply the same fallback.",
      )
      expect(policy).toContain("Do not fall back for ordinary task failures")
      expect(policy).not.toContain("{{")
    })

    it("omits the delay clause when retryDelaySeconds is 0", () => {
      const cfg = defaultConfig("global")
      cfg.fallbackPolicy.retryDelaySeconds = 0
      const policy = renderPolicy(cfg)
      expect(policy).toContain("— retry the same task with the matching twin:")
      expect(policy).not.toContain("wait 0 seconds")
      expect(policy).not.toContain("rate-limit errors (429) wait")
    })

    it("renders N-retries wording for maxRetries >= 2", () => {
      const cfg = defaultConfig("global")
      cfg.fallbackPolicy.maxRetries = 3
      const policy = renderPolicy(cfg)
      expect(policy).toContain("Retry at most 3 times per task. If the twin keeps failing, stop and report the error.")
      expect(policy).not.toContain("Retry at most once per task")
    })

    it("uses singular units for 1 second / 1 minute", () => {
      const cfg = defaultConfig("global")
      cfg.fallbackPolicy.retryDelaySeconds = 1
      cfg.fallbackPolicy.stallTimeoutMinutes = 1
      const policy = renderPolicy(cfg)
      expect(policy).toContain("wait 1 second before launching the twin")
      expect(policy).toContain("produces no output for 1 minute, treat it as failed")
      expect(policy).not.toContain("1 seconds")
      expect(policy).not.toContain("1 minutes")
    })

    it("throws when a template placeholder is left unsubstituted", () => {
      const cfg = defaultConfig("global")
      const broken = POLICY_TEMPLATE.replace("{{FALLBACK_BUDGET_SENTENCE}}", "{{FALLBACK_UNKNOWN_TOKEN}}")
      expect(() => renderPolicy(cfg, broken)).toThrow("unsubstituted placeholder")
      // The bundled template itself always renders clean.
      expect(renderPolicy(cfg)).not.toContain("{{")
    })

    it("renders a do-not-retry policy for maxRetries 0", () => {
      const cfg = defaultConfig("global")
      cfg.fallbackPolicy.maxRetries = 0
      cfg.fallbackPolicy.stallTimeoutMinutes = 0
      const policy = renderPolicy(cfg)
      expect(policy).toContain("do not retry: report the error to the user immediately.")
      expect(policy).toContain("Do not retry a failed subagent: report the provider error and stop.")
      expect(policy).not.toContain("Retry at most")
      expect(policy).not.toContain("produces no output")
      expect(policy).not.toContain("{{")
    })

    it("suppresses the stall clause when retries are disabled, even with the default stall timeout", () => {
      // maxRetries 0 alone must not contradict itself: no "apply the same fallback"
      // next to "do not retry".
      const cfg = defaultConfig("global")
      cfg.fallbackPolicy.maxRetries = 0
      const policy = renderPolicy(cfg)
      expect(policy).toContain("Do not retry a failed subagent: report the provider error and stop.")
      expect(policy).not.toContain("produces no output")
      expect(policy).not.toContain("apply the same fallback")
    })

    it("omits the stall clause when stallTimeoutMinutes is 0", () => {
      const cfg = defaultConfig("global")
      cfg.fallbackPolicy.stallTimeoutMinutes = 0
      const policy = renderPolicy(cfg)
      expect(policy).toContain("Retry at most once per task.")
      expect(policy).not.toContain("produces no output")
    })

    it("renders without a fallbackPolicy on the config (defaults apply)", () => {
      const cfg = defaultConfig("global") as unknown as Record<string, unknown>
      delete cfg.fallbackPolicy
      const policy = renderPolicy(cfg as unknown as Parameters<typeof renderPolicy>[0])
      expect(policy).toContain("wait 30 seconds")
      expect(policy).toContain("produces no output for 10 minutes")
    })
  })
})
