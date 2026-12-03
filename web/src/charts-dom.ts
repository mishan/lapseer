/**
 * The result's charts, drawn as inline SVG: a curve per setting, the settings
 * ranked by what's at stake, and the gap to the setup compared with round the lap.
 * Every value a chart shows is also in its table, and reachable by keyboard.
 */

import type { Curve, GapPoint } from "../../src/explain.js"
import { type CurveChart, curveChart, flat, gapChart, stakes, tick, ticks } from "./charts.js"

const SVG = "http://www.w3.org/2000/svg"

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
) {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}

function html<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text) el.textContent = text
  return el
}

const seconds = (s: number) => `${s >= 0 ? "+" : "−"}${Math.abs(s).toFixed(3)} s`

/**
 * One tooltip for a chart, and the keyboard reaching every point it can show:
 * arrow keys step through them, as hovering does.
 */
function readout(
  figure: HTMLElement,
  plot: SVGSVGElement,
  count: number,
  show: (i: number) => { x: number; y: number; text: string[] },
  hidden = () => {},
) {
  const tip = html("div", "chart-tip")
  tip.setAttribute("role", "status")
  tip.hidden = true
  figure.append(tip)
  let at = -1
  const place = (i: number) => {
    at = Math.max(0, Math.min(count - 1, i))
    const { x, y, text } = show(at)
    tip.replaceChildren(...text.map((t, k) => html(k === 0 ? "strong" : "span", "", t)))
    const box = plot.getBoundingClientRect()
    const frame = figure.getBoundingClientRect()
    const scale = box.width / plot.viewBox.baseVal.width
    tip.style.left = `${box.left - frame.left + x * scale}px`
    tip.style.top = `${box.top - frame.top + y * scale}px`
    tip.hidden = false
  }
  const hide = () => {
    tip.hidden = true
    hidden()
  }
  plot.tabIndex = 0
  plot.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault()
      place(at < 0 ? 0 : at + (e.key === "ArrowRight" ? 1 : -1))
    }
    if (e.key === "Escape") hide()
  })
  plot.addEventListener("focus", () => place(at < 0 ? 0 : at))
  plot.addEventListener("blur", hide)
  plot.addEventListener("pointerleave", hide)
  return { place, hide }
}

/** One setting's lap time against each value it offers, as seconds slower than the one chosen. */
function curveFigure(curve: Curve, tie: number) {
  const c: CurveChart = curveChart(curve)
  const [W, H, L, R, T, B] = [320, 150, 44, 12, 14, 28]
  const timed = c.points.flatMap((p) => (p.slower === undefined ? [] : [p.slower]))
  const fastest = Math.min(0, ...timed)
  const low = Math.min(fastest, 0)
  const high = Math.max(...timed, low + tie * 3)
  const ys = ticks(low, high, 3)
  const top = Math.max(high, ys.at(-1) ?? high)
  const bottom = Math.min(low, ys[0] ?? low)
  const x = (i: number) =>
    L + (c.points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (c.points.length - 1))
  const y = (v: number) => T + ((top - v) * (H - T - B)) / (top - bottom || 1)

  const figure = html("figure", "chart")
  const caption = html("figcaption", "", c.name)
  const plot = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" })
  plot.setAttribute(
    "aria-label",
    `${c.name}: lap time against each value, as seconds slower than the one chosen`,
  )
  for (const v of ys) {
    plot.append(svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: "grid" }))
    const label = svg("text", { x: L - 6, y: y(v) + 4, class: "tick", "text-anchor": "end" })
    label.textContent = tick(v)
    plot.append(label)
  }
  // The tie: within it of the fastest, the search keeps the value nearest the car's own.
  plot.append(
    svg("rect", {
      x: L,
      width: W - L - R,
      y: y(fastest + tie),
      height: Math.max(1, y(fastest) - y(fastest + tie)),
      class: "band",
    }),
  )
  let path = ""
  for (const [i, p] of c.points.entries())
    if (p.slower !== undefined)
      path += `${path && c.points[i - 1]?.slower !== undefined ? "L" : "M"}${x(i)},${y(p.slower)}`
  plot.append(svg("path", { d: path, class: "series" }))
  for (const [i, p] of c.points.entries())
    if (p.slower !== undefined && i !== c.chosen)
      plot.append(svg("circle", { cx: x(i), cy: y(p.slower), r: 3, class: "dot" }))
  const chosen = c.points[c.chosen]
  if (chosen?.slower !== undefined)
    plot.append(svg("circle", { cx: x(c.chosen), cy: y(chosen.slower), r: 5, class: "chosen" }))
  // The chosen value, and the first and last where they don't crowd it: enough to read the axis by.
  const ends = [0, c.points.length - 1].filter(
    (i) => i !== c.chosen && Math.abs(x(i) - x(c.chosen)) > 44,
  )
  for (const i of [c.chosen, ...ends]) {
    const anchor = i === 0 ? "start" : i === c.points.length - 1 ? "end" : "middle"
    const label = svg("text", { x: x(i), y: H - 8, class: "tick", "text-anchor": anchor })
    label.textContent = c.points[i]!.label.replace(/ \(.*\)$/, "")
    plot.append(label)
  }
  const { place } = readout(figure, plot, c.points.length, (i) => {
    const p = c.points[i]!
    return {
      x: x(i),
      y: p.slower === undefined ? y(top) : y(p.slower),
      text: [
        p.slower === undefined ? "can't run" : i === c.chosen ? "chosen" : seconds(p.slower),
        p.label,
      ],
    }
  })
  for (const [i] of c.points.entries()) {
    const hit = svg("rect", {
      x: x(i) - (W - L - R) / (2 * Math.max(1, c.points.length - 1)),
      y: T,
      width: (W - L - R) / Math.max(1, c.points.length - 1),
      height: H - T - B,
      class: "hit",
    })
    hit.addEventListener("pointerenter", () => place(i))
    plot.append(hit)
  }
  figure.append(caption, plot)
  return figure
}

