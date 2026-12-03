import { readFileSync } from "node:fs"
import { expect, type Page, type Route, test } from "@playwright/test"

import { fileValues, readSetup } from "../src/plan.js"
import { lap } from "../web/src/show.js"
import { BASE, expected, files, line, shortLine } from "./fixtures.js"
import { pack } from "../test/support/acd.js"

/**
 * A stand-in telemetrist: its /lapseer/v1/ answers, from the same cars and
 * lines as the picked-folder tests, as its interface describes them. Each
 * test changes what it knows, and reads back what the page asked it to save.
 */
interface Fake {
  hello: number | Record<string, unknown>
  ranges: boolean
  /** The driver's setups, the same for every car and track until one is saved there. */
  setups: string[]
  saved: Record<string, string[]>
  save: number | Record<string, unknown> | "silent"
  posts: Record<string, unknown>[]
  asked: string[]
  /** An answer in place of the setups list, or the car list. */
  setupsFail?: number
  carsFail?: number
  cars?: { folder: string; name: string; hasData: boolean }[]
  /** Milliseconds before a save is answered, and a setups list. */
  saveDelay?: number
  setupsDelay?: number
  /** Setups lists answered so far. */
  listed: number
  /** Each saved setup's text, by name, for interface 1.1's read; a failure status, or a delay. */
  texts?: Record<string, string>
  readFail?: number
  readDelay?: number
  /** Milliseconds before a read is answered, by car; and the reads answered. */
  readDelayFor?: Record<string, number>
  read?: number
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64")
const filesOf = (m: Map<string, Uint8Array>) =>
  Object.fromEntries([...m].map(([k, v]) => [k, b64(v)]))
const CARS: Record<string, Record<string, string>> = {
  touring: filesOf(files),
  packed: { "data.acd": b64(pack("packed", files)) },
}
const LINES: Record<string, Uint8Array> = { ring: line, "tri/oval": line, "tri/short": shortLine }

async function telemetrist(page: Page, change: Partial<Fake> = {}) {
  const fake: Fake = {
    hello: {
      api: { "1": 0 },
      features: ["cars", "tracks", "car", "line", "ranges", "setups", "save"],
      acFound: true,
    },
    ranges: true,
    setups: ["race", "quali"],
    save: 201,
    posts: [],
    asked: [],
    saved: {},
    listed: 0,
    ...change,
  }
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
  await page.route(/\/v1\//, async (route) => {
    const path = decodeURIComponent(
      new URL(route.request().url()).pathname.replace(/^.*\/v1\//, ""),
    )
    fake.asked.push(`${route.request().method()} ${path}`)
    const [what, ...rest] = path.split("/")
    if (what === "hello")
      return typeof fake.hello === "number"
        ? route.fulfill({ status: fake.hello, body: "" })
        : json(route, fake.hello)
    if (what === "cars" && fake.carsFail)
      return json(route, { error: "the content folder can't be read" }, fake.carsFail)
    if (what === "cars" && fake.cars) return json(route, { cars: fake.cars })
    if (what === "cars")
      return json(route, {
        cars: [
          { folder: "touring", name: "Touring Car", hasData: true },
          { folder: "packed", name: "Packed Car", hasData: true },
          { folder: "empty", name: "Empty", hasData: false },
        ],
      })
    if (what === "tracks")
      return json(route, {
        tracks: [
          { folder: "ring", name: "The Ring", hasLine: true, layouts: [] },
          {
            folder: "tri",
            name: "Tri",
            hasLine: false,
            layouts: [
              { layout: "oval", name: "Oval", hasLine: true },
              { layout: "short", name: "Short", hasLine: true },
              { layout: "dirt", name: "Dirt", hasLine: false },
            ],
          },
        ],
      })
    if (what === "car") return json(route, { files: CARS[rest[0]!], from: "install" })
    if (what === "line") return json(route, { line: b64(LINES[rest.join("/")]!) })
    if (what === "ranges")
      return fake.ranges ? json(route, { ranges: [] }) : json(route, { error: "none" }, 404)
    if (what === "setups" && fake.setupsDelay)
      await new Promise((r) => setTimeout(r, fake.setupsDelay))
    if (what === "setups") fake.listed++
    if (what === "setups")
      return fake.setupsFail
        ? json(route, { error: "the setups folder can't be read" }, fake.setupsFail)
        : json(route, { setups: [...(fake.saved[rest.join("/")] ?? []), ...fake.setups] })
    if (what === "setup" && route.request().method() === "GET") {
      const delay = fake.readDelayFor?.[rest[0]!] ?? fake.readDelay
      if (delay) await new Promise((r) => setTimeout(r, delay))
      fake.read = (fake.read ?? 0) + 1
      const text = fake.texts?.[rest[2]!]
      if (fake.readFail)
        return json(route, { error: "the setups folder can't be read" }, fake.readFail)
      return text === undefined
        ? json(route, { error: "No saved setup of that name for this car and track." }, 404)
        : json(route, { name: rest[2], text })
    }
    if (what === "setup") {
      const post = route.request().postDataJSON() as { car: string; track: string; name: string }
      // As write_setup does: a name already written there is refused.
      const taken = fake.posts.some(
        (p) => p.car === post.car && p.track === post.track && p.name === post.name,
      )
      fake.posts.push(post)
      if (fake.saveDelay) await new Promise((r) => setTimeout(r, fake.saveDelay))
      if (fake.save === "silent") return route.abort("timedout")
      if (taken && fake.save === 201) return json(route, { error: "exists" }, 409)
      const at = `${post.car}/${post.track}`
      if (fake.save === 201) fake.saved[at] = [post.name, ...(fake.saved[at] ?? [])]
      return typeof fake.save === "number"
        ? json(
            route,
            { path: `C:\\Users\\driver\\Documents\\Assetto Corsa\\setups\\x\\y\\z.ini` },
            fake.save,
          )
        : json(route, fake.save, 201)
    }
    return route.fulfill({ status: 404, body: "" })
  })
  return fake
}

const shown = (page: Page, text: string) => page.locator("#app").getByText(text)
const find = (page: Page) => page.getByRole("button", { name: /Find the setup|Search again/ })
async function choose(page: Page, car: string, track: string) {
  await page.getByLabel("Car", { exact: true }).selectOption(car)
  await page.getByLabel("Track", { exact: true }).selectOption(track)
}

test("lists what telemetrist has, finds what the engine finds, and saves through telemetrist", async ({
  page,
}) => {
  const fake = await telemetrist(page)
  await page.goto("./")
  await expect(page.getByLabel("Car", { exact: true }).locator("option")).toHaveText([
    "Choose a car",
    "Packed Car",
    "Touring Car",
  ])
  await expect(page.getByLabel("Track", { exact: true }).locator("option")).toHaveText([
    "Choose a track",
    "The Ring",
    "Tri: Oval",
    "Tri: Short",
  ])
  for (const car of ["touring", "packed"]) {
    const want = expected(car, "ring")
    await choose(page, car, "ring")
    await find(page).click()
    await expect(page.locator(".lap")).toHaveText(lap(want.plan.lapTime))
    await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
    await expect(shown(page, "Saved lapseer, as C:\\Users\\driver")).toBeVisible()
    expect(fake.posts.at(-1)).toEqual({
      car,
      track: "ring",
      name: "lapseer",
      base: "race",
      values: fileValues(want.plan),
    })
  }
})

test("searches the layout chosen, and saves under its track's own folder", async ({ page }) => {
  const fake = await telemetrist(page)
  await page.goto("./")
  await choose(page, "touring", "tri/short")
  await find(page).click()
  await expect(page.locator(".lap")).toHaveText(
    lap(expected("touring", "tri/short", {}, shortLine).plan.lapTime),
  )
  await page.locator('[data-id="over"]').selectOption("quali")
  await page.locator('[data-id="name"]').fill("Short.ini")
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved Short")).toBeVisible()
  expect(fake.posts.at(-1)).toMatchObject({ track: "tri", name: "Short", base: "quali" })
  expect(fake.asked).toContain("GET setups/touring/tri")
})

test("starts from the car and track a link names, and says when one isn't installed", async ({
  page,
}) => {
  await telemetrist(page)
  await page.goto("./?car=touring&track=tri&layout=oval")
  await expect(page.getByLabel("Car", { exact: true })).toHaveValue("touring")
  await expect(page.getByLabel("Track", { exact: true })).toHaveValue("tri/oval")
  await expect(find(page)).toBeEnabled()
  await page.goto("./?car=gone&track=tri&layout=dirt")
  await expect(page.getByRole("alert").first()).toContainText(
    "names the car gone, which telemetrist doesn't have installed",
  )
  await expect(
    shown(page, "names the track tri/dirt, which telemetrist has no racing line for"),
  ).toBeVisible()
})

test.describe("says what to do when telemetrist can't save it, and offers the download", () => {
  for (const [what, change, says] of [
    [
      "a car whose ranges telemetrist doesn't know",
      { ranges: false },
      "drive the car once in Assetto Corsa",
    ],
    [
      "no setup of the driver's to start from",
      { setups: [] },
      "You have no setup for this car at this track yet",
    ],
  ] as const)
    test(what, async ({ page }) => {
      const fake = await telemetrist(page, change as Partial<Fake>)
      await page.goto("./")
      await choose(page, "touring", "ring")
      await find(page).click()
      await expect(shown(page, says)).toBeVisible()
      await expect(page.getByRole("button", { name: "Save to Assetto Corsa" })).toHaveCount(0)
      await page.getByLabel("One of your setups for this car").setInputFiles({
        name: "base.ini",
        mimeType: "text/plain",
        buffer: Buffer.from("[CAR]\r\nMODEL=touring\r\n"),
      })
      const [saved] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download setup" }).click(),
      ])
      expect(readFileSync((await saved.path())!, "latin1")).toContain("[FRONT_BIAS]")
      expect(fake.posts).toEqual([])
    })
})

