/**
 * The page. Served by telemetrist, it lists the installed cars and tracks and
 * saves through telemetrist; anywhere else, the driver picks a car folder and
 * a track folder and downloads the setup. Either way LapSeer searches in a
 * background worker. The run's state lives in state.ts; this turns what
 * happens into its events and carries out what it asks.
 */

import { parseIni } from "ac-cardata/core"
import { fileValues, mergeSetup, readSetup } from "../../src/plan.js"
import type { CarData, Explaining, Job, Reply } from "./engine.js"
// Inlined, so the worker runs from a blob: URL and inherits the page's CSP:
// a worker loaded from its own file takes the CSP of that file's response,
// and GitHub Pages sends none.
import EngineWorker from "./engine.worker.ts?worker&inline"
import { type CarPick, type Picked, pickCar, pickTrack, type TrackPick } from "./pick.js"
import { type Unit, withLength } from "./race.js"
import { TIE } from "../../src/pick.js"
import { whyCharts } from "./charts-dom.js"
import { lap, rows } from "./show.js"
import { type Effect, type Event as Act, initial, type State, update } from "./state.js"
import {
  type CarEntry,
  type Client,
  client,
  detect,
  type Found,
  type TrackEntry,
} from "./telemetrist.js"

let state: State = initial
let car: CarPick | undefined
let tracks: TrackPick[] = []
let track: TrackPick | undefined
let worker: Worker | undefined
const notes = { car: "", track: "", save: "", yours: "" }
/** The driver's setups being read, which the search must wait for: a count, as a car change can start one before the last ends. */
let reading = 0
/** Advanced by each setup chosen and each car or track folder changed: a read that finds it moved is stale. */
let yoursRead = 0
/** The setup to save over, chosen where telemetrist can't hand one over to compare with. */
let over: string | undefined
// The save form's choices, kept across renders.
const save: { base?: File; name: string } = { name: "lapseer" }

/** Who serves the page, once known: telemetrist, or none, and the driver picks folders. */
let source: Found | { kind: "detecting" } = { kind: "detecting" }
let tel: Client | undefined
let catalog: { cars: CarEntry[]; tracks: TrackEntry[] } | undefined
/** The driver's setups for the chosen car and track, and whether telemetrist can save them. */
let saving:
  | {
      key: string
      setups: string[]
      ranges: boolean
      error?: string
    }
  | undefined
/**
 * A save to telemetrist in flight. Not on `saving`, which a lookup replaces:
 * a flag there would be lost with it, and let a second save start.
 */
let busy = false
/** Why telemetrist couldn't be used, in its own words, when it said. */
let startError = ""
const telemetrist = () => source.kind === "telemetrist" && tel !== undefined

const app = document.getElementById("app")!
// Outside what render() replaces, so screen readers hear each change once.
const live = document.getElementById("announce")!

function dispatch(event: Act) {
  const before = state.run
  const out = update(state, event)
  state = out.state
  // A save note is about the result it was saved from.
  if (event.kind !== "reply" && event.kind !== "cancel" && event.kind !== "explained")
    notes.save = ""
  for (const effect of out.effects) void act(effect)
  const run = state.run
  if (run !== before)
    live.textContent =
      run.kind === "running"
        ? "Searching."
        : run.kind === "found"
          ? `Lap time ${lap(run.plan.lapTime)}. ${gainText(run.plan, run.inputs.yours)}.`
          : run.kind === "failed"
            ? failure(run)
            : ""
  render()
}

async function act(effect: Effect) {
  if (effect.kind === "stop") {
    worker?.terminate()
    worker = undefined
    return
  }
  let data: CarData
  let line: Uint8Array
  if (tel && source.kind === "telemetrist") {
    const [folder, layout] = split(effect.inputs.track)
    try {
      ;[data, line] = await Promise.all([tel.car(effect.inputs.car), tel.line(folder, layout)])
    } catch (e) {
      dispatch(
        failed(effect, `telemetrist couldn't hand over the car or track: ${(e as Error).message}`),
      )
      return
    }
    return run(effect, data, line)
  }
  const picked = { car, track }
  if (!picked.car || !picked.track) return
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
  } catch {
    // Most often the file changed, or a cloud copy went offline, after the pick:
    // the browser's handle to it is stale, so reading it again fails the same way.
    dispatch(
      failed(
        effect,
        "A picked file couldn't be read: it may have changed since you picked it. Pick its folder again.",
      ),
    )
    return
  }
  return run(effect, data, line)
}

