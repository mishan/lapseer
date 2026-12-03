import { readFileSync, rmSync } from "node:fs"
import { expect, type Page, test } from "@playwright/test"

import { curveChart, flat, stakes } from "../web/src/charts.js"
import { lap } from "../web/src/show.js"
import { baseValues, content, expected, shortLine } from "./fixtures.js"

const at = content()
// At exit, not afterAll: a test worker can come back to this file after an afterAll.
process.on("exit", () => rmSync(at.root, { recursive: true, force: true }))

interface Probe {
  workers: number
  urls: string[]
  posts: number
  terminated: number
  /** Reads of picked files started, and finished. */
  reads: number
  read: number
  texts: number
  text: number
  readDelay: number
  readFail: boolean
  textDelay: number
  workerFail: boolean
  /** Hold the worker's replies back, so a search stays running. */
  hold: boolean
  crashAfterPlan: boolean
  /** Explanations kept back until a test lets them through. */
  holdExplained: boolean
  /** Explanations handed to the page. */
  explained: number
}

/**
 * Counts the page's workers, the jobs posted to and the workers ended, and the
 * reads of picked files; and lets a test slow or fail those reads, or the
 * worker's start, before any of the page's code runs.
 */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const probe: Probe = {
      workers: 0,
      urls: [],
      posts: 0,
      terminated: 0,
      reads: 0,
      read: 0,
      texts: 0,
      text: 0,
      readDelay: 0,
      readFail: false,
      textDelay: 0,
      workerFail: false,
      hold: false,
      crashAfterPlan: false,
      holdExplained: false,
      explained: 0,
    }
    Object.assign(window, { probe })
    const Native = window.Worker
    window.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (probe.workerFail) throw new Error("no worker for you")
        super(url, options)
        probe.workers++
        probe.urls.push(String(url))
        const own = Object.getOwnPropertyDescriptor(Native.prototype, "onmessage")!
        Object.defineProperty(this, "onmessage", {
          set(handler: (e: MessageEvent) => void) {
            own.set!.call(this, (e: MessageEvent) => {
              if (probe.hold) return
              if (e.data?.kind === "explained" && !probe.crashAfterPlan) {
                const release = (): unknown =>
                  probe.holdExplained ? setTimeout(release, 20) : (handler(e), probe.explained++)
                return release()
              }
              if (probe.crashAfterPlan && e.data?.kind === "explained") {
                this.dispatchEvent(new ErrorEvent("error", { message: "out of memory" }))
                return
              }
              handler(e)
            })
          },
        })
      }
      override postMessage(
        message: unknown,
        transfer?: Transferable[] | StructuredSerializeOptions,
      ) {
        probe.posts++
        super.postMessage(message, transfer as Transferable[])
      }
      override terminate() {
        probe.terminated++
        super.terminate()
      }
    }
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      probe.reads++
      try {
        if (probe.readDelay) await wait(probe.readDelay)
        if (probe.readFail) throw new DOMException("The file changed", "NotReadableError")
        return await read.call(this)
      } finally {
        probe.read++
      }
    }
    const text = Blob.prototype.text
    Blob.prototype.text = async function () {
      probe.texts++
      try {
        if (probe.textDelay) await wait(probe.textDelay)
        return await text.call(this)
      } finally {
        probe.text++
      }
    }
  })
  await page.goto("./")
})

const probe = (page: Page) => page.evaluate(() => (window as unknown as { probe: Probe }).probe)
const setProbe = (page: Page, set: Partial<Probe>) =>
  page.evaluate((s) => Object.assign((window as unknown as { probe: Probe }).probe, s), set)
/** Until every read of a picked file has finished, and the page has had a moment after. */
async function readsDone(page: Page, key: "read" | "text" = "read") {
  const started = key === "read" ? "reads" : "texts"
  await expect
    .poll(async () => {
      const p = await probe(page)
      return p[started] > 0 && p[key] === p[started]
    })
    .toBe(true)
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200)))
}

/** Text on the page itself, not its copy in the live region read to screen readers. */
const shown = (page: Page, text: string) => page.locator("#app").getByText(text)
const pickCar = (page: Page, name: string) =>
  page.locator("input[type=file]").nth(0).setInputFiles(at.car(name))
const pickTrack = (page: Page, name: string) =>
  page.locator("input[type=file]").nth(1).setInputFiles(at.track(name))
const find = (page: Page) => page.getByRole("button", { name: /Find the setup|Search again/ })
const length = (page: Page) => page.locator('[data-id="length"]')
async function race(page: Page, unit: "laps" | "minutes", n: number) {
  await length(page).selectOption(unit)
  await page.getByLabel(`Race ${unit}`).fill(String(n))
  await page.getByLabel(`Race ${unit}`).blur()
}

