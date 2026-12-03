import { describe, expect, it } from "vitest"

import { carFromFiles } from "../src/car.js"
import { explain } from "../src/explain.js"
import { TIE } from "../src/pick.js"
import { plan } from "../src/plan.js"
import { trackFromLine } from "../src/track.js"
import { CAR } from "./support/car-files.js"
import { walk } from "./support/fast-lane.js"

const files = (over: Record<string, string> = {}) =>
  new Map(
    Object.entries({ ...CAR, ...over }).map(([k, v]) => [
      k,
      Uint8Array.from(Buffer.from(v, "latin1")),
    ]),
  )
// A long straight for the gearing, and tight and fast corners for the rest.
const track = trackFromLine(
  walk([
    { straight: 600 },
    { turn: "left", degrees: 180, radius: 40 },
    { straight: 300 },
    { turn: "left", degrees: 90, radius: 120 },
    { straight: 200 },
    { turn: "left", degrees: 90, radius: 25 },
  ]),
)

describe("why a plan chose what it did", () => {
  const car = carFromFiles("touring", files())
  const p = plan(car, track, "test")
  const { curves, gap } = explain(car, track, p)

  it("draws a curve for every setting it searched, its chosen value timed as the plan's lap", () => {
    expect(curves.map((c) => c.setting).sort()).toEqual(Object.keys(p.worth).sort())
    for (const c of curves) {
      expect(c.points[c.chosen]?.time, c.setting).toBeCloseTo(p.lapTime, 9)
      expect(c.points.length).toBeGreaterThan(1)
    }
  })

  it("times the car's own value on each curve as the plan's lap and that setting's worth", () => {
    for (const c of curves) {
      if (p.unoffered.includes(c.setting)) continue
      const own = p.lapTime + p.worth[c.setting]!
      expect(
        c.points.some((pt) => pt.time !== undefined && Math.abs(pt.time - own) < 1e-9),
        c.setting,
      ).toBe(true)
    }
  })

  // Within a tie of the fastest, the search keeps the value nearest the car's own.
  it("finds nothing on any curve faster than what the plan chose by more than a tie", () => {
    for (const c of curves)
      for (const point of c.points)
        if (point.time !== undefined)
          expect(point.time, `${c.setting} ${point.label}`).toBeGreaterThanOrEqual(p.lapTime - TIE)
  })

  it("times the gap to the car's own setup round the lap, ending at the lap times' difference", () => {
    expect(gap[0]).toEqual({ s: 0, seconds: 0 })
    expect(gap.at(-1)!.s).toBeCloseTo(track.length, 6)
    expect(gap.at(-1)!.seconds).toBeCloseTo(p.lapTime - p.baselineLapTime, 9)
    for (const [i, g] of gap.entries()) if (i > 0) expect(g.s).toBeGreaterThan(gap[i - 1]!.s)
  })

  it("times no gear choice that leaves the gears not falling, first to top", () => {
    // A third taller than the fixed second, 1.8, offered beside the legal ones.
    const tall = carFromFiles("touring", files({ "3rd.rto": `20//10|2.000\n${CAR["3rd.rto"]}` }))
    const third = explain(tall, track, plan(tall, track, "test")).curves.find(
      (c) => c.setting === "GEAR_3",
    )!
    expect(third.points[0]).toEqual({ label: "20//10 (2.000)" })
    expect(third.points.slice(1).every((pt) => pt.time !== undefined)).toBe(true)
  })
})