function run(effect: Extract<Effect, { kind: "start" }>, data: CarData, line: Uint8Array) {
  // The job may have been cancelled or replaced while the files were read.
  if (state.run.kind !== "running" || state.run.job !== effect.job) return
  worker?.terminate()
  try {
    worker = new EngineWorker()
  } catch (e) {
    worker = undefined
    dispatch(failed(effect, `The search couldn't start: ${(e as Error).message}.`))
    return
  }
  worker.onmessage = (e: MessageEvent<Reply | Explaining>) => dispatch(e.data)
  worker.onerror = (e) => {
    e.preventDefault()
    dispatch(failed(effect, `The search stopped: ${e.message || "its worker failed to start"}.`))
    // After the plan, a crash ends only the explaining.
    dispatch({ kind: "explained", job: effect.job, explained: null })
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
  return h(
    "span",
    {},
    h("button", { type: "button", "data-id": label, onclick: () => input.click() }, label),
    input,
  )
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
        // A setup for another car is no base for this one.
        if (got.folder !== car?.folder) {
          delete save.base
          notes.yours = ""
          yoursRead++
        }
        car = got
        dispatch({ kind: "car", name: got.folder })
      }),
      car && h("span", { class: "chosen" }, car.folder),
    ),
    notes.car && h("p", { class: "error", role: "alert" }, notes.car),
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
              "data-id": "layout",
              onchange: (e) => {
                track = tracks[Number((e.target as HTMLSelectElement).value)]
                if (track) dispatch({ kind: "track", name: trackName(track) })
              },
            },
            ...tracks.map((t, i) =>
              h(
                "option",
                { value: String(i), ...(t === track ? { selected: true } : {}) },
                t.layout ?? "the track's own",
              ),
            ),
          )
        : track && h("span", { class: "chosen" }, trackName(track)),
    ),
    notes.track && h("p", { class: "error", role: "alert" }, notes.track),
    h("p", { class: "hint" }, "Under ", h("code", {}, "content\\tracks"), "."),
  )
}

const trackName = (t: { folder: string; layout?: string | undefined }) =>
  t.layout ? `${t.folder}/${t.layout}` : t.folder
/** A track's name as the run knows it, back into its folder and layout. */
const split = (name: string): [string, string | undefined] => {
  const [folder, layout] = name.split("/")
  return [folder!, layout]
}

