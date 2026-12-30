// The built page in fewer bytes: beside every text file lie smaller copies, and
// the server hands out the one the browser can read. Made by the build and not
// by the server, where the best compression would hold up the tick.
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

/** Pictures, sound and woff2 are compressed already. */
const TEXT =
  /\.(?:js|mjs|css|html|svg|json|map|txt|xml|wasm|webmanifest|glsl|gltf|obj|ttf|otf|ico)$/i
/** Below this it saves no packet. */
const LEAST = 1_024
/** Copies by the name of the encoding, the smallest first. */
export const ENCODINGS = [
  ['br', '.br'],
  ['gzip', '.gz'],
] as const

const brotli = promisify(brotliCompress)
const zip = promisify(gzip)

/** Writes the copies; returns the bytes of the files and of the smallest. */
export async function compressFiles(
  directory: string,
): Promise<{ before: number; after: number }> {
  const names = await readdir(directory, { recursive: true })
  const sizes = await Promise.all(
    names
      .filter((name) => TEXT.test(name))
      .map(async (name) => {
        const path = join(directory, name)
        const file = Bun.file(path)
        if (file.size < LEAST) return { before: file.size, after: file.size }
        const bytes = Buffer.from(await file.arrayBuffer())
        const copies = await Promise.all([
          brotli(bytes, {
            params: { [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
          }),
          zip(bytes, { level: 9 }),
        ])
        let after = bytes.length
        for (const [i, copy] of copies.entries()) {
          if (copy.length >= bytes.length) continue
          await Bun.write(path + ENCODINGS[i]![1], copy)
          after = Math.min(after, copy.length)
        }
        return { before: bytes.length, after }
      }),
  )
  return sizes.reduce(
    (sum, one) => ({
      before: sum.before + one.before,
      after: sum.after + one.after,
    }),
    { before: 0, after: 0 },
  )
}

/** Whether `Accept-Encoding` allows this one; `q=0` forbids it. */
export function accepts(header: string | null, encoding: string): boolean {
  for (const part of (header ?? '').toLowerCase().split(',')) {
    const [name, ...rest] = part.split(';').map((word) => word.trim())
    if (name === encoding)
      return !rest.some((word) => /^q=0(?:\.0*)?$/.test(word))
  }
  return false
}
