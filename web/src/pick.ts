/**
 * Folders the driver picks, read the way the game would find a car and a
 * track in them. A browser hands a picked folder over as its files, each with
 * its path from the folder picked; only the files needed are ever read.
 */

/** A picked file: its path from the picked folder's parent, and its contents when read. */
export interface Picked {
  path: string
  file: Blob
}

export type CarPick = { folder: string; acd: Blob } | { folder: string; data: Map<string, Blob> }

const parts = (p: Picked) => p.path.split("/").filter(Boolean)

/**
 * A car folder: `data.acd` when there is one, as the game reads it first,
 * else every file directly in `data/`. The folder's own name is the archive's key.
 */
export function pickCar(picked: readonly Picked[]): CarPick | { error: string } {
  const folder = picked[0] ? parts(picked[0])[0] : undefined
  if (!folder) return { error: "That folder is empty. Pick a car's folder, from content\\cars." }
  const lower = (p: Picked) => parts(p).map((s) => s.toLowerCase())
  const acd = picked.find((p) => lower(p).join("/") === `${folder.toLowerCase()}/data.acd`)
  if (acd) return { folder, acd: acd.file }
  const data = new Map<string, Blob>()
  for (const p of picked) {
    const [, dir, name, ...deeper] = parts(p)
    if (dir?.toLowerCase() === "data" && name && deeper.length === 0) data.set(name, p.file)
  }
  if (data.size > 0) return { folder, data }
  return {
    error: `${folder} has no data.acd and no data folder, so it isn't a car folder. Pick one from content\\cars.`,
  }
}

export interface TrackPick {
  folder: string
  /** The layout's folder, for a track with several; none for its own. */
  layout?: string
  line: Blob
}

/**
 * A track folder's racing lines: its own `ai/fast_lane.ai`, and each layout's
 * in `<layout>/ai/`. The track's folder names its setups folder, so it has to
 * be the track's own, which keeps its UI in `ui/`: a layout's folder alone,
 * or all of `content\tracks`, is refused with which to pick instead.
 */
export function pickTrack(picked: readonly Picked[]): TrackPick[] | { error: string } {
  const folder = picked[0] ? parts(picked[0])[0] : undefined
  if (!folder)
    return { error: "That folder is empty. Pick a track's folder, from content\\tracks." }
  const lower = picked.map((p) => parts(p).map((s) => s.toLowerCase()))
  const isTrack = lower.some((p) => p[1] === "ui" && p.at(-1) === "ui_track.json")
  const lines: TrackPick[] = []
  for (const [i, p] of picked.entries()) {
    const path = parts(p)
    const at = lower[i]!
    if (at.at(-2) !== "ai" || at.at(-1) !== "fast_lane.ai") continue
    if (path.length === 3) lines.push({ folder, line: p.file })
    else if (path.length === 4) lines.push({ folder, layout: path[1]!, line: p.file })
  }
  if (!isTrack)
    return {
      error:
        lines.length === 1 && lines[0]!.layout === undefined
          ? `${folder} looks like one layout's folder. Pick the track's own folder, the one above it, so the setup goes where the game looks for it.`
          : `${folder} isn't a track's folder. Pick one track's folder from inside content\\tracks.`,
    }
  if (lines.length === 0)
    return {
      error: `${folder} has no ai\\fast_lane.ai, so it has no racing line to simulate on. Pick a track's folder, from content\\tracks.`,
    }
  // The track's own line first, then its layouts by name.
  return lines.sort((a, b) => (a.layout ?? "").localeCompare(b.layout ?? ""))
}