/** Picks the car and the ring, and searches for a five-lap race. */
async function search(page: Page, car = "touring", base?: string) {
  await pickCar(page, car)
  await pickTrack(page, "ring")
  await race(page, "laps", 5)
  if (base) await yours(page, base)
  await find(page).click()
}

/** Picks the driver's setup, to compare with and save over, and waits while it's read. */
async function yours(page: Page, base: string) {
  await page.getByLabel("One of your setups for this car").setInputFiles(at.setup(base))
  await expect(page.locator("label", { hasText: "Your setup" }).locator(".chosen")).toHaveText(base)
}

async function download(page: Page, name?: string) {
  if (name) await page.locator('[data-id="name"]').fill(name)
  const [saved] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download setup" }).click(),
  ])
  return { name: saved.suggestedFilename(), text: readFileSync((await saved.path())!, "latin1") }
}

test("finds what the engine finds in Node, and saves it over the driver's own, from a data folder or an archive", async ({
  page,
}) => {
  for (const [car, base] of [
    ["touring", "base.ini"],
    ["packed", "base-packed.ini"],
  ] as const) {
    const want = expected(car, "ring", { raceLaps: 5, base: baseValues(car) })
    await search(page, car, base)
    await expect(page.locator(".lap")).toHaveText(lap(want.plan.lapTime))
    await expect(shown(page, `faster than your setup ${base.replace(".ini", "")}`)).toBeVisible()
    expect((await download(page)).text).toBe(want.saved)
    await expect(shown(page, `setups\\${car}\\ring\\`)).toBeVisible()
  }
})

test("passes a race in minutes and the server's fuel rate to the engine", async ({ page }) => {
  const want = expected("touring", "ring", {
    raceMinutes: 12,
    fuelRate: 150,
    base: baseValues("touring"),
  })
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await race(page, "minutes", 12)
  await page.locator('[data-id="rate"]').fill("150")
  await page.locator('[data-id="rate"]').blur()
  await yours(page, "base.ini")
  await find(page).click()
  await expect(page.locator(".lap")).toHaveText(lap(want.plan.lapTime))
  expect((await download(page)).text).toBe(want.saved)
})

test("keeps the rear grippier by the margin typed, and says so", async ({ page }) => {
  const base = baseValues("touring")
  const want = expected("touring", "ring", { understeer: 0.3, base })
  expect(want.plan.lapTime).not.toBe(expected("touring", "ring", { base }).plan.lapTime)
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await page.locator('[data-id="understeer"]').fill("30")
  await page.locator('[data-id="understeer"]').blur()
  await yours(page, "base.ini")
  await find(page).click()
  await expect(page.locator(".lap")).toHaveText(lap(want.plan.lapTime))
  await expect(shown(page, "the rear kept 30% more cornering grip than it uses")).toBeAttached()
  expect((await download(page)).text).toBe(want.saved)
})

test("searches the layout chosen, and files the setup under the track's own folder", async ({
  page,
}) => {
  await pickCar(page, "touring")
  await pickTrack(page, "tri")
  await page.locator('[data-id="layout"]').selectOption({ label: "short" })
  await yours(page, "base.ini")
  await find(page).click()
  const base = baseValues("touring")
  const short = expected("touring", "tri/short", { base }, shortLine).plan.lapTime
  expect(short).not.toBe(expected("touring", "tri/oval", { base }).plan.lapTime)
  await expect(page.locator(".lap")).toHaveText(lap(short))
  await download(page)
  await expect(shown(page, "setups\\touring\\tri\\ and")).toBeVisible()
})

test("names the download as typed, once, and asks for a base before saving", async ({ page }) => {
  await search(page)
  await page.getByRole("button", { name: "Download setup" }).click()
  await expect(shown(page, "Choose your setup above first.")).toBeVisible()
  await yours(page, "base.ini")
  await find(page).click()
  expect((await download(page, "Fast.ini")).name).toBe("Fast.ini")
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
  await search(page, "touring", "base.ini")
  await expect(page.locator(".lap")).toBeVisible()
  await download(page)
  expect(seen.length).toBeGreaterThan(0)
  const own = new URL(baseURL!).origin
  expect(seen.filter((u) => !/^(blob|data):/.test(u) && new URL(u).origin !== own)).toEqual([])
})

