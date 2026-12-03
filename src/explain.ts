/**
 * Why a plan chose what it did, for drawing: each searched setting's lap
 * time at every value its setup offers, the rest as the plan set them; and
 * the time the plan gains on the car's own setup, round the lap.
 */

import { type Car, stored, fromStored } from "./car.js"
import { type Plan, type PlanOptions, searchOptions, theirs } from "./plan.js"
import { stepsOf } from "./search.js"
import { ownSetup, type Setup, simulate } from "./sim.js"
import type { LapTrack } from "./track.js"

export interface CurvePoint {
  label: string
  /** Seconds a lap; none where the value leaves the gears not falling, first to top. */
  time?: number
}

export interface Curve {
  /** The setup.ini section, or "gearSet". */
  setting: string
  points: CurvePoint[]
  /** Which point the plan chose. */
  chosen: number
}

export interface GapPoint {
  /** Meters from the start line. */
  s: number
  /** Seconds the plan is behind the car's own setup here; below none, ahead. */
  seconds: number
}

export interface Explained {
  curves: Curve[]
  gap: GapPoint[]
}

const falls = (gears: number[]) => gears.every((r, i) => i === 0 || r < gears[i - 1]!)
const ratio = (label: string, r: number) => (label ? `${label} (${r.toFixed(3)})` : r.toFixed(3))

export function explain(
  given: Car,
  track: LapTrack,
  plan: Plan,
  o: PlanOptions = {},
  every = 20,
): Explained {
  const options = searchOptions(o)
  const { car } = theirs(given, o)
  const setup = plan.ratios
  const time = (s: Setup) => (falls(s.gears) ? simulate(car, s, track, options).time : undefined)
  const curve = (
    setting: string,
    chosen: number,
    points: { label: string; setup: Setup }[],
  ): Curve => ({
    setting,
    chosen,
    points: points.map((p) => {
      const t = time(p.setup)
      return t === undefined ? { label: p.label } : { label: p.label, time: t }
    }),
  })
  const curves: Curve[] = []
  const { values } = plan

  if (car.gears.kind === "each")
    for (const [i, g] of car.gears.gears.entries())
      if (g.setting && g.setting in values)
        curves.push(
          curve(
            g.setting,
            values[g.setting]!,
            g.choices.map((c) => ({
              label: ratio(c.label, c.ratio),
              setup: { ...setup, gears: setup.gears.map((r, j) => (j === i ? c.ratio : r)) },
            })),
          ),
        )
  if (car.gears.kind === "sets" && plan.gearSet !== undefined)
    curves.push(
      curve(
        "gearSet",
        car.gears.sets.findIndex((set) => set.setting === plan.gearSet),
        car.gears.sets.map((set) => ({ label: set.name, setup: { ...setup, gears: set.ratios } })),
      ),
    )
  const final = car.final
  if (final.setting && final.setting in values)
    curves.push(
      curve(
        final.setting,
        values[final.setting]!,
        final.choices.map((c) => ({
          label: ratio(c.label, c.ratio),
          setup: { ...setup, final: c.ratio },
        })),
      ),
    )
  const bias = car.ranges.frontBias
  if (bias && bias.setting in values) {
    const steps = stepsOf(bias)
    curves.push(
      curve(
        bias.setting,
        nearest(steps, values[bias.setting]!),
        steps.map((percent) => ({
          label: `${percent}%`,
          setup: { ...setup, frontShare: percent / 100 },
        })),
      ),
    )
  }
  for (const wing of car.wings) {
    const range = wing.setting
    if (!range || !(range.setting in values)) continue
    const steps = stepsOf(range)
    curves.push(
      curve(
        range.setting,
        nearest(steps, fromStored(range, values[range.setting]!)),
        steps.map((angle) => ({
          label: `${stored(range, angle)}`,
          setup: { ...setup, wingAngles: { ...setup.wingAngles, [range.setting]: angle } },
        })),
      ),
    )
  }

  for (const [end, range] of [
    ["front", car.ranges.arbFront],
    ["rear", car.ranges.arbRear],
  ] as const) {
    if (!range || !(range.setting in values)) continue
    const steps = stepsOf(range)
    curves.push(
      curve(
        range.setting,
        nearest(steps, fromStored(range, values[range.setting]!)),
        steps.map((k) => ({
          label: `${stored(range, k)}`,
          setup: { ...setup, arb: { ...setup.arb!, [end]: k } },
        })),
      ),
    )
  }

  // Time to each point, summed as simulate sums a lap's, for both setups.
  const along = (s: Setup) => {
    const { speed } = simulate(car, s, track, options)
    const ds = track.length / speed.length
    const out = [0]
    for (let i = 0; i < speed.length; i++)
      out.push(out[i]! + ds / Math.max((speed[i]! + speed[(i + 1) % speed.length]!) / 2, 0.1))
    return { out, ds }
  }
  const mine = along(setup)
  const own = along(ownSetup(car))
  const gap: GapPoint[] = []
  const stride = Math.max(1, Math.round(every / mine.ds))
  for (let i = 0; i < mine.out.length; i += stride)
    gap.push({ s: i * mine.ds, seconds: mine.out[i]! - own.out[i]! })
  const last = mine.out.length - 1
  if (last % stride !== 0)
    gap.push({ s: last * mine.ds, seconds: mine.out[last]! - own.out[last]! })
  return { curves, gap }
}

function nearest(values: number[], value: number): number {
  let best = 0
  for (const [i, v] of values.entries())
    if (Math.abs(v - value) < Math.abs(values[best]! - value)) best = i
  return best
}
