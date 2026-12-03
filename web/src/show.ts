/** A plan as a driver reads it: each setting by the name the setup screen gives it. */

import type { Plan } from "../../src/plan.js"

export interface Row {
  setting: string
  value: string
  /** Seconds a lap this choice gains over the car's own; none for fuel. */
  worth?: number
  /** The car's own value, which `worth` is against, isn't one its setup offers. */
  unoffered?: true
}

/** A setting by the name the setup screen gives it, from its setup.ini section. */
export function settingName(key: string): string {
  const gear = /^GEAR_(\d+)$/.exec(key)
  const wing = /^WING_(\d+)$/.exec(key)
  if (gear) return `Gear ${gear[1]}`
  if (wing) return `Wing ${wing[1]}`
  return (
    {
      gearSet: "Gear set",
      FINAL_GEAR_RATIO: "Final drive",
      FRONT_BIAS: "Brake balance",
      FUEL: "Fuel",
      ARB_FRONT: "Front anti-roll bar",
      ARB_REAR: "Rear anti-roll bar",
    }[key] ?? key
  )
}

const ratio = (r: number | undefined) => (r === undefined ? "" : ` (${r.toFixed(3)})`)

export function rows(p: Plan): Row[] {
  const out: Row[] = []
  const worth = (key: string) =>
    p.worth[key] === undefined
      ? {}
      : { worth: p.worth[key], ...(p.unoffered?.includes(key) ? { unoffered: true as const } : {}) }
  if (p.gearSet !== undefined)
    out.push({ setting: "Gear set", value: `set ${p.gearSet}`, ...worth("gearSet") })
  const ordered = Object.entries(p.values).sort(
    ([a], [b]) => order(a) - order(b) || a.localeCompare(b, "en", { numeric: true }),
  )
  for (const [key, value] of ordered) {
    const gear = /^GEAR_(\d+)$/.exec(key)
    const wing = /^WING_(\d+)$/.exec(key)
    const row = gear
      ? {
          setting: `Gear ${gear[1]}`,
          value: `choice ${value}${ratio(p.ratios.gears[Number(gear[1]) - 1])}`,
        }
      : key === "FINAL_GEAR_RATIO"
        ? { setting: "Final drive", value: `choice ${value}${ratio(p.ratios.final)}` }
        : key === "FRONT_BIAS"
          ? { setting: "Brake balance", value: `${value}% front` }
          : key === "FUEL"
            ? { setting: "Fuel", value: `${value} L` }
            : wing
              ? { setting: `Wing ${wing[1]}`, value: `${value}` }
              : { setting: settingName(key), value: `${value}` }
    out.push({ ...row, ...(key === "FUEL" ? {} : worth(key)) })
  }
  return out
}

/** Gearing first, as the setup screen lists it, then brakes, wings, fuel. */
function order(key: string): number {
  if (/^GEAR_/.test(key)) return 0
  if (key === "FINAL_GEAR_RATIO") return 1
  if (key === "FRONT_BIAS") return 2
  if (/^WING_/.test(key)) return 3
  if (key === "FUEL") return 5
  return 4
}

/** m:ss.sss, rounded to the millisecond first so 59.9999 s reads 1:00.000. */
export function lap(seconds: number): string {
  const ms = Math.round(seconds * 1000)
  return `${Math.floor(ms / 60_000)}:${((ms % 60_000) / 1000).toFixed(3).padStart(6, "0")}`
}