/** The settings ranked by the time between their fastest value and their slowest. */
function stakeFigure(curves: readonly Curve[]) {
  const list = stakes(curves)
  const most = Math.max(...list.map((s) => s.spread), 1e-9)
  const figure = html("figure", "chart")
  figure.append(html("figcaption", "", "What each setting is worth getting right"))
  const bars = html("div", "stakes")
  for (const s of list) {
    const row = html("div", "stake")
    const bar = html("span", "stake-bar")
    bar.style.width = `${(s.spread / most) * 100}%`
    const track = html("span", "stake-track")
    track.append(bar)
    row.append(
      html("span", "stake-name", s.name),
      track,
      html("span", "stake-value", `${s.spread.toFixed(3)} s`),
    )
    bars.append(row)
  }
  figure.append(
    bars,
    html(
      "p",
      "hint",
      "The time between each setting's fastest value and its slowest, the others as chosen.",
    ),
  )
  return figure
}

/** The time the found setup gains on the car's own, round the lap: ahead reads up. */
function gapFigure(gap: readonly GapPoint[], against: string) {
  const points = gapChart(gap).map((p) => ({ km: p.km, gained: -p.seconds }))
  const [W, H, L, R, T, B] = [640, 180, 48, 64, 14, 28]
  const km = points.at(-1)?.km ?? 1
  const values = points.map((p) => p.gained)
  const ys = ticks(Math.min(0, ...values), Math.max(0, ...values), 4)
  const top = Math.max(0, ...values, ys.at(-1) ?? 0)
  const bottom = Math.min(0, ...values, ys[0] ?? 0)
  const x = (k: number) => L + (k / (km || 1)) * (W - L - R)
  const y = (v: number) => T + ((top - v) * (H - T - B)) / (top - bottom || 1)
  const figure = html("figure", "chart wide")
  figure.append(html("figcaption", "", `Ahead of ${against}, round the lap`))
  const plot = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img" })
  plot.setAttribute("aria-label", `Seconds ahead of ${against}, against distance round the lap`)
  for (const v of ys) {
    plot.append(
      svg("line", { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? "zero" : "grid" }),
    )
    const label = svg("text", { x: L - 6, y: y(v) + 4, class: "tick", "text-anchor": "end" })
    label.textContent = tick(v)
    plot.append(label)
  }
  for (const k of ticks(0, km, 5)) {
    const label = svg("text", { x: x(k), y: H - 8, class: "tick", "text-anchor": "middle" })
    label.textContent = `${k} km`
    plot.append(label)
  }
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.km)},${y(p.gained)}`).join("")
  plot.append(svg("path", { d: `${line}L${x(km)},${y(0)}L${x(0)},${y(0)}Z`, class: "wash" }))
  plot.append(svg("path", { d: line, class: "series" }))
  const end = points.at(-1)
  if (end) {
    plot.append(svg("circle", { cx: x(end.km), cy: y(end.gained), r: 4, class: "dot" }))
    const label = svg("text", { x: x(end.km) + 8, y: y(end.gained) + 4, class: "end-label" })
    label.textContent = seconds(end.gained)
    plot.append(label)
  }
  const cross = svg("line", { y1: T, y2: H - B, class: "cross", visibility: "hidden" })
  plot.append(cross)
  const { place } = readout(
    figure,
    plot,
    points.length,
    (i) => {
      const p = points[i]!
      cross.setAttribute("x1", String(x(p.km)))
      cross.setAttribute("x2", String(x(p.km)))
      cross.setAttribute("visibility", "visible")
      return {
        x: x(p.km),
        y: y(p.gained),
        text: [
          `${seconds(p.gained)} ${p.gained >= 0 ? "ahead" : "behind"}`,
          `${p.km.toFixed(2)} km`,
        ],
      }
    },
    () => cross.setAttribute("visibility", "hidden"),
  )
  plot.addEventListener("pointermove", (e) => {
    const box = plot.getBoundingClientRect()
    const k = ((((e.clientX - box.left) / box.width) * W - L) / (W - L - R)) * km
    let best = 0
    for (const [i, p] of points.entries())
      if (Math.abs(p.km - k) < Math.abs(points[best]!.km - k)) best = i
    place(best)
  })
  figure.append(plot)
  return figure
}

/** The tables behind the charts, for every value without hovering. */
function tables(curves: readonly Curve[], gap: readonly GapPoint[], against: string) {
  const details = html("details", "chart-tables")
  details.append(html("summary", "", "The charts as tables"))
  for (const curve of curves) {
    const c = curveChart(curve)
    const table = html("table")
    table.append(html("caption", "", c.name))
    const head = html("tr")
    head.append(html("th", "", "Value"), html("th", "num", "Slower than chosen"))
    table.append(head)
    for (const [i, p] of c.points.entries()) {
      const row = html("tr")
      row.append(
        html("td", "", p.label),
        html(
          "td",
          "num",
          p.slower === undefined ? "can't run" : i === c.chosen ? "chosen" : seconds(p.slower),
        ),
      )
      table.append(row)
    }
    details.append(table)
  }
  const table = html("table")
  table.append(html("caption", "", `Ahead of ${against}`))
  const head = html("tr")
  head.append(html("th", "", "Distance"), html("th", "num", "Ahead"))
  table.append(head)
  for (const g of gap) {
    const row = html("tr")
    row.append(
      html("td", "", `${(g.s / 1000).toFixed(2)} km`),
      html("td", "num", seconds(-g.seconds)),
    )
    table.append(row)
  }
  details.append(table)
  return details
}

/** Why the setup is what it is: the three charts, and their tables. */
/** `against`: what the gap is measured from, "the car's own setup" or the driver's. */
export function whyCharts(
  all: readonly Curve[],
  gap: readonly GapPoint[],
  tie: number,
  against: string,
) {
  const curves = all.filter((c) => !flat(c))
  const still = all.filter(flat).map((c) => curveChart(c).name)
  const section = html("section", "why")
  section.append(html("h2", "", "Why these"))
  if (curves.length > 0) section.append(stakeFigure(curves))
  if (still.length > 0)
    section.append(
      html("p", "hint", `Made no difference here, whatever its value: ${still.join(", ")}.`),
    )
  section.append(gapFigure(gap, against))
  const grid = html("div", "curves")
  for (const curve of curves) grid.append(curveFigure(curve, tie))
  if (curves.length > 0)
    section.append(
      html(
        "p",
        "hint",
        "Each setting's lap time at every value it offers, the others as chosen. Within the shaded band of the fastest, a tie, LapSeer keeps the value nearest the car's own.",
      ),
      grid,
    )
  section.append(tables(curves, gap, against))
  return section
}
