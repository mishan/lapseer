/**
 * telemetrist's /lapseer/v1/ interface, as the page uses it when telemetrist
 * serves it: the cars and tracks installed, a car's files and a layout's
 * racing line, the driver's setups, and saving through its write_setup.
 * Every URL is relative to the page, which telemetrist serves at /lapseer/.
 */

import type { CarData } from "./engine.js"

/** What the page needs from `fetch`, so tests can stand in for telemetrist. */
export type Get = (url: string, init?: RequestInit) => Promise<Response>

/** The interface major this page speaks, and the least minor of it it needs. */
export const API = { version: 1, minor: 0 }

export interface Hello {
  api: Record<string, number>
  features: string[]
  acFound: boolean
  gameCar?: string
}

export type Found =
  | { kind: "picked" }
  | { kind: "telemetrist"; hello: Hello }
  | { kind: "needsUpdate" }
  /** telemetrist speaks only a later interface than this page: it serves an older page than it should. */
  | { kind: "pageTooOld" }
  | { kind: "noAc" }
  | { kind: "notAnswering" }

/**
 * Who serves the page. GitHub Pages (or any host without the interface)
 * answers `hello` with 404: the driver picks folders. telemetrist answers it;
 * one that doesn't speak this page's interface is told to update. Served from
 * this machine but not answering, it's telemetrist, stopped or stuck.
 */
export async function detect(get: Get, loopback: boolean, wait = 3000): Promise<Found> {
  let response: Response
  try {
    response = await get("v1/hello", { signal: AbortSignal.timeout(wait) })
  } catch {
    return loopback ? { kind: "notAnswering" } : { kind: "picked" }
  }
  if (response.status === 404) return { kind: "picked" }
  if (!response.ok) return loopback ? { kind: "notAnswering" } : { kind: "picked" }
  let hello: Hello
  try {
    hello = (await response.json()) as Hello
  } catch {
    return { kind: "picked" }
  }
  // JSON, but not an object: nothing here can be read from it.
  if (typeof hello !== "object" || hello === null) return { kind: "picked" }
  const minor = hello.api?.[String(API.version)]
  if (typeof minor !== "number" || minor < API.minor)
    return Object.keys(hello.api ?? {}).some((v) => Number(v) > API.version)
      ? { kind: "pageTooOld" }
      : { kind: "needsUpdate" }
  if (!hello.acFound) return { kind: "noAc" }
  return { kind: "telemetrist", hello }
}

export interface CarEntry {
  folder: string
  name: string
  hasData: boolean
}

export interface TrackEntry {
  folder: string
  name: string
  hasLine: boolean
  layouts: { layout: string; name: string; hasLine: boolean }[]
}

export type Saved =
  | { kind: "saved"; report: SaveReport }
  | { kind: "taken" }
  | { kind: "refused"; message: string }
  /** No answer: the file may or may not have been written. */
  | { kind: "unknown" }

export interface SaveReport {
  path?: string
  written?: Record<string, unknown>
  clamped?: Record<string, { requested: number; written: number }>
  unknown_sections?: string[]
  displays_as?: Record<string, string>
}

/** A refusal's sentence, as telemetrist words it, or its status when it gives none. */
async function why(response: Response): Promise<string> {
  const text = await response.text().catch(() => "")
  try {
    const body = JSON.parse(text) as { error?: unknown; message?: unknown }
    const said = body.error ?? body.message
    if (typeof said === "string" && said) return said
  } catch {
    if (text.trim()) return text.trim()
  }
  return `telemetrist answered ${response.status}`
}

/** Base64 to bytes by index: a car's files run to megabytes, and iterating the string is 30 times slower. */
function bytes(base64: string): Uint8Array {
  const text = atob(base64)
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i)
  return out
}
const part = encodeURIComponent

/** Seconds to wait on telemetrist: it reads from this machine's disk, so even a big car is quick. */
const WAIT = 30_000

export function client(get: Get, wait = WAIT) {
  const json = async <T>(url: string): Promise<T> => {
    const response = await get(url, { signal: AbortSignal.timeout(wait) })
    if (!response.ok) throw new Error(await why(response))
    return (await response.json()) as T
  }
  return {
    cars: async () => (await json<{ cars: CarEntry[] }>("v1/cars")).cars,
    tracks: async () => (await json<{ tracks: TrackEntry[] }>("v1/tracks")).tracks,
    /** The car as the game would read it: its archive when it has one, else its data/ files. */
    car: async (folder: string): Promise<CarData> => {
      const { files } = await json<{ files: Record<string, string> }>(`v1/car/${part(folder)}`)
      const acd = Object.entries(files).find(([name]) => name.toLowerCase() === "data.acd")
      if (acd) return { acd: bytes(acd[1]) }
      return { files: new Map(Object.entries(files).map(([name, b]) => [name, bytes(b)])) }
    },
    line: async (track: string, layout?: string) =>
      bytes(
        (
          await json<{ line: string }>(
            `v1/line/${part(track)}${layout === undefined ? "" : `/${part(layout)}`}`,
          )
        ).line,
      ),
    /** Whether telemetrist knows the car's setup ranges, without which it won't save. */
    hasRanges: async (car: string) => {
      const response = await get(`v1/ranges/${part(car)}`, { signal: AbortSignal.timeout(wait) })
      if (response.status === 404) return false
      if (!response.ok) throw new Error(await why(response))
      return true
    },
    setups: async (car: string, track: string) =>
      (await json<{ setups: string[] }>(`v1/setups/${part(car)}/${part(track)}`)).setups,
    /** One of the driver's setups, as its file's text: telemetrist with the feature "setup" only. */
    setup: async (car: string, track: string, name: string) =>
      (await json<{ text: string }>(`v1/setup/${part(car)}/${part(track)}/${part(name)}`)).text,
    save: async (request: {
      car: string
      track: string
      name: string
      base?: string
      values: Record<string, number>
    }): Promise<Saved> => {
      let response: Response
      try {
        response = await get("v1/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(10_000),
        })
      } catch {
        return { kind: "unknown" }
      }
      if (response.status === 201)
        try {
          const report: unknown = await response.json()
          // Written, but its report unread: say so rather than guess.
          if (typeof report !== "object" || report === null) return { kind: "unknown" }
          return { kind: "saved", report: report as SaveReport }
        } catch {
          return { kind: "unknown" }
        }
      if (response.status === 409) return { kind: "taken" }
      return { kind: "refused", message: await why(response) }
    },
  }
}

export type Client = ReturnType<typeof client>
