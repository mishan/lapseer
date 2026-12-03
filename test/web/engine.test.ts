import { describe, expect, it } from "vitest"

import { plan } from "../../src/plan.js"
import { carFromFiles } from "../../src/car.js"
import { trackFromLine } from "../../src/track.js"
import { run } from "../../web/src/engine.js"
import { pack as packFiles } from "../support/acd.js"
import { CAR } from "../support/car-files.js"
import { circle } from "../support/fast-lane.js"

const bytes = (text: string) => Uint8Array.from(Buffer.from(text, "latin1"))
const files = new Map(Object.entries(CAR).map(([k, v]) => [k, bytes(v)]))
const line = circle(150, "left")
const inputs = { car: "touring", track: "ring", options: { raceLaps: 5 } }

const pack = (folder: string) => packFiles(folder, files)

describe("a run in the background worker", () => {
  it("answers as plan() does, for the inputs it was given, from a data folder or an archive", () => {
    const expected = plan(carFromFiles("touring", files), trackFromLine(line), "ring", {
      raceLaps: 5,
    })
    for (const car of [{ files }, { acd: pack("touring") }]) {
      const reply = run({ job: 3, inputs, car, line })
      expect(reply).toEqual({ kind: "reply", job: 3, inputs, result: { ok: true, plan: expected } })
    }
  })

  it.each([
    [
      "an archive under another folder's name",
      { acd: pack("other") },
      line,
      /doesn't open with this folder's name/,
    ],
    [
      "a car missing a file",
      { files: new Map([...files].filter(([k]) => k !== "engine.ini")) },
      line,
      /engine\.ini is missing/,
    ],
    ["a racing line cut short", { files }, line.subarray(0, 40), /ends before the last of them/],
  ])("refuses %s, saying why", (_, car, l, why) => {
    const reply = run({ job: 1, inputs, car, line: l })
    expect(reply.result).toMatchObject({
      ok: false,
      refused: true,
      message: expect.stringMatching(why),
    })
  })
})
