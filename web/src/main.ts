/**
 * The page: the driver picks a car folder and a track folder, LapSeer searches
 * in a background worker, and the setup it finds downloads over one of the
 * driver's own. All the state lives in state.ts; this only turns what happens
 * into its events and carries out what it asks.
 */

import { fileValues, mergeSetup } from "../../src/plan.js"
import type { CarData, Job, Reply } from "./engine.js"
import { type CarPick, type Picked, pickCar, pickTrack, type TrackPick } from "./pick.js"
import { rows } from "./show.js"
import { type Effect, type Event as Act, initial, type State, update } from "./state.js"

let state: State = initial
let car: CarPick | undefined
let tracks: TrackPick[] = []
let track: TrackPick | undefined
let worker: Worker | undefined
const notes = { car: "", track: "", save: "" }
// The save form's choices, kept across renders.
const save: { base?: File; name: string } = { name: "lapseer" }

const app = document.getElementById("app")!

function dispatch(event: Act) {
  const out = update(state, event)
  state = out.state
  for (const effect of out.effects) void act(effect)
  render()
}

async function act(effect: Effect) {
  if (effect.kind === "stop") {
    worker?.terminate()
    worker = undefined
    return
  }
  const picked = { car, track }
  if (!picked.car || !picked.track) return
  let data: CarData
  let line: Uint8Array
  try {
    data =
      "acd" in picked.car
        ? { acd: new Uint8Array(await picked.car.acd.arrayBuffer()) }
        : {
            files: new Map(
              await Promise.all(
                [...picked.car.data].map(
                  async ([name, file]) => [name, new Uint8Array(await file.arrayBuffer())] as const,
                ),
              ),
            ),
          }
    line = new Uint8Array(await picked.track.line.arrayBuffer())
  } catch (e) {
    dispatch(failed(effect, `A picked file couldn't be read: ${(e as Error).message}`))
    return
  }
  // A newer job may have started while the files were read.
  if (state.job !== effect.job) return
  worker?.terminate()
  worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" })
  worker.onmessage = (e: MessageEvent<Reply>) => dispatch(e.data)
  worker.onerror = (e) => {
    e.preventDefault()
    dispatch(failed(effect, `The search stopped: ${e.message || "the worker failed"}`))
  }
  const job: Job = { job: effect.job, inputs: effect.inputs, car: data, line }
  worker.postMessage(job)
}

const failed = (effect: Extract<Effect, { kind: "start" }>, message: string): Act => ({
  kind: "reply",
  job: effect.job,
  inputs: effect.inputs,
  result: { ok: false, refused: false, message },
})

/** An element, its attributes and children, in one call. */
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Partial<Record<string, string | boolean | ((e: Event) => void)>> = {},
  ...children: (Node | string | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") el.addEventListener(k.slice(2), v as EventListener)
    else if (v === true) el.setAttribute(k, "")
    else if (typeof v === "string") el.setAttribute(k, v)
  }
  for (const c of children) if (c !== undefined && c !== false) el.append(c)
  return el
}

/** A button that opens a folder picker, turning its files into `Picked`. */
function folderPicker(label: string, onPick: (picked: Picked[]) => void) {
  const input = h("input", { type: "file", class: "visually-hidden", tabindex: "-1" })
  input.webkitdirectory = true
  input.addEventListener("change", () => {
    const files = [...(input.files ?? [])]
    onPick(files.map((file) => ({ path: file.webkitRelativePath || file.name, file })))
    input.value = ""
  })
  return h("span", {}, h("button", { type: "button", onclick: () => input.click() }, label), input)
}

function carSection() {
  return h(
    "section",
    {},
    h("h2", {}, "1. Car"),
    h(
      "div",
      { class: "row" },
      folderPicker("Choose the car's folder", (picked) => {
        const got = pickCar(picked)
        if ("error" in got) {
          notes.car = got.error
          render()
          return
        }
        notes.car = ""
        car = got
        // A setup for another car is no base for this one.
        delete save.base
        dispatch({ kind: "car", name: got.folder })
      }),
      car && h("span", { class: "chosen" }, car.folder),
    ),
    notes.car && h("p", { class: "error" }, notes.car),
    h(
      "p",
      { class: "hint" },
      "In your Assetto Corsa folder, under ",
      h("code", {}, "content\\cars"),
      ". Your browser asks to upload its files: they're read here, not sent anywhere.",
    ),
  )
}