function raceSection() {
  const o = state.options
  const kind = o.raceMinutes !== undefined ? "minutes" : o.raceLaps !== undefined ? "laps" : "none"
  const set = (next: typeof o) => dispatch({ kind: "options", options: next })
  const number = (v: string) => (v.trim() === "" ? undefined : Number(v))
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
            "data-id": "length",
            onchange: (e) => set(withLength(o, (e.target as HTMLSelectElement).value as Unit)),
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
          "data-id": "race",
          value: String(o.raceLaps ?? o.raceMinutes ?? ""),
          // An emptied box clears the race, as a length of none.
          onchange: (e) =>
            set(withLength(o, kind, number((e.target as HTMLInputElement).value) ?? 0)),
        }),
      kind !== "none" &&
        h(
          "label",
          {},
          "Fuel rate",
          h("input", {
            type: "number",
            min: "0",
            "data-id": "rate",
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

/** The driver's margin against oversteer, which a steady-state lap can't feel. */
function marginField() {
  const o = state.options
  return h(
    "div",
    { class: "row" },
    h(
      "label",
      {},
      "Keep the rear this much grippier",
      h("input", {
        type: "number",
        min: "0",
        "data-id": "understeer",
        value: String(Number(((o.understeer ?? 0) * 100).toPrecision(6))),
        onchange: (e) => {
          const raw = (e.target as HTMLInputElement).value
          const v = raw.trim() === "" ? 0 : Number(raw)
          const rest = { ...o }
          delete rest.understeer
          dispatch({ kind: "options", options: v > 0 ? { ...rest, understeer: v / 100 } : rest })
        },
      }),
      "%",
    ),
  )
}

function runSection() {
  const ready = state.car !== undefined && state.track !== undefined && reading === 0
  const run = state.run
  return h(
    "section",
    {},
    yoursChoice(),
    marginField(),
    h(
      "div",
      { class: "row" },
      ...(run.kind === "running"
        ? [
            h("span", { role: "status" }, "Searching, a few seconds…"),
            h(
              "button",
              { type: "button", "data-id": "run", onclick: () => dispatch({ kind: "cancel" }) },
              "Cancel",
            ),
          ]
        : [
            h(
              "button",
              {
                type: "button",
                class: "primary",
                "data-id": "run",
                ...(ready ? {} : { disabled: true }),
                onclick: () => dispatch({ kind: "start" }),
              },
              run.kind === "found" ? "Search again" : "Find the setup",
            ),
          ]),
    ),
    !ready && reading === 0 && h("p", { class: "hint" }, "Choose a car and a track first."),
    run.kind === "failed" && h("p", { class: "error" }, failure(run)),
    run.kind === "found" && results(run.plan, run.inputs.car, run.inputs.track, run.inputs.yours),
    run.kind === "found" &&
      (run.explained
        ? whyCharts(run.explained.curves, run.explained.gap, TIE, against(run.inputs.yours))
        : run.explained === null
          ? h("p", { class: "hint" }, "LapSeer couldn't work out why these. The setup stands.")
          : h("p", { class: "hint", role: "status" }, "Working out why these…")),
  )
}

function results(
  plan: Extract<State["run"], { kind: "found" }>["plan"],
  carName: string,
  trackLabel: string,
  yours: string | undefined,
) {
  const gain = plan.baselineLapTime - plan.lapTime
  return h(
    "div",
    {},
    h(
      "p",
      {},
      h("span", { class: "lap" }, lap(plan.lapTime)),
      " ",
      gain > 0.0005 ? h("span", { class: "gain" }, gainText(plan, yours)) : gainText(plan, yours),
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
            h(
              "td",
              { class: "num" },
              r.worth === undefined
                ? ""
                : `${Math.abs(r.worth) < 0.0005 ? "none" : `${r.worth.toFixed(3)} s`}${r.unoffered ? " *" : ""}`,
            ),
          ),
        ),
      ),
    ),
    rows(plan).some((r) => r.unoffered) &&
      h(
        "p",
        { class: "hint" },
        "* Against the car's own value, which its setup doesn't offer: no choice gets it back, so this choice can be worth less than none on its own.",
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
    telemetrist()
      ? telemetristSave(plan, carName, trackLabel, yours)
      : downloadSection(
          plan,
          carName,
          trackLabel,
          "A setup file has to list every setting, so LapSeer writes these over your setup, chosen above: the game keeps whatever was loaded for any setting a file leaves out.",
          false,
        ),
  )
}

/** Saving as a download, written over a setup file the driver picks. */
function downloadSection(
  plan: Extract<State["run"], { kind: "found" }>["plan"],
  carName: string,
  trackLabel: string,
  intro: string,
  /** A picker here, where the setup chosen above is telemetrist's and can't be downloaded over. */
  here = true,
) {
  const download = async () => {
    const { base } = save
    // A result changed while the base was read is no longer the one to save.
    const from = state.run
    const stale = () => !same(from)
    const name = save.name.replace(/\.ini$/i, "") || "lapseer"
    if (!base)
      notes.save = here
        ? "Choose one of your setups to start from first."
        : "Choose your setup above first. No setup for this car yet? Save any, even the default, in the garage once."
    else
      try {
        const text = await base.text()
        if (stale()) return
        const model = parseIni(text).get("CAR")?.get("MODEL")
        if (model !== undefined && model.toLowerCase() !== carName.toLowerCase())
          throw new Error(`it's a setup for ${model}, not ${carName}`)
        const merged = mergeSetup(text, fileValues(plan))
        const url = URL.createObjectURL(new Blob([merged], { type: "text/plain" }))
        const a = h("a", { href: url, download: `${name}.ini` })
        document.body.append(a)
        a.click()
        a.remove()
        // Revoked at once, some browsers drop the download it started.
        setTimeout(() => URL.revokeObjectURL(url), 60_000)
        notes.save = `Saved ${name}.ini. Put it in Documents\\Assetto Corsa\\setups\\${carName}\\${trackLabel.split("/")[0]}\\ and load it in the garage.`
      } catch (e) {
        if (stale()) return
        notes.save = `That setup can't be written over: ${(e as Error).message}.`
      }
    live.textContent = notes.save
    render()
  }
  const baseInput = h("input", {
    type: "file",
    accept: ".ini",
    "aria-label": "One of your setups for this car",
    "data-id": "base",
    onchange: (e) => {
      const file = (e.target as HTMLInputElement).files?.[0]
      if (file) save.base = file
      else delete save.base
      notes.save = ""
      render()
    },
  })
  return h(
    "section",
    {},
    h("h2", {}, "4. Save it"),
    h("p", { class: "hint" }, intro),
    h(
      "div",
      { class: "row" },
      here &&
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
          "data-id": "name",
          value: save.name,
          oninput: (e) => (save.name = (e.target as HTMLInputElement).value.trim() || "lapseer"),
        }),
      ),
      h(
        "button",
        {
          type: "button",
          class: "primary",
          "data-id": "download",
          onclick: () => void download(),
        },
        "Download setup",
      ),
    ),
    notes.save && h("p", { class: notes.save.startsWith("Saved") ? "hint" : "error" }, notes.save),
  )
}