test.describe("reports what telemetrist said about a save", () => {
  for (const [what, save, says] of [
    ["a name already taken", 409, "A setup named lapseer already exists"],
    [
      "a refusal",
      { error: "No setup ranges are known for touring." },
      "telemetrist didn't save it: No setup ranges are known",
    ],
    ["no answer", "silent", "it may or may not have saved lapseer"],
    [
      "values it kept to the car's ranges, or couldn't write",
      {
        path: "x.ini",
        clamped: { FRONT_BIAS: { requested: 90, written: 80 } },
        unknown_sections: ["WING_1"],
      },
      "FRONT_BIAS was kept to the car's range: 80, not 90. The car has no WING_1",
    ],
  ] as const)
    test(what, async ({ page }) => {
      await telemetrist(page, {
        save: typeof save === "object" && "error" in save ? 422 : (save as Fake["save"]),
      })
      if (typeof save === "object" && "error" in save)
        await page.route(/\/v1\/setup$/, (r) =>
          r.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify(save) }),
        )
      await page.goto("./")
      await choose(page, "touring", "ring")
      await find(page).click()
      await expect(page.locator(".lap")).toBeVisible()
      await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
      await expect(shown(page, says)).toBeVisible()
    })
})

test.describe("says why telemetrist can't be used yet", () => {
  for (const [what, hello, says] of [
    [
      "one older than this page",
      { api: { "0": 4 }, features: [], acFound: true },
      "needs a newer telemetrist",
    ],
    [
      "one newer than this page",
      { api: { "2": 0 }, features: [], acFound: true },
      "telemetrist is newer than this page",
    ],
    [
      "one that can't find Assetto Corsa",
      { api: { "1": 0 }, features: [], acFound: false },
      "can't find Assetto Corsa",
    ],
    ["one not answering", 500, "telemetrist isn't answering"],
  ] as const)
    test(what, async ({ page }) => {
      await telemetrist(page, { hello })
      await page.goto("./")
      await expect(page.getByRole("status")).toContainText(says)
      await expect(page.getByLabel("Car", { exact: true })).toHaveCount(0)
    })

  test("and starts once it can, on Try again", async ({ page }) => {
    const fake = await telemetrist(page, { hello: 500 })
    await page.goto("./")
    await expect(page.getByRole("status")).toContainText("telemetrist isn't answering")
    fake.hello = { api: { "1": 0 }, features: [], acFound: true }
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(page.getByLabel("Car", { exact: true })).toBeVisible()
  })
})

