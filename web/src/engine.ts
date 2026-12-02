/**
 * One run of the lap sim on a car and track the driver picked: what the
 * background worker does, as a plain function so it can be tested outside a
 * browser. A car or track the engine can't read is refused, with its reason;
 * anything else going wrong is a crash.
 */

import { type Car, carFromArchive, carFromFiles } from "../../src/car.js"
import { plan } from "../../src/plan.js"
import { type LapTrack, trackFromLine } from "../../src/track.js"
import type { Event, Inputs } from "./state.js"

/** A car as picked: its archive, or the files of its `data/` folder. */
export type CarData = { acd: Uint8Array } | { files: Map<string, Uint8Array> }

export interface Job {
  job: number
  inputs: Inputs
  car: CarData
  line: Uint8Array
}

export type Reply = Extract<Event, { kind: "reply" }>

export function run({ job, inputs, car, line }: Job): Reply {
  const reply = (result: Reply["result"]): Reply => ({ kind: "reply", job, inputs, result })
  const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
  let read: { car: Car; track: LapTrack }
  try {
    read = {
      car: "acd" in car ? carFromArchive(inputs.car, car.acd) : carFromFiles(inputs.car, car.files),
      track: trackFromLine(line),
    }
  } catch (e) {
    return reply({ ok: false, refused: true, message: message(e) })
  }
  try {
    return reply({ ok: true, plan: plan(read.car, read.track, inputs.track, inputs.options) })
  } catch (e) {
    return reply({
      ok: false,
      refused: false,
      message: `The search stopped: ${message(e)}. Try again, and if it keeps happening, please report it.`,
    })
  }
}
