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
  it("finds a single layout's line, or each layout's, its own first", () => {
    expect(pickTrack(picked("thomson/ai/fast_lane.ai", "thomson/ui/ui_track.json"))).toEqual([
      { folder: "thomson", line: expect.any(Blob) },
    ])
    const layouts = pickTrack(
      picked(
        "riverside/short/ai/fast_lane.ai",
        "riverside/long/AI/Fast_Lane.ai",
        "riverside/long/ai/pit_lane.ai",
        "riverside/ai/fast_lane.ai",
        "riverside/ui/long/ui_track.json",
      ),
    )
    expect(Array.isArray(layouts) && layouts.map((l) => [l.folder, l.layout])).toEqual([
      ["riverside", undefined],
      ["riverside", "long"],
      ["riverside", "short"],
    ])
  })

  it.each([
    [["thomson/ui/ui_track.json"], /thomson has no ai\\fast_lane\.ai/],
    [
      ["endurance/ai/fast_lane.ai", "endurance/data/surfaces.ini"],
      /endurance looks like one layout's folder/,
    ],
    [
      ["tracks/thomson/ai/fast_lane.ai", "tracks/thomson/ui/ui_track.json"],
      /tracks isn't a track's folder/,
    ],
    [[], /That folder is empty/],
  ])("refuses %j, saying what to pick instead", (paths, why) => {
    expect(pickTrack(picked(...paths))).toEqual({ error: expect.stringMatching(why) })
  })
})
