// The manifest a release of the web app carries, for telemetrist's updater:
// every file of the build with its SHA-256, and the version of telemetrist's
// /lapseer/v1/ interface the build speaks. The updater installs a release only
// when every file it downloads matches, and none is missing or extra.
//
//   node scripts/manifest.mjs <dist dir> <version>
// writes <dist dir>/manifest.json, which lists every file but itself.

import { createHash } from "node:crypto"
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { pathToFileURL } from "node:url"

/** The interface version this build speaks, and the least minor of it it needs. */
export const API = { version: 1, minor: 0 }

/** Every file under `dir`, as forward-slash paths relative to it, sorted. */
function walk(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (entry.isFile()) out.push(relative(dir, join(entry.parentPath, entry.name)).split(sep).join("/"))
  return out.sort()
}

export function manifest(dir, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" isn't a version like 1.2.3`)
  const files = walk(dir)
    .filter((path) => path !== "manifest.json")
    .map((path) => {
      const bytes = readFileSync(join(dir, path))
      return { path, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
    })
  if (!files.some((f) => f.path === "index.html")) throw new Error(`${dir} has no index.html`)
  return { app: "lapseer-web", version, api: API, files }
}

// As a URL, the way Node gives import.meta.url: a path with a space in it is encoded there.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, version] = process.argv.slice(2)
  if (!dir || !version) {
    console.error("usage: node scripts/manifest.mjs <dist dir> <version>")
    process.exit(2)
  }
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest(dir, version), null, 2)}\n`)
}