test("reaches nothing but telemetrist, through a search and a save", async ({
  page,
  context,
  baseURL,
}) => {
  const seen: string[] = []
  context.on("request", (r) => seen.push(r.url()))
  await telemetrist(page)
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved lapseer")).toBeVisible()
  const own = new URL(baseURL!).origin
  expect(seen.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== own)).toEqual([])
})

test("says why telemetrist couldn't list what's installed, in its words", async ({ page }) => {
  await telemetrist(page, { carsFail: 500 })
  await page.goto("./")
  await expect(page.getByRole("status")).toContainText("the content folder can't be read")
})

test("says when telemetrist lists no car it can simulate", async ({ page }) => {
  await telemetrist(page, { cars: [{ folder: "empty", name: "Empty", hasData: false }] })
  await page.goto("./")
  await expect(shown(page, "telemetrist lists no car with its data")).toBeVisible()
  await page.goto("./?car=empty")
  await expect(page.getByRole("alert")).toContainText("has no data.acd and no data folder")
})

test("says when telemetrist can't list the setups, and checks again", async ({ page }) => {
  const fake = await telemetrist(page, { setupsFail: 500 })
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  await expect(
    shown(page, "couldn't list your setups for it: the setups folder can't be read"),
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Download setup" })).toBeVisible()
  delete fake.setupsFail
  await page.getByRole("button", { name: "Check again" }).click()
  await expect(page.getByRole("button", { name: "Save to Assetto Corsa" })).toBeVisible()
})

test("checks again once the driver has driven the car, and saves through telemetrist", async ({
  page,
}) => {
  const fake = await telemetrist(page, { ranges: false })
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  await expect(shown(page, "drive the car once")).toBeVisible()
  fake.ranges = true
  await page.getByRole("button", { name: "Check again" }).click()
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved lapseer")).toBeVisible()
})

test("sends one save for a double click, though the second lands before the page redraws", async ({
  page,
}) => {
  const fake = await telemetrist(page, { saveDelay: 800 })
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  // Both on the same button, before the page redraws it.
  await page.locator('[data-id="save"]').evaluate((button: HTMLElement) => {
    button.click()
    button.click()
  })
  await expect(shown(page, "Saved lapseer")).toBeVisible()
  expect(fake.posts).toHaveLength(1)
})

test("starts the next save from the base the driver chose, not from the setup it just wrote", async ({
  page,
}) => {
  const fake = await telemetrist(page)
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  await page.locator('[data-id="over"]').selectOption("quali")
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved lapseer")).toBeVisible()
  await expect(page.locator('[data-id="over"] option').first()).toHaveText("lapseer")
  await page.locator('[data-id="name"]').fill("second")
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved second")).toBeVisible()
  expect(fake.posts.map((p) => p.base)).toEqual(["quali", "quali"])
})

test("won't let the placeholder be chosen once a car and track are", async ({ page }) => {
  await telemetrist(page)
  await page.goto("./")
  await choose(page, "touring", "ring")
  await expect(
    page.getByLabel("Car", { exact: true }).locator("option", { hasText: "Choose a car" }),
  ).toBeDisabled()
  await expect(
    page.getByLabel("Track", { exact: true }).locator("option", { hasText: "Choose a track" }),
  ).toBeDisabled()
})

test("drops a downloaded base picked for another car when the car changes", async ({ page }) => {
  await telemetrist(page, { ranges: false })
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  // No [CAR] MODEL to tell it's another car's.
  await page.getByLabel("One of your setups for this car").setInputFiles({
    name: "headless.ini",
    mimeType: "text/plain",
    buffer: Buffer.from("[CAR]\r\n[FRONT_BIAS]\r\nVALUE=60\r\n"),
  })
  await expect(shown(page, "headless.ini")).toBeVisible()
  await page.getByLabel("Car", { exact: true }).selectOption("packed")
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  await expect(shown(page, "headless.ini")).toHaveCount(0)
  await page.getByRole("button", { name: "Download setup" }).click()
  await expect(shown(page, "Choose one of your setups to start from first.")).toBeVisible()
})

test("keeps a base chosen while the setups are being looked up again", async ({ page }) => {
  const fake = await telemetrist(page)
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved lapseer")).toBeVisible()
  fake.setupsDelay = 1500
  const before = fake.listed
  await page.locator('[data-id="name"]').fill("again")
  // A save starts the refresh; choose another base while it's out.
  const lookups = () => fake.asked.filter((a) => a.startsWith("GET setups/")).length
  const asked = lookups()
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  // Only once the refresh is out, so it began before this choice.
  await expect.poll(lookups).toBeGreaterThan(asked)
  await page.locator('[data-id="over"]').selectOption("race")
  await expect.poll(() => fake.listed).toBeGreaterThan(before)
  await expect(page.locator('[data-id="over"]')).toHaveValue("race")
})

test("keeps saving one at a time when a lookup lands during a save", async ({ page }) => {
  const fake = await telemetrist(page)
  await page.goto("./")
  await choose(page, "touring", "ring")
  await find(page).click()
  // The first save's refresh comes back while the second save is still out.
  fake.setupsDelay = 1000
  const listed = fake.listed
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect(shown(page, "Saved lapseer")).toBeVisible()
  fake.saveDelay = 3000
  await page.locator('[data-id="name"]').fill("b")
  await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
  await expect.poll(() => fake.listed).toBeGreaterThan(listed)
  await expect(page.locator('[data-id="save"]')).toBeDisabled()
  expect(fake.posts).toHaveLength(2)
})

test.describe("compares with the driver's own setup, where telemetrist hands it over", () => {
  // Wings the car's default doesn't run, each laps the ring its own time.
  const RACE = `${BASE}[WING_1]\r\nVALUE=5\r\n`
  const QUALI = `${BASE}[WING_1]\r\nVALUE=8\r\n`
  const reads = {
    hello: {
      api: { "1": 1 },
      features: ["cars", "tracks", "car", "line", "ranges", "setups", "setup", "save"],
      acFound: true,
    },
    texts: { race: RACE, quali: QUALI },
  }
  const gained = (p: { baselineLapTime: number; lapTime: number }) =>
    (p.baselineLapTime - p.lapTime).toFixed(3)

  test("compares with the setup saved last, searches from it, and saves over it", async ({
    page,
  }) => {
    const fake = await telemetrist(page, reads)
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(page.locator('[data-id="yours"]')).toHaveValue("race")
    await find(page).click()
    const want = expected("touring", "ring", { base: readSetup(RACE) })
    expect(want.plan.baselineLapTime).not.toBeCloseTo(
      expected("touring", "ring").plan.baselineLapTime,
      6,
    )
    await expect(page.locator(".lap")).toHaveText(lap(want.plan.lapTime))
    await expect(shown(page, `${gained(want.plan)} s faster than your setup race`)).toBeVisible()
    await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
    await expect(shown(page, "Saved lapseer")).toBeVisible()
    expect(fake.posts.at(-1)).toMatchObject({ base: "race", values: fileValues(want.plan) })
    expect(fake.asked).toContain("GET setup/touring/ring/race")
  })

  test("compares with another of the driver's setups, or with none, as chosen", async ({
    page,
  }) => {
    const fake = await telemetrist(page, reads)
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(page.locator('[data-id="yours"]')).toHaveValue("race")
    await page.locator('[data-id="yours"]').selectOption("quali")
    await expect(find(page)).toBeEnabled()
    await find(page).click()
    const quali = expected("touring", "ring", { base: readSetup(QUALI) })
    await expect(page.locator(".lap")).toHaveText(lap(quali.plan.lapTime))
    await expect(shown(page, `faster than your setup quali`)).toBeVisible()
    await expect(
      page.getByRole("img", { name: /^Seconds ahead of your setup quali,/ }),
    ).toBeVisible()
    // Saved once the charts are drawn: their arrival redraws the page, and a click mid-redraw is lost.
    await expect(page.locator(".why")).toBeVisible()
    await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
    await expect(shown(page, "Saved lapseer")).toBeVisible()
    expect(fake.posts.at(-1)).toMatchObject({ base: "quali" })
    await page.locator('[data-id="yours"]').selectOption("")
    await expect(page.locator(".lap")).toHaveCount(0)
    await find(page).click()
    const own = expected("touring", "ring")
    await expect(page.locator(".lap")).toHaveText(lap(own.plan.lapTime))
    await expect(shown(page, `${gained(own.plan)} s faster than the car's own setup`)).toBeVisible()
  })

  test("waits for the setup before searching, so the answer is against it", async ({ page }) => {
    await telemetrist(page, { ...reads, readDelay: 1500 })
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(find(page)).toBeDisabled()
    await expect(shown(page, "Reading your setup…")).toBeVisible()
    await expect(find(page)).toBeEnabled()
    await find(page).click()
    await expect(shown(page, "faster than your setup race")).toBeVisible()
  })

  test("says when telemetrist can't hand the setup over, and compares with the car's own", async ({
    page,
  }) => {
    await telemetrist(page, { ...reads, readFail: 500 })
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(shown(page, "telemetrist couldn't hand over race")).toBeVisible()
    await find(page).click()
    await expect(page.locator(".lap")).toHaveText(lap(expected("touring", "ring").plan.lapTime))
    await expect(shown(page, "faster than the car's own setup")).toBeVisible()
  })

  test("compares with the new track's setup, not the last track's, when the track changes", async ({
    page,
  }) => {
    const fake = await telemetrist(page, { ...reads, setups: ["quali", "race"] })
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(page.locator('[data-id="yours"]')).toHaveValue("quali")
    await page.locator('[data-id="yours"]').selectOption("race")
    await page.getByLabel("Track", { exact: true }).selectOption("tri/oval")
    await expect(page.locator('[data-id="yours"]')).toHaveValue("quali")
    expect(fake.asked).toContain("GET setup/touring/tri/quali")
  })

  test("holds the search while any setup is still being read, after a car change too", async ({
    page,
  }) => {
    const fake = await telemetrist(page, { ...reads, readDelayFor: { touring: 800, packed: 4000 } })
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(find(page)).toBeDisabled()
    await page.getByLabel("Car", { exact: true }).selectOption("packed")
    // The first car's setup arrives while the second's is still on its way.
    await expect.poll(() => fake.read).toBe(1)
    await expect(find(page)).toBeDisabled()
    await expect(find(page)).toBeEnabled({ timeout: 8000 })
    await expect(page.locator('[data-id="yours"]')).toHaveValue("race")
  })

  test("keeps the setup chosen across another layout of the same track", async ({ page }) => {
    const fake = await telemetrist(page, reads)
    await page.goto("./")
    await choose(page, "touring", "tri/oval")
    await expect(page.locator('[data-id="yours"]')).toHaveValue("race")
    await page.locator('[data-id="yours"]').selectOption("quali")
    await expect(find(page)).toBeEnabled()
    const asked = fake.asked.length
    await page.getByLabel("Track", { exact: true }).selectOption("tri/short")
    await expect(page.locator('[data-id="yours"]')).toHaveValue("quali")
    expect(fake.asked.slice(asked).filter((a) => a.startsWith("GET setup/"))).toEqual([])
  })

  test("compares with a setup saved in the garage once the driver checks again", async ({
    page,
  }) => {
    const fake = await telemetrist(page, { ...reads, setups: [] })
    await page.goto("./")
    await choose(page, "touring", "ring")
    await find(page).click()
    await expect(page.locator(".lap")).toBeVisible()
    fake.setups = ["race"]
    await page.locator('[data-id="lookup"]').click()
    await expect(page.locator('[data-id="yours"]')).toHaveValue("race")
  })

  test("says when the setup compared with is gone, and what it writes over instead", async ({
    page,
  }) => {
    const fake = await telemetrist(page, reads)
    await page.goto("./")
    await choose(page, "touring", "ring")
    await page.locator('[data-id="yours"]').selectOption("quali")
    await expect(find(page)).toBeEnabled()
    await find(page).click()
    await expect(page.locator(".why")).toBeVisible()
    fake.setups = ["race"]
    await page.getByRole("button", { name: "Save to Assetto Corsa" }).click()
    await expect(
      shown(page, "quali is no longer among your setups, so LapSeer writes these over"),
    ).toBeVisible()
  })

  test("holds the search until the setups are listed and the one to compare with is read", async ({
    page,
  }) => {
    await telemetrist(page, { ...reads, setupsDelay: 1500 })
    await page.goto("./")
    await choose(page, "touring", "ring")
    await expect(find(page)).toBeDisabled()
    await expect(page.locator('[data-id="yours"]')).toHaveValue("race")
    await expect(find(page)).toBeEnabled()
  })
})
