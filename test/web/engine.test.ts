import { acdKey } from "ac-cardata"
import { describe, expect, it } from "vitest"

import { plan } from "../../src/plan.js"
import { carFromFiles } from "../../src/car.js"
import { trackFromLine } from "../../src/track.js"
import { run } from "../../web/src/engine.js"
import { CAR } from "../support/car-files.js"
import { circle } from "../support/fast-lane.js"

const bytes = (text: string) => Uint8Array.from(Buffer.from(text, "latin1"))
const files = new Map(Object.entries(CAR).map(([k, v]) => [k, bytes(v)]))
const line = circle(150, "left")
const inputs = { car: "touring", track: "ring", options: { raceLaps: 5 } }

/** An archive as the game's tools write one, under `folder`'s key. */
function pack(folder: string): Uint8Array {
  const key = acdKey(folder)
  const parts: number[] = []
  const i32 = (n: number) => parts.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255)
  for (const [name, body] of files) {
    i32(name.length)
    parts.push(...bytes(name))
    i32(body.length)
    for (const [i, b] of body.entries()) i32((b + key.charCodeAt(i % key.length)) & 255)
  }
  return Uint8Array.from(parts)
}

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
