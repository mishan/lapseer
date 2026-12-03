import { describe, expect, it } from "vitest"

import { client, detect, type Get } from "../../web/src/telemetrist.js"

/** A telemetrist that answers each path with what `routes` gives, and 404 otherwise. */
function serve(routes: Record<string, (init?: RequestInit) => Response>): Get & { seen: string[] } {
  const seen: string[] = []
  const get = async (url: string, init?: RequestInit) => {
    seen.push(`${init?.method ?? "GET"} ${url}`)
    const route = routes[url]
    return route ? route(init) : new Response("not found", { status: 404 })
  }
  return Object.assign(get, { seen })
}
const ok =
  (body: unknown, status = 200) =>
  () =>
    new Response(JSON.stringify(body), { status })
const b64 = (s: string) => btoa(s)

describe("who serves the page", () => {
  const hello = { api: { "1": 0 }, features: [], acFound: true }
  it.each([
    ["GitHub Pages, with no interface", serve({}), false, { kind: "picked" }],
    ["telemetrist", serve({ "v1/hello": ok(hello) }), true, { kind: "telemetrist", hello }],
    [
      "a telemetrist newer than this page",
      serve({ "v1/hello": ok({ ...hello, api: { "2": 0 } }) }),
      true,
      { kind: "pageTooOld" },
    ],
    [
      "a telemetrist older than this page",
      serve({ "v1/hello": ok({ ...hello, api: { "0": 4 } }) }),
      true,
      { kind: "needsUpdate" },
    ],
    [
      "a telemetrist with no Assetto Corsa found",
      serve({ "v1/hello": ok({ ...hello, acFound: false }) }),
      true,
      { kind: "noAc" },
    ],
    [
      "telemetrist failing, on this machine",
      serve({ "v1/hello": () => new Response("", { status: 500 }) }),
      true,
      { kind: "notAnswering" },
    ],
    [
      "a host failing, elsewhere",
      serve({ "v1/hello": () => new Response("", { status: 500 }) }),
      false,
      { kind: "picked" },
    ],
  ] as const)("knows %s", async (_, get, loopback, found) => {
    expect(await detect(get, loopback)).toEqual(found)
  })

  it("reads a hello that's JSON but no object as no interface", async () => {
    expect(await detect(serve({ "v1/hello": ok(null) }), true)).toEqual({ kind: "picked" })
  })

  it("gives up on a hello that hangs, as telemetrist not answering", async () => {
    const hangs: Get = (_, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
      )
    expect(await detect(hangs, true, 50)).toEqual({ kind: "notAnswering" })
  })

  it("takes a hello it can't reach, on this machine, as telemetrist not answering", async () => {
    const down: Get = () => Promise.reject(new TypeError("Failed to fetch"))
    expect(await detect(down, true)).toEqual({ kind: "notAnswering" })
    expect(await detect(down, false)).toEqual({ kind: "picked" })
  })
})

describe("telemetrist's interface", () => {
  it("reads a car as the game would: its archive when it has one, else its data/ files", async () => {
    const c = client(
      serve({
        "v1/car/volvo": ok({ files: { "DATA.ACD": b64("acd bytes") }, from: "install" }),
        "v1/car/my%20civic": ok({
          files: { "car.ini": b64("[BASIC]"), "tyres.ini": b64("x") },
          from: "install",
        }),
      }),
    )
    const packed = await c.car("volvo")
    expect("acd" in packed && new TextDecoder().decode(packed.acd)).toBe("acd bytes")
    const unpacked = await c.car("my civic")
    expect("files" in unpacked && [...unpacked.files.keys()]).toEqual(["car.ini", "tyres.ini"])
  })

  it("asks for a layout's line by its track and layout, and a track's own without one", async () => {
    const get = serve({
      "v1/line/tri/oval": ok({ line: b64("oval") }),
      "v1/line/ring": ok({ line: b64("ring") }),
    })
    const c = client(get)
    expect(new TextDecoder().decode(await c.line("tri", "oval"))).toBe("oval")
    expect(new TextDecoder().decode(await c.line("ring"))).toBe("ring")
  })

  it("passes telemetrist's own sentence on when it refuses", async () => {
    const c = client(
      serve({ "v1/line/plain": ok({ error: "plain has no racing line (ai/fast_lane.ai)" }, 404) }),
    )
    await expect(c.line("plain")).rejects.toThrow("plain has no racing line (ai/fast_lane.ai)")
  })

  it("reads one of the driver's setups by its name as listed, spaces and all", async () => {
    const get = serve({
      "v1/setup/volvo/rt_daytona/race%20v8": ok({ name: "race v8", text: "[CAR]\r\nMODEL=volvo" }),
    })
    expect(await client(get).setup("volvo", "rt_daytona", "race v8")).toBe("[CAR]\r\nMODEL=volvo")
    await expect(client(serve({})).setup("volvo", "rt_daytona", "gone")).rejects.toThrow()
  })

  it("knows a car without ranges, which telemetrist won't save for", async () => {
    const c = client(serve({ "v1/ranges/volvo": ok({ ranges: [] }) }))
    expect(await c.hasRanges("volvo")).toBe(true)
    expect(await c.hasRanges("civic")).toBe(false)
  })

  it.each([
    [
      201,
      { path: "C:\\setups\\volvo\\daytona\\fast.ini" },
      { kind: "saved", report: { path: "C:\\setups\\volvo\\daytona\\fast.ini" } },
    ],
    [409, { error: "exists" }, { kind: "taken" }],
    [
      422,
      { error: "No setup ranges are known for volvo." },
      { kind: "refused", message: "No setup ranges are known for volvo." },
    ],
    [500, "", { kind: "refused", message: "telemetrist answered 500" }],
  ] as const)("reads a save answered %d", async (status, body, saved) => {
    const get = serve({
      "v1/setup": () =>
        new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
    })
    const request = {
      car: "volvo",
      track: "daytona",
      name: "fast",
      base: "race",
      values: { FRONT_BIAS: 78 },
    }
    let sent: RequestInit | undefined
    const spy: Get = (url, init) => {
      sent = init
      return get(url, init)
    }
    expect(await client(spy).save(request)).toEqual(saved)
    expect(get.seen).toEqual(["POST v1/setup"])
    // JSON, which telemetrist's guard requires of a POST.
    expect(new Headers(sent?.headers).get("Content-Type")).toBe("application/json")
    expect(JSON.parse(String(sent?.body))).toEqual(request)
  })

  it.each([
    ["a report of null", () => new Response("null", { status: 201 })],
    [
      "a report that can't be read",
      () =>
        new Response(
          new ReadableStream({
            start: (c) => c.error(new Error("connection reset")),
          }),
          { status: 201 },
        ),
    ],
  ])("can't tell what was written from a save answered 201 with %s", async (_, answer) => {
    const c = client(serve({ "v1/setup": answer }))
    expect(await c.save({ car: "a", track: "b", name: "c", values: {} })).toEqual({
      kind: "unknown",
    })
  })

  it("gives up on a request that hangs, with no answer to wait for", async () => {
    const hangs: Get = (_, init) =>
      new Promise((_, reject) =>
        init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
      )
    await expect(client(hangs, 50).cars()).rejects.toThrow()
  })

  it("can't tell whether a save with no answer was written", async () => {
    const c = client(() => Promise.reject(new DOMException("timed out", "TimeoutError")))
    expect(await c.save({ car: "a", track: "b", name: "c", values: {} })).toEqual({
      kind: "unknown",
    })
  })
})