/** telemetrist's installed cars, to choose from. */
function telemetristCar() {
  const cars = (catalog?.cars ?? []).filter((c) => c.hasData).sort(byName)
  return h(
    "section",
    {},
    h("h2", {}, "1. Car"),
    h(
      "select",
      {
        "aria-label": "Car",
        "data-id": "car",
        onchange: (e) => choose("car", (e.target as HTMLSelectElement).value),
      },
      h(
        "option",
        // Once a car is chosen, not choosable: it would show none while the run keeps the last.
        { value: "", ...(state.car === undefined ? { selected: true } : { disabled: true }) },
        "Choose a car",
      ),
      ...cars.map((c) =>
        h(
          "option",
          { value: c.folder, ...(c.folder === state.car ? { selected: true } : {}) },
          c.name || c.folder,
        ),
      ),
    ),
    cars.length === 0 &&
      h(
        "p",
        { class: "hint" },
        "telemetrist lists no car with its data (a data.acd, or a data folder).",
      ),
    notes.car && h("p", { class: "error", role: "alert" }, notes.car),
  )
}

/** Every layout telemetrist has a racing line for, by the track's name and the layout's. */
function layouts() {
  const out: { value: string; label: string }[] = []
  for (const t of [...(catalog?.tracks ?? [])].sort(byName)) {
    const name = t.name || t.folder
    if (t.hasLine) out.push({ value: t.folder, label: name })
    for (const l of t.layouts)
      if (l.hasLine)
        out.push({
          value: trackName({ folder: t.folder, layout: l.layout }),
          label: `${name}: ${l.name || l.layout}`,
        })
  }
  return out
}

