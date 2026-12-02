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
  /** The layout's folder, for a track with several; none for a track with one. */
  layout?: string
  line: Blob
}

/**
 * Every racing line in a picked track or layout folder: `ai/fast_lane.ai` in
 * the folder itself, or in each of its layouts' folders.
 */
export function pickTrack(picked: readonly Picked[]): TrackPick[] | { error: string } {
  const lines: TrackPick[] = []
  for (const p of picked) {
    const path = parts(p)
    const tail = path.slice(-2).map((s) => s.toLowerCase())
    if (tail[0] !== "ai" || tail[1] !== "fast_lane.ai") continue
    if (path.length === 3) lines.push({ folder: path[0]!, line: p.file })
    else if (path.length === 4) lines.push({ folder: path[0]!, layout: path[1]!, line: p.file })
  }
  if (lines.length > 0) return lines.sort((a, b) => (a.layout ?? "").localeCompare(b.layout ?? ""))
  const folder = picked[0] ? parts(picked[0])[0] : undefined
  return {
    error: `${folder ?? "That folder"} has no ai\\fast_lane.ai, so it has no racing line to simulate on. Pick a track's folder, from content\\tracks.`,
  }
}
