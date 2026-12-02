import { acdKey } from "ac-cardata"

/** An archive as the game's tools write one, each byte shifted up by `folder`'s key. */
export function pack(folder: string, files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const key = acdKey(folder)
  const parts: number[] = []
  const i32 = (n: number) => parts.push(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255)
  for (const [name, body] of files) {
    i32(name.length)
    for (const c of name) parts.push(c.charCodeAt(0) & 255)
    i32(body.length)
    for (const [i, b] of body.entries()) i32((b + key.charCodeAt(i % key.length)) & 255)
  }
  return Uint8Array.from(parts)
}
