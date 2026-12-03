import { describe, expect, it } from "vitest"

import type { Plan } from "../../src/plan.js"
import { current, type Event, initial, type State, update } from "../../web/src/state.js"

const plan = (lapTime: number) => ({ lapTime }) as Plan

describe("the page's state", () => {
  it("runs the chosen car and track, and shows the answer for them", () => {
    let s = initial
    for (const e of [
      { kind: "car", name: "volvo" },
      { kind: "track", name: "daytona" },
    ] as Event[])
      s = update(s, e).state
    const started = update(s, { kind: "start" })
    expect(started.effects).toEqual([
      { kind: "start", job: 1, inputs: { car: "volvo", track: "daytona", options: {} } },
    ])
    const done = update(started.state, {
      kind: "reply",
      job: 1,
      inputs: { car: "volvo", track: "daytona", options: {} },
      result: { ok: true, plan: plan(53.2) },
    }).state
    expect(done.run).toMatchObject({ kind: "found", plan: { lapTime: 53.2 } })
  })

  it("starts nothing until both a car and a track are chosen", () => {
    const s = update(update(initial, { kind: "car", name: "volvo" }).state, { kind: "start" })
    expect(s.effects).toEqual([])
    expect(s.state.run.kind).toBe("idle")
  })

  it("shows nothing a worker answers for another choice than its job's", () => {
    let s: State = { ...initial, car: "volvo", track: "daytona" }
    s = update(s, { kind: "start" }).state
    s = update(s, {
      kind: "reply",
      job: 1,
      inputs: { car: "civic", track: "daytona", options: {} },
      result: { ok: true, plan: plan(1) },
    }).state
    expect(s.run).toMatchObject({ kind: "failed", refused: false })
  })

  it("never shows an answer for anything but the current choice, over any interleaving", () => {
    let seed = 11
    const r = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!
    let found = 0
    for (let run = 0; run < 300; run++) {
      let s = initial
      // What the worker was last told to run, as it would echo it.
      const started = new Map<number, ReturnType<typeof current>>()
      let running = false
      for (let step = 0; step < 40; step++) {
        const roll = r()
        const event: Event =
          roll < 0.15
            ? { kind: "car", name: pick(["volvo", "civic"]) }
            : roll < 0.3
              ? { kind: "track", name: pick(["daytona", "laguna"]) }
              : roll < 0.35
                ? { kind: "options", options: pick([{}, { raceLaps: 10 }]) }
                : roll < 0.4
                  ? pick<Event>([
                      { kind: "yours" },
                      { kind: "yours", yours: { name: "mine", values: { FRONT_BIAS: 70 } } },
                      { kind: "yours", yours: { name: "other", values: { FRONT_BIAS: 75 } } },
                    ])
                  : roll < 0.55
                    ? { kind: "start" }
                    : roll < 0.6
                      ? { kind: "cancel" }
                      : roll < 0.7
                        ? {
                            kind: "explained",
                            job: pick([...started.keys(), s.job, s.job + 1]),
                            explained: { curves: [], gap: [{ s: 0, seconds: r() }] },
                          }
                        : (() => {
                            // A reply to any job ever started, late or not.
                            const job = pick([...started.keys(), s.job, s.job + 1])
                            const inputs = started.get(job) ?? { car: "x", track: "y", options: {} }
                            return {
                              kind: "reply" as const,
                              job,
                              inputs,
                              result:
                                r() < 0.7
                                  ? { ok: true as const, plan: plan(r()) }
                                  : { ok: false as const, refused: r() < 0.5, message: "no" },
                            }
                          })()
        const before = s
        const out = update(s, event)
        s = out.state
        for (const e of out.effects) {
          if (e.kind === "start") {
            expect(e.job).toBe(s.job)
            expect(e.job).toBeGreaterThan(before.job)
            started.set(e.job, e.inputs)
            running = true
          } else running = false
        }
        // A job left without its answer, or replaced by a new one, is always stopped first.
        const replaced =
          s.run.kind === "running" && before.run.kind === "running" && s.run.job !== before.run.job
        if (
          before.run.kind === "running" &&
          ((s.run.kind !== "running" && event.kind !== "reply") || replaced)
        )
          expect(out.effects[0]).toEqual({ kind: "stop" })
        if (event.kind === "yours") expect(s.yours).toEqual(event.yours)
        // A setup is one car's: choosing another car forgets it.
        if (event.kind === "car" && event.name !== before.car) expect(s.yours).toBeUndefined()
        // An explanation joins only the result of the job it came from.
        if (s.run.kind !== "found") expect(s.run).not.toHaveProperty("explained")
        if (
          s.run.kind === "found" &&
          s.run.explained &&
          s.run.explained !== (before.run.kind === "found" ? before.run.explained : undefined)
        )
          expect(event).toMatchObject({ kind: "explained", job: s.run.job })
        if (s.run.kind === "found" || s.run.kind === "failed") {
          // Only its own job's reply ends a run: a late one changes nothing.
          if (s.run !== before.run && event.kind !== "explained")
            expect(event).toMatchObject({ kind: "reply", job: s.run.job })
          expect(s.run.job).toBe(s.job)
          expect(s.run.inputs).toEqual(current(s))
          // Searched against the driver's setup chosen, by its values.
          expect(s.run.inputs.options.base).toEqual(s.yours?.values)
          expect(s.run.inputs.yours).toBe(s.yours?.name)
          expect(s.run.inputs).toEqual(started.get(s.run.job))
          if (s.run.kind === "found") found++
        }
        if (s.run.kind === "running") expect(running).toBe(true)
      }
    }
    expect(found).toBeGreaterThan(100)
  })
})
