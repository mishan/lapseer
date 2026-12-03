/**
 * The page's state and every way it changes, as one pure function, so what
 * the page shows can be checked against what was asked without a browser.
 * The page turns clicks, picks and worker replies into events, and carries
 * out the effects this returns.
 */

import type { Explained } from "../../src/explain.js"
import type { Plan, PlanOptions } from "../../src/plan.js"

/** What a run is of: a result belongs to exactly these. */
export interface Inputs {
  car: string
  track: string
  /** With the driver's setup's values as `base` when they gave one. */
  options: PlanOptions
  /** The name of the driver's setup it compares with. */
  yours?: string
}

/** One of the driver's setups: its name, and its values by section. */
export interface Yours {
  name: string
  values: Record<string, number>
}

export type Run =
  | { kind: "idle" }
  | { kind: "running"; job: number; inputs: Inputs }
  | { kind: "found"; job: number; inputs: Inputs; plan: Plan; explained?: Explained | null }
  | { kind: "failed"; job: number; inputs: Inputs; refused: boolean; message: string }

export interface State {
  car?: string
  track?: string
  options: PlanOptions
  /** The driver's setup to compare with; the car's default when none. */
  yours?: Yours
  /** The last job started; a reply to any other is stale. */
  job: number
  run: Run
}

export type Event =
  | { kind: "car"; name: string }
  | { kind: "track"; name: string }
  | { kind: "options"; options: PlanOptions }
  | { kind: "yours"; yours?: Yours }
  | { kind: "start" }
  | { kind: "cancel" }
  | {
      kind: "reply"
      job: number
      inputs: Inputs
      result: { ok: true; plan: Plan } | { ok: false; refused: boolean; message: string }
    }
  /** Why the plan chose what it did, which comes after the plan itself; null when it couldn't be worked out. */
  | { kind: "explained"; job: number; explained: Explained | null }

/** What the page must do: start the worker on a job, or stop the one running. */
export type Effect = { kind: "start"; job: number; inputs: Inputs } | { kind: "stop" }

export const initial: State = { options: {}, job: 0, run: { kind: "idle" } }

export function update(state: State, event: Event): { state: State; effects: Effect[] } {
  const stop: Effect[] = state.run.kind === "running" ? [{ kind: "stop" }] : []
  switch (event.kind) {
    case "car":
    case "track":
    case "options":
    case "yours": {
      const { yours: _, ...rest } = state
      // A setup is one car's: another car's is no setup to compare with.
      const drop = event.kind === "yours" || (event.kind === "car" && event.name !== state.car)
      const next: State = {
        ...(drop ? rest : state),
        ...(event.kind === "yours" && event.yours ? { yours: event.yours } : {}),
        ...(event.kind === "car" ? { car: event.name } : {}),
        ...(event.kind === "track" ? { track: event.name } : {}),
        ...(event.kind === "options" ? { options: event.options } : {}),
        // A result shown for a choice no longer selected would be a lie.
        run: { kind: "idle" },
      }
      return { state: next, effects: stop }
    }
    case "start": {
      if (state.car === undefined || state.track === undefined) return { state, effects: [] }
      const job = state.job + 1
      const inputs = current(state)!
      return {
        state: { ...state, job, run: { kind: "running", job, inputs } },
        effects: [...stop, { kind: "start", job, inputs }],
      }
    }
    case "explained": {
      const run = state.run
      // Only for the result it explains: a late one for an older job changes nothing.
      if (run.kind !== "found" || run.job !== event.job) return { state, effects: [] }
      return { state: { ...state, run: { ...run, explained: event.explained } }, effects: [] }
    }
    case "cancel":
      return { state: { ...state, run: { kind: "idle" } }, effects: stop }
    case "reply": {
      const run = state.run
      if (run.kind !== "running" || event.job !== run.job) return { state, effects: [] }
      // The worker answers for the inputs it was given, which must be these.
      const { inputs } = run
      if (!same(event.inputs, inputs))
        return {
          state: {
            ...state,
            run: {
              kind: "failed",
              job: run.job,
              inputs,
              refused: false,
              message: "the search answered for another choice",
            },
          },
          effects: [],
        }
      const done: Run = event.result.ok
        ? { kind: "found", job: run.job, inputs, plan: event.result.plan }
        : {
            kind: "failed",
            job: run.job,
            inputs,
            refused: event.result.refused,
            message: event.result.message,
          }
      return { state: { ...state, run: done }, effects: [] }
    }
  }
}

/** The inputs the page's choices make now, or none until both are chosen. */
export function current(state: State): Inputs | undefined {
  if (state.car === undefined || state.track === undefined) return undefined
  const { yours } = state
  return {
    car: state.car,
    track: state.track,
    options: yours ? { ...state.options, base: yours.values } : state.options,
    ...(yours ? { yours: yours.name } : {}),
  }
}

function same(a: Inputs, b: Inputs): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
