/**
 * Folders laid out as an Assetto Corsa install lays them out, for the page to
 * pick from, and what the engine answers for them in Node, to hold the page to.
 */

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { carFromFiles } from "../src/car.js"
import { explain } from "../src/explain.js"
import { fileValues, mergeSetup, type PlanOptions, plan, readSetup } from "../src/plan.js"
import { trackFromLine } from "../src/track.js"
import { pack } from "../test/support/acd.js"
import { CAR } from "../test/support/car-files.js"
import { circle } from "../test/support/fast-lane.js"

const bytes = (text: string) => Uint8Array.from(Buffer.from(text, "latin1"))
export const files = new Map(Object.entries(CAR).map(([k, v]) => [k, bytes(v)]))
export const line = circle(150, "left")
/** A layout of its own shape, so a test can tell which layout ran. */
export const shortLine = circle(100, "left")

export const BASE = [
  "[ARB_FRONT]",
  "VALUE=25000",
  "",
  "[FRONT_BIAS]",
  "VALUE=70",
  "",
  "[CAR]",
  "MODEL=touring",
  "",
].join("\r\n")

/** A fresh content folder: two cars, a track, a layout-only track, and bases. */
export function content() {
  const root = mkdtempSync(join(process.env.TMPDIR ?? "/tmp", "lapseer-e2e-"))
  const put = (path: string, body: string | Uint8Array) => {
    const at = join(root, path)
    mkdirSync(join(at, ".."), { recursive: true })
    writeFileSync(at, body)
  }
  for (const [name, body] of files) put(`cars/touring/data/${name}`, body)
  put("cars/touring/skins/red/livery.png", "png")
  put("cars/packed/data.acd", pack("packed", files))
  put("cars/packed/ui/ui_car.json", "{}")
  put("cars/skins-only/skins/red/livery.png", "png")
  // Its own final drive, 3.5, isn't among its setup's choices.
  for (const [name, body] of files)
    put(
      `cars/offgrid/data/${name}`,
      name === "drivetrain.ini"
        ? Buffer.from(body).toString("latin1").replace("FINAL=3.462", "FINAL=3.5")
        : body,
    )
  // Tires older than the version the engine simulates: a refusal with its reason.
  for (const [name, body] of files)
    put(
      `cars/old/data/${name}`,
      name === "tyres.ini"
        ? Buffer.from(body)
            .toString("latin1")
            .replace(/VERSION=\d+/, "VERSION=7")
        : body,
    )
  put("tracks/ring/ai/fast_lane.ai", line)
  put("tracks/ring/ui/ui_track.json", "{}")
  put("tracks/tri/oval/ai/fast_lane.ai", line)
  put("tracks/tri/ui/oval/ui_track.json", "{}")
  put("tracks/tri/short/ai/fast_lane.ai", shortLine)
  put("tracks/tri/ui/short/ui_track.json", "{}")
  put("tracks/plain/ui/ui_track.json", "{}")
  put("setups/base.ini", BASE)
  put("setups/base-packed.ini", BASE.replace("MODEL=touring", "MODEL=packed"))
  put("setups/other.ini", BASE.replace("MODEL=touring", "MODEL=other_car"))
  put("setups/winged.ini", `${BASE}[WING_1]\r\nVALUE=5\r\n`)
  put("setups/notes.ini", "[NOTES]\r\nVALUE=1\r\n")
  return {
    root,
    car: (name: string) => join(root, "cars", name),
    track: (name: string) => join(root, "tracks", name),
    setup: (name: string) => join(root, "setups", name),
  }
}

/** The values of the base setup saved for `car`, as the page reads them to compare with. */
export const baseValues = (car: string) => readSetup(BASE.replace("MODEL=touring", `MODEL=${car}`))

/** What the engine answers in Node for the touring car on the ring, and the setup it saves. */
export function expected(car: string, track: string, options: PlanOptions = {}, on = line) {
  const c = carFromFiles(car, files)
  const t = trackFromLine(on)
  const p = plan(c, t, track, options)
  return {
    plan: p,
    explained: explain(c, t, p, options),
    saved: mergeSetup(BASE.replace("MODEL=touring", `MODEL=${car}`), fileValues(p)),
  }
}
