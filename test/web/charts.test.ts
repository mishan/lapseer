import { describe, expect, it } from "vitest"

import { curveChart, flat, gapChart, stakes, tick, ticks } from "../../web/src/charts.js"

describe("the result's charts", () => {
  const curves = [
    {
      setting: "FINAL_GEAR_RATIO",
      chosen: 1,
      points: [{ label: "a", time: 90.3 }, { label: "b", time: 90 }, { label: "c" }],
    },
    {
      setting: "FRONT_BIAS",
      chosen: 0,
      points: [
        { label: "60%", time: 90 },
        { label: "65%", time: 90.05 },
      ],
    },
    { setting: "WING_1", chosen: 0, points: [{ label: "0", time: 90 }] },
  ]

  it("measures each value against the one chosen, and leaves out those that can't run", () => {
    expect(curveChart(curves[0]!)).toEqual({
      setting: "FINAL_GEAR_RATIO",
      name: "Final drive",
      chosen: 1,
      points: [
        { label: "a", slower: expect.closeTo(0.3, 9) },
        { label: "b", slower: 0 },
        { label: "c" },
      ],
    })
  })

  it("ranks the settings by the time between their fastest value and their slowest", () => {
    expect(stakes([curves[2]!, curves[1]!, curves[0]!])).toEqual([
      { setting: "FINAL_GEAR_RATIO", name: "Final drive", spread: expect.closeTo(0.3, 9) },
      { setting: "FRONT_BIAS", name: "Brake balance", spread: expect.closeTo(0.05, 9) },
      { setting: "WING_1", name: "Wing 1", spread: 0 },
    ])
  })

  it.each([
    [0, 0.3, [0, 0.1, 0.2, 0.3]],
    [-1.2, 0.05, [-1, -0.5, 0]],
    [0, 4.6, [0, 2, 4]],
    [0.5, 0.5, [0.5]],
  ])("puts round ticks across %d to %d", (low, high, want) => {
    expect(ticks(low, high)).toEqual(want)
  })

  it.each([
    [0, "0"],
    [0.05, "+0.05"],
    [-0.02, "−0.02"],
  ])("labels a tick at %d as %s", (v, want) => {
    expect(tick(v)).toBe(want)
  })

  it("finds the example curves flat only where every value laps alike", () => {
    expect(curves.map(flat)).toEqual([false, false, true])
  })

  it.each([
    ["alike to the thousandth", [90, 90.0004], true],
    ["a thousandth apart", [90, 90.001], false],
    // A value that can't run makes a difference, whatever the rest lap.
    ["alike, but for one that can't run", [90, undefined], false],
  ])("finds a setting whose values lap %s flat: %s", (_, times, want) => {
    const points = times.map((time, i) =>
      time === undefined ? { label: `${i}` } : { label: `${i}`, time },
    )
    expect(flat({ setting: "x", chosen: 0, points })).toBe(want)
  })

  it("puts the gap in kilometers", () => {
    expect(
      gapChart([
        { s: 0, seconds: 0 },
        { s: 1500, seconds: -0.2 },
      ]),
    ).toEqual([
      { km: 0, seconds: 0 },
      { km: 1.5, seconds: -0.2 },
    ])
  })
})