function trackSection() {
  return h(
    "section",
    {},
    h("h2", {}, "2. Track"),
    h(
      "div",
      { class: "row" },
      folderPicker("Choose the track's folder", (picked) => {
        const got = pickTrack(picked)
        if ("error" in got) {
          notes.track = got.error
          render()
          return
        }
        notes.track = ""
        tracks = got
        track = got[0]
        dispatch({ kind: "track", name: trackName(got[0]!) })
      }),
      tracks.length > 1
        ? h(
            "select",
            {
              "aria-label": "Layout",
              onchange: (e) => {
                track = tracks[Number((e.target as HTMLSelectElement).value)]
                if (track) dispatch({ kind: "track", name: trackName(track) })
              },
            },
            ...tracks.map((t, i) =>
              h(
                "option",
                { value: String(i), ...(t === track ? { selected: true } : {}) },
                t.layout!,
              ),
            ),
          )
        : track && h("span", { class: "chosen" }, trackName(track)),
    ),
    notes.track && h("p", { class: "error" }, notes.track),
    h("p", { class: "hint" }, "Under ", h("code", {}, "content\\tracks"), "."),
  )
}

const trackName = (t: TrackPick) => (t.layout ? `${t.folder}/${t.layout}` : t.folder)

function raceSection() {
  const o = state.options
  const kind = o.raceMinutes !== undefined ? "minutes" : o.raceLaps !== undefined ? "laps" : "none"
  const set = (next: typeof o) => dispatch({ kind: "options", options: next })
  const number = (v: string) => (v.trim() === "" ? undefined : Number(v))
  const length = (value: number | undefined) => {
    const rest = { ...o }
    delete rest.raceLaps
    delete rest.raceMinutes
    if (value === undefined || !(value > 0)) return rest
    return kind === "minutes"
      ? { ...rest, raceMinutes: value }
      : { ...rest, raceLaps: Math.max(1, Math.round(value)) }
  }
  return h(
    "section",
    {},
    h("h2", {}, "3. Race (for fuel)"),
    h(
      "div",
      { class: "row" },
      h(
        "label",
        {},
        "Length",
        h(
          "select",
          {
            onchange: (e) => {
              const v = (e.target as HTMLSelectElement).value
              const n = o.raceLaps ?? o.raceMinutes ?? 10
              const rest = { ...o }
              delete rest.raceLaps
              delete rest.raceMinutes
              set(
                v === "laps"
                  ? { ...rest, raceLaps: n }
                  : v === "minutes"
                    ? { ...rest, raceMinutes: n }
                    : rest,
              )
            },
          },
          ...(["none", "laps", "minutes"] as const).map((k) =>
            h(
              "option",
              { value: k, ...(k === kind ? { selected: true } : {}) },
              k === "none" ? "no fuel" : k,
            ),
          ),
        ),
      ),
      kind !== "none" &&
        h("input", {
          type: "number",
          min: "1",
          "aria-label": `Race ${kind}`,
          value: String(o.raceLaps ?? o.raceMinutes ?? ""),
          onchange: (e) => set(length(number((e.target as HTMLInputElement).value))),
        }),
      kind !== "none" &&
        h(
          "label",
          {},
          "Fuel rate",
          h("input", {
            type: "number",
            min: "0",
            value: String(o.fuelRate ?? 100),
            onchange: (e) => {
              const v = number((e.target as HTMLInputElement).value)
              const rest = { ...o }
              delete rest.fuelRate
              set(v === undefined || v === 100 || !(v >= 0) ? rest : { ...rest, fuelRate: v })
            },
          }),
          "%",
        ),
    ),
  )
}

