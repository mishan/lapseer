import { expect, it } from "vitest"

import { withLength } from "../../web/src/race.js"

it.each([
  // Laps are whole, as the command line requires, at least one.
  [{}, "laps", 2.5, { raceLaps: 3 }],
  [{}, "laps", 0.2, { raceLaps: 1 }],
  [{ raceMinutes: 2.5 }, "laps", undefined, { raceLaps: 3 }],
  [{ raceLaps: 12, fuelRate: 150 }, "minutes", undefined, { raceMinutes: 12, fuelRate: 150 }],
  [{ raceMinutes: 20 }, "minutes", 25.5, { raceMinutes: 25.5 }],
  [{ raceLaps: 12, fuelRate: 150 }, "none", undefined, { fuelRate: 150 }],
  [{}, "laps", undefined, { raceLaps: 10 }],
  [{ raceLaps: 5 }, "laps", 0, {}],
  [{ raceLaps: 5 }, "laps", Number.NaN, {}],
] as const)("from %j, a race in %s of %d gives %j", (options, unit, value, expected) => {
  expect(withLength(options, unit, value)).toEqual(expected)
})