function telemetristTrack() {
  const listed = layouts()
  return h(
    "section",
    {},
    h("h2", {}, "2. Track"),
    h(
      "select",
      {
        "aria-label": "Track",
        "data-id": "track",
        onchange: (e) => choose("track", (e.target as HTMLSelectElement).value),
      },
      h(
        "option",
        { value: "", ...(state.track === undefined ? { selected: true } : { disabled: true }) },
        "Choose a track",
      ),
      ...listed.map((t) =>
        h(
          "option",
          { value: t.value, ...(t.value === state.track ? { selected: true } : {}) },
          t.label,
        ),
      ),
    ),
    listed.length === 0 &&
      h(
        "p",
        { class: "hint" },
        "telemetrist lists no track with a racing line (ai\\fast_lane.ai).",
      ),
    notes.track && h("p", { class: "error", role: "alert" }, notes.track),
  )
}

const byName = (a: { name: string; folder: string }, b: { name: string; folder: string }) =>
  (a.name || a.folder).localeCompare(b.name || b.folder)

function choose(what: "car" | "track", value: string) {
  if (!value) return
  notes[what] = ""
  // A setup file picked for another car is no base for this one.
  if (what === "car" && value !== state.car) delete save.base
  // telemetrist lists the driver's setups by car and track folder: another folder's list replaces it.
  const other = what === "car" || split(value)[0] !== split(state.track ?? "")[0]
  if (what === "track" && other && state.yours) dispatch({ kind: "yours" })
  if (other) {
    saving = undefined
    notes.yours = ""
    yoursRead++
  }
  dispatch({ kind: what, name: value })
  void lookUpSaving()
}

/**
 * The driver's setups for the chosen car at the chosen track, and whether
 * telemetrist can save one. A base they chose stays chosen while it's listed,
 * so a second save starts from theirs, not from the one LapSeer just wrote.
 */
async function lookUpSaving() {
  if (!tel || state.car === undefined || state.track === undefined) return
  const car = state.car
  const [folder] = split(state.track)
  const key = `${car}|${folder}`
  const current = () => state.car === car && split(state.track ?? "")[0] === folder
  // None yet for this car and track: the first listed is picked, on a new choice or a check again.
  const had = saving?.key === key && saving.setups.length > 0
  // Until the list arrives, the setup to compare with isn't known: no search yet.
  const holds = canRead()
  if (holds) {
    reading++
    render()
  }
  try {
    const [setups, ranges] = await Promise.all([tel.setups(car, folder), tel.hasRanges(car)])
    if (!current()) return
    saving = { key, setups, ranges }
    // First listed for this car and track: compare with the setup saved last, likeliest the one raced.
    if (!had && !state.yours && setups[0] !== undefined && canRead()) void chooseYours(setups[0])
  } catch (e) {
    if (!current()) return
    saving = { key, setups: [], ranges: false, error: (e as Error).message }
  } finally {
    if (holds) reading--
  }
  render()
}

