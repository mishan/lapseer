/**
 * A car as the driver runs it: a saved setup's gearing, brake balance,
 * wings, anti-roll bars and differential as the car's own, so the search compares with the setup they race,
 * keeps to it where a choice gains nothing, and measures the gap from it.
 */

import { type Car, fromStored, type Range, type RatioSetting, type Suspension } from "./car.js"

/** On one of the range's steps, as the search offers them; float noise allowed. */
const offered = (r: Range, v: number) => {
  const steps = (v - r.min) / r.step
  return v >= r.min && v <= r.max && Math.abs(steps - Math.round(steps)) < 1e-6
}

/**
 * The car with `values`, a setup file's by section, as its own. A value that
 * names no choice the car offers is left as the car's own and listed in
 * `unread`, so the comparison says what it couldn't take.
 */
export function withBase(car: Car, values: Record<string, number>): { car: Car; unread: string[] } {
  const unread: string[] = []
  const choose = (s: RatioSetting, key: string): RatioSetting => {
    const v = values[key]
    // A setting the setup can't change, as wings and balance without a range are.
    if (v === undefined || !s.setting) return s
    const c = s.choices[v]
    if (!Number.isInteger(v) || !c) {
      unread.push(key)
      return s
    }
    return { ...s, own: c.ratio, default: v, snapped: false }
  }

  let gears = car.gears
  if (gears.kind === "each")
    gears = { ...gears, gears: gears.gears.map((g, i) => choose(g, `INTERNAL_GEAR_${i + 2}`)) }
  else if (values.GEARSET !== undefined) {
    const at = gears.sets.findIndex((s) => s.setting === values.GEARSET)
    if (at < 0) unread.push("GEARSET")
    else gears = { ...gears, own: gears.sets[at]!.ratios, default: at, snapped: false }
  }

  let brakes = car.brakes
  const bias = car.ranges.frontBias
  const percent = bias && values[bias.setting]
  if (bias && percent !== undefined) {
    if (offered(bias, percent)) brakes = { ...brakes, frontShare: percent / 100 }
    else unread.push(bias.setting)
  }

  const wings = car.wings.map((w) => {
    const range = w.setting
    const held = range && values[range.setting]
    if (!range || held === undefined) return w
    const angle = fromStored(range, held)
    if (!offered(range, angle)) {
      unread.push(range.setting)
      return w
    }
    return { ...w, angle }
  })

  const bar = (s: Suspension, range: Range | undefined): Suspension => {
    const held = range && values[range.setting]
    if (!range || held === undefined) return s
    const arb = fromStored(range, held)
    if (offered(range, arb)) return { ...s, arb }
    unread.push(range.setting)
    return s
  }
  const suspension = {
    front: bar(car.suspension.front, car.ranges.arbFront),
    rear: bar(car.suspension.rear, car.ranges.arbRear),
  }

  // Never searched, only taken from the driver's setup: DIFF_POWER in percent.
  let diff = car.diff
  const lock = (range: Range | undefined, key: "power" | "preload", scale: number) => {
    const held = range && values[range.setting]
    if (!range || held === undefined) return
    if (diff && offered(range, held)) diff = { ...diff, [key]: held * scale }
    else unread.push(range.setting)
  }
  lock(car.ranges.diffPower, "power", 1 / 100)
  lock(car.ranges.diffPreload, "preload", 1)

  return {
    car: {
      ...car,
      gears,
      final: choose(car.final, "FINAL_RATIO"),
      brakes,
      wings,
      suspension,
      ...(diff ? { diff } : {}),
    },
    unread,
  }
}
