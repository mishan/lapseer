import { readFileSync } from "node:fs"
import { expect, type Page, test } from "@playwright/test"

import { lap } from "../web/src/show.js"
import { content, expected } from "./fixtures.js"

const at = content()

/**
 * Counts the page's workers and the jobs posted to them, and lets a test slow
 * or fail the reading of picked files, before any of the page's code runs.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const probe = { workers: 0, posts: 0, readDelay: 0, readFail: false, textDelay: 0 }
    Object.assign(window, { probe })
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        probe.workers++
      }
      override postMessage(
        message: unknown,
        transfer?: Transferable[] | StructuredSerializeOptions,
      ) {
        probe.posts++
        super.postMessage(message, transfer as Transferable[])
      }
    }
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      if (probe.readFail) throw new DOMException("The file changed", "NotReadableError")
      if (probe.readDelay) await new Promise((r) => setTimeout(r, probe.readDelay))
      return read.call(this)
    }
    const text = Blob.prototype.text
    Blob.prototype.text = async function () {
      if (probe.textDelay) await new Promise((r) => setTimeout(r, probe.textDelay))
      return text.call(this)
    }
  })
  await page.goto("./")
})

type Probe = {
  workers: number
  posts: number
  readDelay: number
  readFail: boolean
  textDelay: number
}
const probe = (page: Page) => page.evaluate(() => (window as unknown as { probe: Probe }).probe)
const setProbe = (page: Page, set: Partial<Probe>) =>
  page.evaluate((s) => Object.assign((window as unknown as { probe: Probe }).probe, s), set)

/** Text on the page itself, not its copy in the live region read to screen readers. */
const shown = (page: Page, text: string) => page.locator("#app").getByText(text)
const pickCar = (page: Page, name: string) =>
  page.locator("input[type=file]").nth(0).setInputFiles(at.car(name))
const pickTrack = (page: Page, name: string) =>
  page.locator("input[type=file]").nth(1).setInputFiles(at.track(name))
const find = (page: Page) => page.getByRole("button", { name: /Find the setup|Search again/ })
const laps = async (page: Page, n: number) => {
  await page.getByRole("combobox").last().selectOption("laps")
  await page.getByLabel("Race laps").fill(String(n))
  await page.getByLabel("Race laps").blur()
}

/** Picks the car and the ring, and searches for a five-lap race. */
async function search(page: Page, car = "touring") {
  await pickCar(page, car)
  await pickTrack(page, "ring")
  await laps(page, 5)
  await find(page).click()
}

async function download(page: Page, base: string) {
  await page.getByLabel("One of your setups for this car").setInputFiles(at.setup(base))
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download setup" }).click(),
  ])
  return readFileSync((await saved.path())!, "latin1")
}

test("finds what the engine finds in Node, and saves it over the driver's own, from a data folder or an archive", async ({
  page,
}) => {
  for (const [car, base] of [
    ["touring", "base.ini"],
    ["packed", "base-packed.ini"],
  ] as const) {
    const want = expected(car, "ring", { raceLaps: 5 })
    await search(page, car)
    await expect(page.locator(".lap")).toHaveText(lap(want.plan.lapTime))
    expect(await download(page, base)).toBe(want.saved)
    await expect(shown(page, `setups\\${car}\\ring\\`)).toBeVisible()
  }
})

test("reaches nothing but its own server, through a search, a refusal and a save", async ({
  page,
  context,
  baseURL,
}) => {
  const seen: string[] = []
  context.on("request", (r) => seen.push(r.url()))
  await page.reload()
  await pickCar(page, "old")
  await pickTrack(page, "ring")
  await find(page).click()
  await expect(shown(page, "LapSeer can't simulate this")).toBeVisible()
  await search(page)
  await expect(page.locator(".lap")).toBeVisible()
  await download(page, "base.ini")
  expect(seen.length).toBeGreaterThan(0)
  const own = new URL(baseURL!).origin
  expect(seen.filter((u) => !u.startsWith("blob:") && new URL(u).origin !== own)).toEqual([])
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute(
    "content",
    /connect-src 'self'/,
  )
})