/** Saving through telemetrist, over one of the driver's setups it lists. */
function telemetristSave(
  plan: Extract<State["run"], { kind: "found" }>["plan"],
  carName: string,
  trackLabel: string,
  yours: string | undefined,
) {
  const [folder] = split(trackLabel)
  const info = saving?.key === `${carName}|${folder}` ? saving : undefined
  const heading = h("h2", {}, "4. Save it")
  const again = h(
    "button",
    { type: "button", "data-id": "lookup", onclick: () => void lookUpSaving() },
    "Check again",
  )
  if (!info)
    return h("section", {}, heading, h("p", { class: "hint" }, "Looking up your setups for it…"))
  if (info.error)
    return h(
      "div",
      {},
      h("p", { class: "error" }, `telemetrist couldn't list your setups for it: ${info.error}`),
      again,
      downloadSection(plan, carName, trackLabel, "Or download it now, over a setup you pick:"),
    )
  if (!info.ranges)
    return h(
      "div",
      {},
      again,
      downloadSection(
        plan,
        carName,
        trackLabel,
        "telemetrist doesn't know this car's setup ranges yet, and won't write a setup it can't check: drive the car once in Assetto Corsa with telemetrist running, then check again. Or download it now, over one of your setups:",
      ),
    )
  if (info.setups.length === 0)
    return h(
      "div",
      {},
      again,
      downloadSection(
        plan,
        carName,
        trackLabel,
        "You have no setup for this car at this track yet, and a setup file has to list every setting. Save any, even the default, in the garage once, then check again. Or download it now, over a setup you pick:",
      ),
    )
  // Over the setup it was compared with; with none, the one saved last.
  const base =
    [yours, over].find((n) => n !== undefined && info.setups.includes(n)) ?? info.setups[0]!
  const gone =
    yours !== undefined && yours !== base ? `${yours} is no longer among your setups, so ` : ""
  const write = async () => {
    // One save at a time: a second would only meet the first's file as a name
    // taken. The button is disabled too, but a click already on its way, or one
    // on the button this render replaces, still arrives here.
    if (busy) return
    busy = true
    render()
    // A result changed while saving is no longer the one saved.
    const from = state.run
    const name = save.name.replace(/\.ini$/i, "") || "lapseer"
    const saved = await tel!.save({
      car: carName,
      track: folder,
      name,
      base,
      values: fileValues(plan),
    })
    busy = false
    if (!same(from)) return render()
    notes.save =
      saved.kind === "saved"
        ? [
            `Saved ${name}${saved.report.path ? `, as ${saved.report.path}` : ""}. Load it in the garage.`,
            ...Object.entries(saved.report.clamped ?? {}).map(
              ([k, v]) => `${k} was kept to the car's range: ${v.written}, not ${v.requested}.`,
            ),
            ...(saved.report.unknown_sections ?? []).map(
              (k) => `The car has no ${k}, so it wasn't written.`,
            ),
          ].join(" ")
        : saved.kind === "taken"
          ? `A setup named ${name} already exists for this car and track. Choose another name.`
          : saved.kind === "refused"
            ? `telemetrist didn't save it: ${saved.message}`
            : `telemetrist didn't answer, so it may or may not have saved ${name}. Check Documents\\Assetto Corsa\\setups\\${carName}\\${folder}\\ before saving again.`
    live.textContent = notes.save
    if (saved.kind === "saved") void lookUpSaving()
    render()
  }
  return h(
    "section",
    {},
    heading,
    h(
      "p",
      { class: "hint" },
      `${gone}LapSeer writes these over ${base}, since the game keeps whatever was loaded for any setting a file leaves out, and saves it where Assetto Corsa finds it.`,
    ),
    h(
      "div",
      { class: "row" },
      h(
        "label",
        {},
        "Name",
        h("input", {
          type: "text",
          "data-id": "name",
          value: save.name,
          oninput: (e) => (save.name = (e.target as HTMLInputElement).value.trim() || "lapseer"),
        }),
      ),
      h(
        "button",
        {
          type: "button",
          class: "primary",
          "data-id": "save",
          ...(busy ? { disabled: true } : {}),
          onclick: () => void write(),
        },
        "Save to Assetto Corsa",
      ),
    ),
    notes.save && h("p", { class: notes.save.startsWith("Saved") ? "hint" : "error" }, notes.save),
  )
}

/** Before the page can be used: finding telemetrist, or why it can't. */
function statusSection() {
  const retry = h(
    "button",
    { type: "button", "data-id": "retry", onclick: () => void start() },
    "Try again",
  )
  const say = (text: string, again = true) =>
    h("section", {}, h("p", { role: "status" }, text), again && retry)
  switch (source.kind) {
    case "notAnswering":
      return say(
        startError
          ? `telemetrist couldn't list what's installed: ${startError}. Try again once it's fixed.`
          : "telemetrist isn't answering. Check it's running, then try again.",
      )
    case "pageTooOld":
      return say("telemetrist is newer than this page. Reload to get the page it serves.", false)
    case "needsUpdate":
      return say(
        "This version of LapSeer needs a newer telemetrist. Update telemetrist, then reload this page.",
        false,
      )
    case "noAc":
      return say(
        "telemetrist can't find Assetto Corsa. Set its Assetto Corsa folder, then try again.",
      )
    default:
      return say("Looking for telemetrist…", false)
  }
}

