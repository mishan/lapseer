import { describe, expect, it } from "vitest"

import { withBase } from "../src/base.js"
import { carFromFiles } from "../src/car.js"
import { explain } from "../src/explain.js"
import { fileValues, mergeSetup, plan, readSetup } from "../src/plan.js"
import { ownSetup, simulate } from "../src/sim.js"
import { trackFromLine } from "../src/track.js"
import { CAR } from "./support/car-files.js"
import { walk } from "./support/fast-lane.js"

const files = new Map(
  Object.entries(CAR).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, "latin1"))]),
)
const car = carFromFiles("touring", files)
const track = trackFromLine(
  walk([
    { straight: 600 },
    { turn: "left", degrees: 180, radius: 40 },
    { straight: 300 },
    { turn: "left", degrees: 90, radius: 25 },
  ]),
)
const SAVED =
  "[CAR]\r\nMODEL=touring\r\n\r\n[front_bias]\r\nVALUE=80 ; the driver's\r\n[WING_1]\r\nVALUE=3\r\nVALUE=7\r\n[TYRES]\r\nVALUE=x\r\n[INTERNAL_GEAR_4]\r\nVALUE= ; not chosen\r\n"

describe("a saved setup", () => {
  it("reads as the game does: any case, comments cut, the last value counting, nothing that isn't a number", () => {
    expect(readSetup(SAVED)).toEqual({ FRONT_BIAS: 80, WING_1: 7 })
  })

  it("reads back every value a merged setup was given", () => {
    const p = plan(car, track, "test")
    expect(readSetup(mergeSetup(SAVED, fileValues(p)))).toMatchObject(fileValues(p))
  })
})

describe("comparing with the driver's setup", () => {
  const found = plan(car, track, "test")
  const values = fileValues(found)

  it("makes its gearing, balance, wings and bars the car's own", () => {
    const { car: theirs, unread } = withBase(car, values)
    expect(unread).toEqual([])
    expect(ownSetup(theirs)).toEqual({ gears: found.ratios.gears, final: found.ratios.final })
    expect(theirs.brakes.frontShare).toBeCloseTo(found.values.FRONT_BIAS! / 100, 9)
    expect(theirs.wings.find((w) => w.setting)?.angle).toBe(found.values.WING_1)
    expect([theirs.suspension.front.arb, theirs.suspension.rear.arb]).toEqual([
      found.ratios.arb!.front,
      found.ratios.arb!.rear,
    ])
  })

  // Within a tie the search keeps the car's own, so the best setup, given as the driver's, is found again.
  it("finds nothing to change in a setup that's already the best, and measures the gap from it", () => {
    const again = plan(withBase(car, values).car, track, "test")
    expect(again.values).toEqual(found.values)
    expect(again.baselineLapTime).toBeCloseTo(found.lapTime, 9)
    for (const w of Object.values(again.worth)) expect(w).toBeCloseTo(0, 9)
  })

  it("compares with the driver's setup when the options give it, and says what it couldn't read", () => {
    const given = plan(car, track, "test", { base: values })
    expect(given.baselineLapTime).toBeCloseTo(found.lapTime, 9)
    const odd = plan(car, track, "test", { base: { ...values, FRONT_BIAS: 50 } })
    expect(odd.assumptions).toContain(
      "your setup's FRONT_BIAS isn't one the car offers; compared with the car's own",
    )
  })

  it("explains against the driver's setup: no gap from a setup that's already the best", () => {
    const given = plan(car, track, "test", { base: values })
    const { gap } = explain(car, track, given, { base: values })
    for (const g of gap) expect(g.seconds).toBeCloseTo(0, 9)
  })

  it("times the car's default against a setup it would change", () => {
    const own = simulate(car, ownSetup(car), track, {}).time
    expect(plan(withBase(car, {}).car, track, "test").baselineLapTime).toBeCloseTo(own, 9)
  })

  it("says it couldn't take a differential the car's files don't have", () => {
    const { diff: _, ...open } = car
    expect(withBase(open, { DIFF_POWER: 60 }).unread).toEqual(["DIFF_POWER"])
  })

  it("takes the differential from the driver's setup, its lock in percent", () => {
    const { car: theirs, unread } = withBase(car, { DIFF_POWER: 60, DIFF_PRELOAD: 80 })
    expect([theirs.diff, unread]).toEqual([{ power: 0.6, preload: 80 }, []])
  })

  it("passes over a value for a setting the setup can't change", () => {
    // The fixture's second gear has no setup choices.
    expect(withBase(car, { INTERNAL_GEAR_3: 1 })).toEqual({ car, unread: [] })
  })

  it.each([
    ["a gear choice past the list", { INTERNAL_GEAR_4: 9 }, "INTERNAL_GEAR_4"],
    ["a final drive that isn't a choice", { FINAL_RATIO: 1.5 }, "FINAL_RATIO"],
    ["a balance outside its range", { FRONT_BIAS: 50 }, "FRONT_BIAS"],
    ["a wing outside its range", { WING_1: 40 }, "WING_1"],
    ["a balance between its steps", { FRONT_BIAS: 80.5 }, "FRONT_BIAS"],
    ["a wing between its steps", { WING_1: 7.5 }, "WING_1"],
    ["a bar between its steps", { ARB_FRONT: 12_345 }, "ARB_FRONT"],
    ["a bar past its range", { ARB_REAR: 18_000 }, "ARB_REAR"],
    ["a differential lock between its steps", { DIFF_POWER: 55 }, "DIFF_POWER"],
    ["a preload past its range", { DIFF_PRELOAD: 120 }, "DIFF_PRELOAD"],
  ])("leaves %s as the car's own, and says so", (_, given, key) => {
    const { car: theirs, unread } = withBase(car, given)
    expect(unread).toEqual([key])
    expect(theirs).toEqual(car)
  })
})

