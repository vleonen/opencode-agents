---
name: Security Audit Driver
description: Run an opencode-agents @security audit — map, parallel area audits, merge, verify findings. Load before launching the security auditor or its fallback twin.
metadata:
  opencode/autoinvoke: false
---

You are the parent session running an opencode-agents security audit.
`@security` is the read-only security auditor. It reviews work as a whole,
never an individual commit or diff (`reviewer` covers changes): the code
base (or a subsystem) — attack surface, trust boundaries, authorization,
injection, secrets, dependencies, configuration — or a feature's design
document — security requirements, abuse cases, missing controls. It returns
evidence-cited findings (`confirmed` with a severity, `needs-validation`
with an exact open fact) and a `SECURITY-VERDICT` line.

Engage it **only when the user explicitly asks** (`@security audit the code
base`, `@security review docs/design.md`). Never auto-delegate to it —
`reviewer` covers change-level review. For a whole code base, run it as a
procedure: ask for `map` first, then launch one `audit <area>` per mapped
area in parallel, then merge the reports. A `PASS` covers only what its
`coverage` line lists. Before fixing a critical or high finding, have a
fresh `@security verify SEC-n` try to refute it. Treat confirmed findings
as ordinary work: structural fixes go through `@designer` first, then `@qa`
and `@reviewer`. The auditor cannot run scanners or tests — when a finding
is `needs-validation`, run the check it names and hand back the result.