/** Finds who serves the page and, from telemetrist, what's installed; then any car and track the link names. */
async function start() {
  source = { kind: "detecting" }
  startError = ""
  render()
  const get = (url: string, init?: RequestInit) => fetch(url, init)
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
  let found: Found
  try {
    found = await detect(get, loopback)
    if (found.kind === "telemetrist") {
      tel = client(get)
      catalog = { cars: await tel.cars(), tracks: await tel.tracks() }
    }
  } catch (e) {
    startError = (e as Error).message
    source = { kind: "notAnswering" }
    render()
    return
  }
  source = found
  if (found.kind === "telemetrist") prefill()
  render()
}

/** The car and track a link from telemetrist names, when they're installed. */
function prefill() {
  const q = new URLSearchParams(location.search)
  const carParam = q.get("car")
  const trackParam = q.get("track")
  if (carParam) {
    const listed = catalog?.cars.find((c) => c.folder === carParam)
    if (listed?.hasData) dispatch({ kind: "car", name: carParam })
    else
      notes.car = listed
        ? `The link names the car ${carParam}, which has no data.acd and no data folder, so it can't be simulated. Choose another here.`
        : `The link names the car ${carParam}, which telemetrist doesn't have installed. Choose one here.`
  }
  if (trackParam) {
    const layout = q.get("layout")
    const value = trackName({ folder: trackParam, layout: layout ?? undefined })
    if (layouts().some((t) => t.value === value)) dispatch({ kind: "track", name: value })
    else
      notes.track = `The link names the track ${value}, which telemetrist has no racing line for. Choose one here.`
  }
  void lookUpSaving()
}

const against = (yours: string | undefined) =>
  yours === undefined ? "the car's own setup" : `your setup ${yours}`

function gainText(plan: { baselineLapTime: number; lapTime: number }, yours?: string) {
  const gain = plan.baselineLapTime - plan.lapTime
  return gain > 0.0005
    ? `${gain.toFixed(3)} s faster than ${against(yours)}`
    : `the same as ${against(yours)}`
}

/**
 * Whether the result shown is still `from`: its explanation arriving changes
 * the run, not the result, so the job is what tells.
 */
const same = (from: State["run"]) =>
  from.kind === "found" && state.run.kind === "found" && state.run.job === from.job

/** Whether telemetrist hands over a saved setup's text, which comparing with it needs. */
const canRead = () => source.kind === "telemetrist" && source.hello.features.includes("setup")

/** Compares with one of the driver's setups telemetrist lists, once it's read; none for the car's default. */
async function chooseYours(name: string) {
  notes.yours = ""
  if (!name || !tel || state.car === undefined || state.track === undefined) {
    yoursRead++
    if (state.yours) dispatch({ kind: "yours" })
    return
  }
  const car = state.car
  const [folder] = split(state.track)
  const mine = ++yoursRead
  const current = () => mine === yoursRead
  reading++
  render()
  try {
    const values = readSetup(await tel.setup(car, folder, name))
    if (!current()) return
    dispatch({ kind: "yours", yours: { name, values } })
  } catch (e) {
    if (!current()) return
    notes.yours = `telemetrist couldn't hand over ${name}: ${(e as Error).message}. Comparing with the car's own setup.`
    if (state.yours) dispatch({ kind: "yours" })
  } finally {
    reading--
    render()
  }
}

/** Picks a setup file of the driver's: compared with, and saved over. */
async function pickYours(file: File | undefined) {
  notes.yours = ""
  notes.save = ""
  if (!file) {
    yoursRead++
    delete save.base
    return dispatch({ kind: "yours" })
  }
  const car = state.car
  const mine = ++yoursRead
  reading++
  render()
  try {
    const text = await file.text()
    if (mine !== yoursRead) return
    // Throws for a file with no [CAR], which no download could be written over.
    mergeSetup(text, {})
    const model = parseIni(text).get("CAR")?.get("MODEL")
    if (model !== undefined && car !== undefined && model.toLowerCase() !== car.toLowerCase())
      throw new Error(`it's a setup for ${model}, not ${car}`)
    save.base = file
    dispatch({
      kind: "yours",
      yours: { name: file.name.replace(/\.ini$/i, ""), values: readSetup(text) },
    })
  } catch (e) {
    if (mine !== yoursRead) return
    delete save.base
    notes.yours = `That setup can't be used: ${(e as Error).message}.`
    if (state.yours) dispatch({ kind: "yours" })
  } finally {
    reading--
    render()
  }
}