test.describe("refuses what can't be simulated, saying what to do instead", () => {
  test("a folder that isn't a car's", async ({ page }) => {
    await pickCar(page, "skins-only")
    await expect(page.getByRole("alert")).toContainText(
      "skins-only has no data.acd and no data folder",
    )
  })
  test("a layout's folder instead of its track's", async ({ page }) => {
    await page
      .locator("input[type=file]")
      .nth(1)
      .setInputFiles(`${at.track("tri")}/oval`)
    await expect(page.getByRole("alert")).toContainText("oval looks like one layout's folder")
  })
  test("a track with no racing line", async ({ page }) => {
    await pickTrack(page, "plain")
    await expect(page.getByRole("alert")).toContainText("plain has no ai\\fast_lane.ai")
  })
  test("a car the engine can't simulate", async ({ page }) => {
    await pickCar(page, "old")
    await pickTrack(page, "ring")
    await find(page).click()
    await expect(shown(page, "LapSeer can't simulate this")).toContainText("version 7")
    await expect(find(page)).toBeEnabled()
  })
  test("a base setup for another car", async ({ page }) => {
    await search(page)
    await page.getByLabel("One of your setups for this car").setInputFiles(at.setup("other.ini"))
    await page.getByRole("button", { name: "Download setup" }).click()
    await expect(shown(page, "it's a setup for other_car, not touring")).toBeVisible()
  })
})

test("starts no worker for a search cancelled while its files are read", async ({ page }) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { readDelay: 1500 })
  await find(page).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.waitForTimeout(2500)
  expect((await probe(page)).workers).toBe(0)
  await expect(page.locator(".lap")).toHaveCount(0)
})

test("posts one job when a search is cancelled and started again while its files are read", async ({
  page,
}) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { readDelay: 1500 })
  await find(page).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  expect((await probe(page)).posts).toBe(1)
})

test("shows nothing for a car no longer picked when it changes mid-search", async ({ page }) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { readDelay: 1500 })
  await find(page).click()
  await pickCar(page, "packed")
  await page.waitForTimeout(2500)
  await expect(page.locator(".lap")).toHaveCount(0)
  await expect(find(page)).toBeEnabled()
})

test("says a worker that fails to load stopped the search, and lets it run again", async ({
  page,
}) => {
  await page.route(/engine\.worker/, (r) => r.abort())
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await find(page).click()
  await expect(shown(page, "The search stopped")).toBeVisible()
  await expect(find(page)).toBeEnabled()
})

test("asks for the folder again when a picked file can't be read", async ({ page }) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { readFail: true })
  await find(page).click()
  await expect(shown(page, "Pick its folder again")).toBeVisible()
})

test("keeps the car and its result through a failed pick", async ({ page }) => {
  await search(page)
  await expect(page.locator(".lap")).toBeVisible()
  await pickCar(page, "skins-only")
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page.locator(".lap")).toBeVisible()
  await expect(page.locator(".chosen").first()).toHaveText("touring")
})

test("clears a save's note when the car changes, so it never names the wrong one", async ({
  page,
}) => {
  await search(page)
  await download(page, "base.ini")
  await expect(shown(page, "setups\\touring\\ring\\")).toBeVisible()
  // The next car's result, before anything is saved for it.
  await pickCar(page, "packed")
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  await expect(shown(page, "setups\\touring\\")).toHaveCount(0)
})

test("downloads nothing for a result that changed while the base was read", async ({ page }) => {
  await search(page)
  await expect(page.locator(".lap")).toBeVisible()
  await page.getByLabel("One of your setups for this car").setInputFiles(at.setup("base.ini"))
  await setProbe(page, { textDelay: 1500 })
  let downloads = 0
  page.on("download", () => downloads++)
  await page.getByRole("button", { name: "Download setup" }).click()
  await laps(page, 7)
  await page.waitForTimeout(2500)
  expect(downloads).toBe(0)
})

test("keeps focus on the control in use, and announces the result", async ({ page }) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await find(page).focus()
  await page.keyboard.press("Enter")
  await expect(page.locator("#announce")).toContainText("Lap time")
  expect(
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id),
  ).toBe("run")
  await page.getByRole("combobox").last().focus()
  await page.getByRole("combobox").last().selectOption("minutes")
  expect(
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id),
  ).toBe("length")
})
