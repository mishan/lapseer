import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it } from "vitest"

// @ts-expect-error: a plain script, with no types.
import { manifest } from "../scripts/manifest.mjs"

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function build(files: Record<string, string>) {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lapseer-manifest-"))
  dirs.push(dir)
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true })
    writeFileSync(join(dir, path), body)
  }
  return dir
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex")

it("lists every file of the build with its hash and size, and the interface it speaks", () => {
  const dir = build({
    "index.html": "<!doctype html>",
    "assets/index-abc.js": "console.log(1)",
    "assets/index-def.css": "body{}",
    "manifest.json": "an old one",
  })
  expect(manifest(dir, "0.1.0")).toEqual({
    app: "lapseer-web",
    version: "0.1.0",
    api: { version: 1, minor: 0 },
    files: [
      { path: "assets/index-abc.js", size: 14, sha256: sha("console.log(1)") },
      { path: "assets/index-def.css", size: 6, sha256: sha("body{}") },
      { path: "index.html", size: 15, sha256: sha("<!doctype html>") },
    ],
  })
})

it.each([
  [{ "index.html": "x" }, "v0.1", /isn't a version like 1\.2\.3/],
  [{ "assets/a.js": "x" }, "0.1.0", /has no index\.html/],
])("refuses a build of %j at %s", (files, version, why) => {
  expect(() => manifest(build(files), version)).toThrow(why)
})

it("writes the manifest when run from a folder whose path has a space in it", () => {
  const dir = build({ "index.html": "<!doctype html>" })
  const scripts = join(dir, "a checkout", "scripts")
  mkdirSync(scripts, { recursive: true })
  copyFileSync(new URL("../scripts/manifest.mjs", import.meta.url), join(scripts, "manifest.mjs"))
  execFileSync(process.execPath, [join(scripts, "manifest.mjs"), dir, "0.1.0"])
  expect(existsSync(join(dir, "manifest.json"))).toBe(true)
})