describe("a wing the setup holds by its click", () => {
  // Steps of two degrees, so a click and an angle differ.
  const clicked = carFromFiles(
    "touring",
    new Map(
      Object.entries({
        ...CAR,
        "setup.ini": CAR["setup.ini"]!.replace(
          "[WING_1]\nMIN=0\nMAX=10\nSTEP=1",
          "[WING_1]\nMIN=0\nMAX=10\nSTEP=2\nSHOW_CLICKS=2",
        ),
      }).map(([k, v]) => [k, Uint8Array.from(Buffer.from(v, "latin1"))]),
    ),
  )
  const found = plan(clicked, track, "test")

  it("saves the click, and reads it back as the angle", () => {
    const angle = found.ratios.wingAngles!.WING_1!
    expect(angle).toBeGreaterThan(0)
    expect(fileValues(found).WING_1).toBe(angle / 2)
    const { car: theirs, unread } = withBase(clicked, fileValues(found))
    expect(unread).toEqual([])
    expect(theirs.wings.find((w) => w.setting)?.angle).toBe(angle)
  })

  it("labels the wing's curve by click, the plan's own at the chosen point", () => {
    const wing = explain(clicked, track, found).curves.find((c) => c.setting === "WING_1")!
    expect(wing.points.map((p) => p.label)).toEqual(["0", "1", "2", "3", "4", "5"])
    expect(wing.points[wing.chosen]!.label).toBe(String(found.values.WING_1))
    expect(wing.points[wing.chosen]!.time).toBeCloseTo(found.lapTime, 9)
  })

  // 6 is an angle the wing offers, but no click.
  it("leaves a click past its last as the car's own, and says so", () => {
    expect(withBase(clicked, { WING_1: 6 })).toEqual({ car: clicked, unread: ["WING_1"] })
  })
})

describe("the differential in a plan", () => {
  it("says what locking it would gain, timed as a lap with it locked on the plan's options", () => {
    const o = { understeer: 0.2, fuel: 10 }
    const p = plan(car, track, "test", o)
    const locked = { ...car, diff: { power: 1, preload: 40 } }
    const gain = p.lapTime - simulate(locked, p.ratios, track, o).time
    expect(gain).toBeGreaterThan(0.0005)
    expect(p.assumptions).toContain(
      `the differential as set, 30% locking under power and 40 N m preload; locked, the lap would be ${gain.toFixed(3)} s quicker, but a locked differential pushes wide under power, which the sim can't feel`,
    )
  })

  it.each([
    [
      "where locking it gains nothing",
      { ...car, diff: { power: 0.99, preload: 5000 } },
      "the differential as set, 99% locking under power and 5000 N m preload; locking it would gain nothing here",
    ],
    [
      "where all-wheel drive leaves it out",
      { ...car, drive: "AWD" as const },
      "all-wheel drive's differentials left out: each driven tire pulls with its own grip",
    ],
  ])("says so %s", (_, given, said) => {
    expect(plan(given, track, "test").assumptions).toContain(said)
  })
})
