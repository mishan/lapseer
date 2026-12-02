import type { PlanOptions } from "../../src/plan.js"

export type Unit = "none" | "laps" | "minutes"

/**
 * The options with the race's length set in `unit`: to `value`, or, with no
 * value, the length already set (10 when none). Laps are whole and at least
 * one, as the command line requires; a length of none or less clears it.
 */
export function withLength(options: PlanOptions, unit: Unit, value?: number): PlanOptions {
  const rest = { ...options }
  delete rest.raceLaps
  delete rest.raceMinutes
  if (unit === "none") return rest
  const length = value ?? options.raceLaps ?? options.raceMinutes ?? 10
  if (!(length > 0)) return rest
  return unit === "laps"
    ? { ...rest, raceLaps: Math.max(1, Math.round(length)) }
    : { ...rest, raceMinutes: length }
}
