import { describe, expect, it } from "vitest"

import { pickCar, pickTrack } from "../../web/src/pick.js"

const picked = (...paths: string[]) => paths.map((path) => ({ path, file: new Blob([path]) }))
const text = (b: Blob) => b.text()

describe("a picked car folder", () => {
  it("reads the archive when there is one, as the game does, under the folder's own name", async () => {
    const car = pickCar(picked("volvo/skins/a.dds", "volvo/DATA.ACD", "volvo/data/car.ini"))
    expect("acd" in car && car.folder).toBe("volvo")
    expect("acd" in car && (await text(car.acd))).toBe("volvo/DATA.ACD")
  })

  it("reads the files directly in data/ when there's no archive", () => {
    const car = pickCar(
      picked(
        "civic/data/car.ini",
        "civic/data/tyres.ini",
        "civic/data/old/car.ini",
        "civic/ui/ui_car.json",
      ),
    )
    expect("data" in car && [...car.data.keys()]).toEqual(["car.ini", "tyres.ini"])
  })

  it.each([
    [[], /That folder is empty/],
    [["skins/a.dds"], /skins has no data\.acd and no data folder/],
    [["volvo/ui/ui_car.json"], /volvo has no data\.acd and no data folder/],
  ])("refuses %j, saying what's missing", (paths, why) => {
    expect(pickCar(picked(...paths))).toEqual({ error: expect.stringMatching(why) })
  })
})

describe("a picked track folder", () => {
  it("finds a single layout's line, or each layout's", () => {
    expect(pickTrack(picked("thomson/ai/fast_lane.ai", "thomson/ui/ui_track.json"))).toEqual([
      { folder: "thomson", line: expect.any(Blob) },
    ])
    const layouts = pickTrack(
      picked(
        "riverside/short/ai/fast_lane.ai",
        "riverside/long/AI/Fast_Lane.ai",
        "riverside/long/ai/pit_lane.ai",
      ),
    )
    expect(Array.isArray(layouts) && layouts.map((l) => l.layout)).toEqual(["long", "short"])
  })

  it("refuses a folder with no racing line, saying so", () => {
    expect(pickTrack(picked("thomson/ui/ui_track.json"))).toEqual({
      error: expect.stringMatching(/thomson has no ai\\fast_lane\.ai/),
    })
  })
})