test("runs its worker under the page's CSP, which lets a worker reach no other origin", async ({
  page,
}) => {
  await search(page)
  await expect(page.locator(".lap")).toBeVisible()
  // The engine's worker runs from a blob: URL, which inherits the page's CSP;
  // a worker from its own file would take its file's, and Pages sends none.
  expect((await probe(page)).urls.every((u) => u.startsWith("blob:"))).toBe(true)
  const blocked = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        const code = `self.addEventListener("securitypolicyviolation", () => postMessage(true));
          fetch("http://127.0.0.1:9/").catch(() => setTimeout(() => postMessage(false), 500))`
        const worker = new Worker(
          URL.createObjectURL(new Blob([code], { type: "text/javascript" })),
        )
        worker.onmessage = (e) => resolve(e.data as boolean)
      }),
  )
  expect(blocked).toBe(true)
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
  await setProbe(page, { readDelay: 1000 })
  await find(page).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await readsDone(page)
  expect((await probe(page)).workers).toBe(0)
})

test("starts no worker for a car no longer picked when it changes while its files are read", async ({
  page,
}) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { readDelay: 1000 })
  await find(page).click()
  await pickCar(page, "packed")
  await readsDone(page)
  expect((await probe(page)).workers).toBe(0)
  await expect(page.locator(".lap")).toHaveCount(0)
  await expect(find(page)).toBeEnabled()
})

test("posts one job when a search is cancelled and started again while its files are read", async ({
  page,
}) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { readDelay: 1000 })
  await find(page).click()
  await page.getByRole("button", { name: "Cancel" }).click()
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  expect((await probe(page)).posts).toBe(1)
})

test("ends a running search's worker when it's cancelled", async ({ page }) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { hold: true })
  await find(page).click()
  await expect.poll(async () => (await probe(page)).posts).toBe(1)
  await page.getByRole("button", { name: "Cancel" }).click()
  expect((await probe(page)).terminated).toBe(1)
  await expect(page.locator(".lap")).toHaveCount(0)
})

