import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { emptyManifest, isSafeCommandName, readManifest, writeManifest } from "../src/core/manifest"

function tmp(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "opencode-agents-man-"))
}

describe("isSafeCommandName", () => {
  it("accepts flat and nested .md names", () => {
    expect(isSafeCommandName("pstatus.md")).toBe(true)
    expect(isSafeCommandName("planner/status.md")).toBe(true)
  })

  it("rejects traversal, absolute paths, backslashes, non-md, and empty segments", () => {
    expect(isSafeCommandName("")).toBe(false)
    expect(isSafeCommandName("x")).toBe(false)
    expect(isSafeCommandName("x.txt")).toBe(false)
    expect(isSafeCommandName("../pstatus.md")).toBe(false)
    expect(isSafeCommandName("planner/../pstatus.md")).toBe(false)
    expect(isSafeCommandName("planner//status.md")).toBe(false)
    expect(isSafeCommandName("/pstatus.md")).toBe(false)
    expect(isSafeCommandName("planner\\status.md")).toBe(false)
    expect(isSafeCommandName("C:pstatus.md")).toBe(false)
  })
})

describe("manifest skills section", () => {
  it("round-trips owned skills and drops unsafe keys", () => {
    const dir = tmp()
    const m = emptyManifest()
    m.skills = { "planner-parent/SKILL.md": "abc" }
    writeManifest(dir, m)
    expect(readManifest(dir).skills).toEqual({ "planner-parent/SKILL.md": "abc" })

    const bare = emptyManifest()
    bare.skills = {}
    writeManifest(dir, bare)
    expect(readManifest(dir).skills).toBeUndefined()
  })
})

describe("manifest commands section", () => {
  it("round-trips owned commands and omits the section when empty", () => {
    const dir = tmp()
    const m = emptyManifest()
    m.commands = { "pstatus.md": "abc", "planner/status.md": "def" }
    writeManifest(dir, m)
    const back = readManifest(dir)
    expect(back.commands).toEqual({ "pstatus.md": "abc", "planner/status.md": "def" })

    const bare = emptyManifest()
    bare.commands = {}
    writeManifest(dir, bare)
    expect(readManifest(dir).commands).toBeUndefined()
  })

  it("drops unsafe command keys and tolerates old manifests without the section", () => {
    const dir = tmp()
    fs.writeFileSync(
      path.join(dir, ".opencode-agents.manifest.json"),
      JSON.stringify({
        version: 1,
        files: { "planner.md": "abc" },
        commands: { "pstatus.md": "abc", "../evil.md": "x", "not-md": "y" },
      }),
    )
    const back = readManifest(dir)
    expect(back.files).toEqual({ "planner.md": "abc" })
    expect(back.commands).toEqual({ "pstatus.md": "abc" })
  })
})