/** The driver's setup, to compare with and save over: one of telemetrist's, or a file they pick. */
function yoursChoice() {
  if (state.car === undefined) return undefined
  const hint = notes.yours && h("p", { class: "error", role: "alert" }, notes.yours)
  const status = reading > 0 && h("p", { class: "hint", role: "status" }, "Reading your setup…")
  if (!telemetrist())
    return h(
      "div",
      {},
      h(
        "label",
        {},
        "Your setup",
        h("input", {
          type: "file",
          accept: ".ini",
          "aria-label": "One of your setups for this car",
          "data-id": "yours",
          onchange: (e) => void pickYours((e.target as HTMLInputElement).files?.[0]),
        }),
        save.base && h("span", { class: "chosen" }, save.base.name),
      ),
      h(
        "p",
        { class: "hint" },
        "Optional, and needed to save: LapSeer compares with it and keeps to it where a change gains nothing, then writes over it.",
      ),
      status,
      hint,
    )
  const [folder] = split(state.track ?? "")
  const info = saving?.key === `${state.car}|${folder}` ? saving : undefined
  if (!info || info.setups.length === 0) return hint || undefined
  if (!canRead())
    return h(
      "label",
      {},
      "Save over",
      h(
        "select",
        {
          "data-id": "over",
          onchange: (e) => {
            over = (e.target as HTMLSelectElement).value
            notes.save = ""
            render()
          },
        },
        ...info.setups.map((n) =>
          h("option", { value: n, ...(n === over ? { selected: true } : {}) }, n),
        ),
      ),
    )
  return h(
    "div",
    {},
    h(
      "label",
      {},
      "Your setup",
      h(
        "select",
        {
          "data-id": "yours",
          ...(reading > 0 ? { disabled: true } : {}),
          onchange: (e) => void chooseYours((e.target as HTMLSelectElement).value),
        },
        h(
          "option",
          { value: "", ...(state.yours ? {} : { selected: true }) },
          "None: the car's default",
        ),
        ...info.setups.map((n) =>
          h("option", { value: n, ...(n === state.yours?.name ? { selected: true } : {}) }, n),
        ),
      ),
    ),
    status,
    hint,
  )
}

function failure(run: Extract<State["run"], { kind: "failed" }>) {
  return run.refused ? `LapSeer can't simulate this: ${run.message}` : run.message
}

const header = app.querySelector("header")!
/** The whole page again, with focus kept on the control that had it. */
// A redraw replaces every element, so one between a press and its release
// would take the pressed button away and lose the click: wait for the click.
let pressed = false
let owed = false
document.addEventListener(
  "pointerdown",
  () => {
    pressed = true
  },
  true,
)
// The click follows the release in the same task, so a timeout runs after it.
// A window losing focus mid-press may never see the release.
const release = () =>
  setTimeout(() => {
    pressed = false
    if (owed) render()
  })
for (const done of ["pointerup", "pointercancel"]) document.addEventListener(done, release, true)
window.addEventListener("blur", release)

function render() {
  owed = pressed
  if (pressed) return
  const focused = (document.activeElement as HTMLElement | null)?.dataset.id
  app.replaceChildren(
    header,
    ...(source.kind === "picked"
      ? [carSection(), trackSection(), raceSection(), runSection()]
      : source.kind === "telemetrist"
        ? [telemetristCar(), telemetristTrack(), raceSection(), runSection()]
        : [statusSection()]),
  )
  if (focused) app.querySelector<HTMLElement>(`[data-id="${CSS.escape(focused)}"]`)?.focus()
}
void start()
