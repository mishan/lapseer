import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const require = createRequire(import.meta.url)
// Where each package import leads, as the browser's bundle would follow it:
// into the packages as published.
const entries: Record<string, string> = {
  "ac-cardata/core": require.resolve("ac-cardata/core"),
  "ac-ai-line": require.resolve("ac-ai-line"),
}

/** Node's own names, which a browser bundle has no definition for. */
const NODE_ONLY = /\b(Buffer|process|NodeJS|require|__dirname|global)\b|\bimport\s*\(/

/** Every module a file reaches through its imports, and each import or name that can't run in a browser. */
function reach(file: string, seen = new Set<string>(), bad: string[] = []) {
  if (seen.has(file)) return bad
  seen.add(file)
  const where = file.slice(root.length + 1)
  const source = readFileSync(file, "utf8")
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")
  const used = NODE_ONLY.exec(code)
  if (used) bad.push(`${where} uses ${used[0]}`)
  for (const [, spec] of code.matchAll(/^(?:import|export)\s+(?:[^;]*?\sfrom\s+)?"([^"]+)"/gms)) {
    // Our own sources import their siblings as .js; the packages' built files are .js.
    const sibling = file.endsWith(".ts") ? spec!.replace(/\.js$/, ".ts") : spec!
    if (spec!.startsWith(".")) reach(join(dirname(file), sibling), seen, bad)
    else if (entries[spec!]) reach(entries[spec!]!, seen, bad)
    else bad.push(`${where} imports ${spec}`)
  }
  return bad
}

it("reaches nothing from ./core, ours or the packages' it uses, that a browser lacks", () => {
  const seen = new Set<string>()
  expect(reach(join(root, "src/core.ts"), seen)).toEqual([])
  for (const reached of [join(root, "src/sim.ts"), ...Object.values(entries)])
    expect(seen).toContain(reached)
})