function runSection() {
  const ready = state.car !== undefined && state.track !== undefined
  const run = state.run
  return h(
    "section",
    {},
    h(
      "div",
      { class: "row" },
      ...(run.kind === "running"
        ? [
            h("span", { role: "status" }, "Searching, a few seconds…"),
            h("button", { type: "button", onclick: () => dispatch({ kind: "cancel" }) }, "Cancel"),
          ]
        : [
            h(
              "button",
              {
                type: "button",
                class: "primary",
                ...(ready ? {} : { disabled: true }),
                onclick: () => dispatch({ kind: "start" }),
              },
              run.kind === "found" ? "Search again" : "Find the setup",
            ),
          ]),
    ),
    run.kind === "failed" &&
      h(
        "p",
        { class: "error", role: "alert" },
        run.refused
          ? `LapSeer can't simulate this: ${run.message}`
          : `${run.message} Try again, and if it keeps happening, please report it.`,
      ),
    run.kind === "found" && results(run.plan, run.inputs.car, run.inputs.track),
  )
}

function results(
  plan: Extract<State["run"], { kind: "found" }>["plan"],
  carName: string,
  trackLabel: string,
) {
  const gain = plan.baselineLapTime - plan.lapTime
  const download = async () => {
    const { base, name } = save
    if (!base) {
      notes.save = "Choose one of your setups to start from first."
      render()
      return
    }
    try {
      const text = mergeSetup(await base.text(), fileValues(plan))
      const a = h("a", {
        href: URL.createObjectURL(new Blob([text], { type: "text/plain" })),
        download: `${name}.ini`,
      })
      a.click()
      URL.revokeObjectURL(a.href)
      notes.save = `Saved ${name}.ini. Put it in Documents\\Assetto Corsa\\setups\\${carName}\\${trackLabel.split("/")[0]}\\ and load it in the garage.`
    } catch (e) {
      notes.save = `That setup can't be written over: ${(e as Error).message}.`
    }
    render()
  }
  const baseInput = h("input", {
    type: "file",
    accept: ".ini",
    "aria-label": "One of your setups for this car",
    onchange: (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (file) save.base = file
      else delete save.base
    },
  })
  return h(
    "div",
    {},
    h(
      "p",
      {},
      h("span", { class: "lap" }, lap(plan.lapTime)),
      " ",
      gain > 0.0005
        ? h("span", { class: "gain" }, `${gain.toFixed(3)} s faster than the car's own setup`)
        : "the same as the car's own setup",
    ),
    h(
      "table",
      {},
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          h("th", {}, "Setting"),
          h("th", {}, "Set to"),
          h("th", { class: "num" }, "Worth a lap"),
        ),
      ),
      h(
        "tbody",
        {},
        ...rows(plan).map((r) =>
          h(
            "tr",
            {},
            h("td", {}, r.setting),
            h("td", {}, r.value),
            h("td", { class: "num" }, r.worth === undefined ? "" : `${r.worth.toFixed(3)} s`),
          ),
        ),
      ),
    ),
    plan.fuel &&
      h(
        "p",
        { class: "hint" },
        `Fuel for ${plan.fuel.laps} laps and one in reserve: ${plan.fuel.liters.toFixed(1)} L at ${plan.fuel.perLap.toFixed(2)} L a lap.`,
      ),
    h(
      "details",
      {},
      h("summary", {}, "What this assumes"),
      h("ul", {}, ...plan.assumptions.map((a) => h("li", {}, a))),
    ),
    h(
      "section",
      {},
      h("h2", {}, "4. Save it"),
      h(
        "p",
        { class: "hint" },
        "A setup file has to list every setting, so LapSeer writes these over one of your own: the game keeps whatever was loaded for any setting a file leaves out. No setup for this car yet? Save any, even the default, in the garage once.",
      ),
      h(
        "div",
        { class: "row" },
        h(
          "label",
          {},
          "Start from",
          baseInput,
          save.base && h("span", { class: "chosen" }, save.base.name),
        ),
        h(
          "label",
          {},
          "Name",
          h("input", {
            type: "text",
            value: save.name,
            oninput: (e) => (save.name = (e.target as HTMLInputElement).value.trim() || "lapseer"),
          }),
        ),
        h(
          "button",
          { type: "button", class: "primary", onclick: () => void download() },
          "Download setup",
        ),
      ),
      notes.save &&
        h(
          "p",
          { class: notes.save.startsWith("Saved") ? "hint" : "error", role: "status" },
          notes.save,
        ),
    ),
  )
}

const lap = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`

const header = app.querySelector("header")!
function render() {
  app.replaceChildren(header, carSection(), trackSection(), raceSection(), runSection())
}
render()