test("says a search that couldn't start stopped, and lets it run again", async ({ page }) => {
  await setProbe(page, { workerFail: true })
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await find(page).click()
  await expect(shown(page, "The search couldn't start")).toBeVisible()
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

test("drops the base setup and the save's note when the car changes, so neither names the wrong one", async ({
  page,
}) => {
  await search(page, "touring", "base.ini")
  await download(page)
  await expect(shown(page, "setups\\touring\\ring\\")).toBeVisible()
  await pickCar(page, "packed")
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  await expect(shown(page, "setups\\touring\\")).toHaveCount(0)
  await expect(shown(page, "base.ini")).toHaveCount(0)
  await expect(shown(page, "faster than the car's own setup")).toBeVisible()
  await page.getByRole("button", { name: "Download setup" }).click()
  await expect(shown(page, "Choose your setup above first.")).toBeVisible()
})

test("downloads nothing for a result that changed while the base was read", async ({ page }) => {
  await search(page, "touring", "base.ini")
  await expect(page.locator(".lap")).toBeVisible()
  await setProbe(page, { textDelay: 3000 })
  let downloads = 0
  page.on("download", () => downloads++)
  await page.getByRole("button", { name: "Download setup" }).click()
  await race(page, "laps", 7)
  await readsDone(page, "text")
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
  await length(page).focus()
  await length(page).selectOption("minutes")
  expect(
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.id),
  ).toBe("length")
})

test("marks a worth taken against a value of the car's its setup doesn't offer", async ({
  page,
}) => {
  await search(page, "offgrid")
  await expect(page.locator("tbody tr", { hasText: "Final drive" })).toHaveText(/ \*$/)
  await expect(
    shown(page, "Against the car's own value, which its setup doesn't offer"),
  ).toBeVisible()
  await pickCar(page, "touring")
  await find(page).click()
  await expect(page.locator(".lap")).toBeVisible()
  await expect(shown(page, "Against the car's own value")).toHaveCount(0)
})

test("shows why: each setting's stake and curve, and the gap round the lap, as the engine works them out", async ({
  page,
}) => {
  const want = expected("touring", "ring", { raceLaps: 5 })
  await search(page)
  await expect(page.locator(".why")).toBeVisible()
  // The ring has settings that lap alike at every value: named, not charted.
  const charted = want.explained.curves.filter((c) => !flat(c))
  const still = want.explained.curves.filter(flat)
  expect(still.length).toBeGreaterThan(0)
  await expect(
    shown(
      page,
      `Made no difference here, whatever its value: ${still.map((c) => curveChart(c).name).join(", ")}.`,
    ),
  ).toBeVisible()
  // Worth nothing reads as none, not a row of zeros.
  await expect(
    page.locator("tbody tr", { hasText: "Brake balance" }).locator("td").last(),
  ).toHaveText("none")
  const ranked = stakes(charted)
  await expect(page.locator(".stake-name")).toHaveText(ranked.map((s) => s.name))
  await expect(page.locator(".stake-value")).toHaveText(
    ranked.map((s) => `${s.spread.toFixed(3)} s`),
  )
  await expect(page.locator(".curves figure figcaption")).toHaveCount(charted.length)
  // Ahead of the car's own by what the lap times say, at the line.
  const gained = want.plan.baselineLapTime - want.plan.lapTime
  await expect(page.locator(".chart.wide .end-label")).toHaveText(
    `${gained >= 0 ? "+" : "−"}${Math.abs(gained).toFixed(3)} s`,
  )
  // Every value in the tables, without hovering.
  await page.getByText("The charts as tables").click()
  await expect(page.locator(".chart-tables td", { hasText: "chosen" })).toHaveCount(charted.length)
  // Every point the gap chart plots, a row each under the header.
  await expect(page.locator(".chart-tables table").last().locator("tr")).toHaveCount(
    want.explained.gap.length + 1,
  )
  // The keyboard reaches what hovering shows.
  const tip = page.locator(".chart.wide .chart-tip")
  await page.locator(".chart.wide svg").focus()
  await expect(tip).toContainText("0.00 km")
  // Just above the point it reads, at the start line on the zero line, not up in the caption.
  const zero = (await page.locator(".chart.wide .zero").boundingBox())!
  const over = (await tip.boundingBox())!
  expect(Math.abs(over.y + over.height + 10 - zero.y)).toBeLessThan(2)
  await page.keyboard.press("ArrowRight")
  await expect(tip).not.toContainText("0.00 km")
  await expect(tip).toContainText("km")
  const cross = page.locator(".chart.wide .cross")
  await expect(cross).toHaveAttribute("visibility", "visible")
  await page.keyboard.press("Escape")
  await expect(tip).toBeHidden()
  await expect(cross).toHaveAttribute("visibility", "hidden")
})

test("keeps the setup and says so when working out why fails", async ({ page }) => {
  await setProbe(page, { crashAfterPlan: true })
  await search(page)
  await expect(page.locator(".lap")).toBeVisible()
  await expect(shown(page, "LapSeer couldn't work out why these. The setup stands.")).toBeVisible()
  await expect(shown(page, "Working out why these…")).toHaveCount(0)
  await expect(page.locator(".why")).toHaveCount(0)
})

test("keeps the save's note when the explanation arrives after the save", async ({ page }) => {
  await setProbe(page, { holdExplained: true })
  await search(page, "touring", "base.ini")
  await expect(page.locator(".lap")).toBeVisible()
  await download(page)
  await expect(shown(page, "Saved lapseer.ini")).toBeVisible()
  await setProbe(page, { holdExplained: false })
  await expect(page.locator(".why")).toBeVisible()
  await expect(shown(page, "Saved lapseer.ini")).toBeVisible()
})

test("keeps a click on a button the charts' arrival redraws while it's pressed", async ({
  page,
}) => {
  await setProbe(page, { holdExplained: true })
  await search(page, "touring", "base.ini")
  await expect(page.locator(".lap")).toBeVisible()
  await page.getByRole("button", { name: "Download setup" }).hover()
  await page.mouse.down()
  await setProbe(page, { holdExplained: false })
  await page.waitForFunction(() => (window as unknown as { probe: Probe }).probe.explained > 0)
  const saved = page.waitForEvent("download")
  await page.mouse.up()
  await saved
  await expect(page.locator(".why")).toBeVisible()
})

test("compares with the setup picked last, though an earlier pick is read after it", async ({
  page,
}) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await setProbe(page, { textDelay: 1500 })
  await page.getByLabel("One of your setups for this car").setInputFiles(at.setup("base.ini"))
  await setProbe(page, { textDelay: 0 })
  await page.getByLabel("One of your setups for this car").setInputFiles(at.setup("winged.ini"))
  await readsDone(page, "text")
  await expect(page.locator("label", { hasText: "Your setup" }).locator(".chosen")).toHaveText(
    "winged.ini",
  )
  await find(page).click()
  await expect(shown(page, "faster than your setup winged")).toBeVisible()
})

test("refuses a file that isn't a setup when it's picked, and forgets the note with the car", async ({
  page,
}) => {
  await pickCar(page, "touring")
  await pickTrack(page, "ring")
  await page.getByLabel("One of your setups for this car").setInputFiles(at.setup("notes.ini"))
  await expect(shown(page, "That setup can't be used: the base has no [CAR] section")).toBeVisible()
  await pickCar(page, "packed")
  await expect(shown(page, "That setup can't be used")).toHaveCount(0)
})
