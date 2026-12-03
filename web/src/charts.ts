/**
 * What the result's charts draw, worked out apart from drawing it: each
 * setting's lap time against its values, how much each setting is worth
 * getting right, and the time gained on the car's own setup round the lap.
 */

import type { Curve, GapPoint } from "../../src/explain.js"
import { settingName } from "./show.js"

export interface CurveChart {
  setting: string
  name: string
  /** Seconds slower than the plan's choice, per value; none where it can't run. */
  points: { label: string; slower?: number }[]
  chosen: number
}

/** A curve as seconds slower than what the plan chose, which sits at none. */
export function curveChart(curve: Curve): CurveChart {
  const at = curve.points[curve.chosen]?.time ?? 0
  return {
    setting: curve.setting,
    name: settingName(curve.setting),
    chosen: curve.chosen,
    points: curve.points.map((p) =>
      p.time === undefined ? { label: p.label } : { label: p.label, slower: p.time - at },
    ),
  }
}

export interface Stake {
  setting: string
  name: string
  /** Seconds between the setting's fastest value and its slowest, the rest as chosen. */
  spread: number
}

/** The settings by what's at stake in each, the most first. */
export function stakes(curves: readonly Curve[]): Stake[] {
  return curves
    .map((c) => {
      const times = c.points.flatMap((p) => (p.time === undefined ? [] : [p.time]))
      return {
        setting: c.setting,
        name: settingName(c.setting),
        spread: times.length > 1 ? Math.max(...times) - Math.min(...times) : 0,
      }
    })
    .sort((a, b) => b.spread - a.spread || a.name.localeCompare(b.name))
}

/** A setting whose every value laps alike, to the thousandth shown: nothing to chart. */
export const flat = (curve: Curve) =>
  curve.points.every((p) => p.time !== undefined) && (stakes([curve])[0]?.spread ?? 0) < 0.0005

/** Round ticks across [low, high], about `count` of them: steps of 1, 2 or 5 a power of ten. */
export function ticks(low: number, high: number, count = 4): number[] {
  if (!(high > low)) return [low]
  const rough = (high - low) / count
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 2, 5, 10].find((m) => m * power >= rough) ?? 10) * power
  const out: number[] = []
  for (let v = Math.ceil(low / step) * step; v <= high + step * 1e-9; v += step)
    out.push(Number(v.toPrecision(12)))
  return out
}

/** A tick's label, signed: seconds slower or ahead read the same both ways. */
export const tick = (v: number) => (v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}`)

/** The gap in kilometers and seconds, for a line from the start to the finish. */
export function gapChart(gap: readonly GapPoint[]) {
  return gap.map((g) => ({ km: g.s / 1000, seconds: g.seconds }))
}
