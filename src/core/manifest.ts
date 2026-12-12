import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

export const MANIFEST_NAME = ".opencode-agents.manifest.json"

export interface Manifest {
  version: number
  /** fileName -> sha256 of the content we wrote. */
  files: Record<string, string>
  /** commands-dir-relative path -> sha256, for installed shortcut commands. */
  commands?: Record<string, string>
  /** skill-dir-relative path (e.g. `planner-parent/SKILL.md`) -> sha256. */
  skills?: Record<string, string>
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

export function emptyManifest(): Manifest {
  return { version: 1, files: {} }
}

/** A manifest key must be a bare file name — never a path. */
function isSafeFileName(name: string): boolean {
  return name !== "" && !name.includes("/") && !name.includes("\\") && !name.includes("..")
}

/**
 * A commands-manifest key is a commands-dir-relative path ending in `.md`
 * (flat names like `pstatus.md`; nesting is allowed, traversal is not).
 */
export function isSafeCommandName(name: string): boolean {
  if (name === "" || !name.endsWith(".md")) return false
  if (name.includes("\\") || name.startsWith("/") || name.includes(":")) return false
  return name.split("/").every((seg) => seg !== "" && seg !== "." && seg !== "..")
}

function readCommands(raw: unknown): Record<string, string> | undefined {
  return readHashes(raw)
}

function readHashes(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" && isSafeCommandName(k)) out[k] = v
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function readManifest(agentDir: string): Manifest {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(agentDir, MANIFEST_NAME), "utf8")) as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const rec = parsed as { version?: unknown; files?: unknown; commands?: unknown; skills?: unknown }
      const files: Record<string, string> = {}
      if (rec.files && typeof rec.files === "object" && !Array.isArray(rec.files)) {
        for (const [k, v] of Object.entries(rec.files as Record<string, unknown>)) {
          if (typeof v === "string" && isSafeFileName(k)) files[k] = v
        }
      }
      const commands = readCommands(rec.commands)
      const skills = readHashes(rec.skills)
      const manifest: Manifest = { version: typeof rec.version === "number" ? rec.version : 1, files }
      if (commands) manifest.commands = commands
      if (skills) manifest.skills = skills
      return manifest
    }
  } catch {
    /* missing or malformed -> treat as empty */
  }
  return emptyManifest()
}

export function writeManifest(agentDir: string, manifest: Manifest): void {
  const file = path.join(agentDir, MANIFEST_NAME)
  const next = `${JSON.stringify(manifest, null, 2)}\n`
  try {
    if (fs.readFileSync(file, "utf8") === next) return
  } catch {
    /* not present yet */
  }
  fs.mkdirSync(agentDir, { recursive: true })
  fs.writeFileSync(file, next)
}

export function removeManifest(agentDir: string): void {
  try {
    fs.rmSync(path.join(agentDir, MANIFEST_NAME))
  } catch {
    /* already gone */
  }
}
