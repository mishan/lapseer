import { expect, it } from "vitest"

import type { Plan } from "../../src/plan.js"
import { lap, rows } from "../../web/src/show.js"

it("names each setting as the setup screen does, gearing first, with the ratio chosen and what it's worth", () => {
  const plan = {
    values: {
      FUEL: 34,
      ARB_REAR: 2,
      WING_1: 4,
      ARB_FRONT: 32600,
      FRONT_BIAS: 78,
      FINAL_GEAR_RATIO: 11,
      GEAR_10: 1,
      GEAR_6: 12,
    },
    gearSet: 2,
    ratios: { gears: [3, 2, 1.6, 1.3, 1.1, 0.95, 0.9, 0.85, 0.8, 0.75], final: 4.1 },
    worth: { gearSet: 0.4, GEAR_6: 0.31, FINAL_GEAR_RATIO: 0.2, FRONT_BIAS: 0.05, WING_1: 0 },
  } as unknown as Plan
  expect(rows(plan)).toEqual([
    { setting: "Gear set", value: "set 2", worth: 0.4 },
    { setting: "Gear 6", value: "choice 12 (0.950)", worth: 0.31 },
    { setting: "Gear 10", value: "choice 1 (0.750)" },
    { setting: "Final drive", value: "choice 11 (4.100)", worth: 0.2 },
    { setting: "Brake balance", value: "78% front", worth: 0.05 },
    { setting: "Wing 1", value: "4", worth: 0 },
    { setting: "Front anti-roll bar", value: "32600" },
    { setting: "Rear anti-roll bar", value: "2" },
    { setting: "Fuel", value: "34 L" },
  ])
})

it.each([
  [89.778, "1:29.778"],
  [59.9999, "1:00.000"],
  [59.9994, "0:59.999"],
  [119.9996, "2:00.000"],
  [0, "0:00.000"],
])("writes a lap of %d s as %s, rounding across the minute", (seconds, shown) => {
  expect(lap(seconds)).toBe(shown)
})

it("marks a worth taken against a value of the car's the setup doesn't offer", () => {
  const plan = {
    values: { FINAL_GEAR_RATIO: 0, FRONT_BIAS: 79 },
    ratios: { gears: [], final: 4.18 },
    worth: { FINAL_GEAR_RATIO: -0.037, FRONT_BIAS: 0.15 },
    unoffered: ["FINAL_GEAR_RATIO"],
  } as unknown as Plan
  expect(rows(plan)).toEqual([
    { setting: "Final drive", value: "choice 0 (4.180)", worth: -0.037, unoffered: true },
    { setting: "Brake balance", value: "79% front", worth: 0.15 },
  ])
})
