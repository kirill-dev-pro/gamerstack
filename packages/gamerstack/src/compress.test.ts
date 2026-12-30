import { afterEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as v from 'valibot'

import { accepts, compressFiles } from './compress.ts'
import { gamerstack, room } from './game.ts'
import { serveGame } from './server.ts'

const table = room({
  maxPlayers: 1,
  input: v.object({}),
  state: () => ({}),
})
const after: (() => unknown)[] = []
afterEach(async () => {
  for (const undo of after.splice(0)) await undo()
})

test('reads what a browser accepts', () => {
  expect(accepts('gzip, deflate, br, zstd', 'br')).toBe(true)
  expect(accepts('gzip;q=1.0, BR;q=0.8', 'br')).toBe(true)
  expect(accepts('gzip, br;q=0', 'br')).toBe(false)
  expect(accepts('gzip', 'br')).toBe(false)
  expect(accepts(null, 'gzip')).toBe(false)
})

test('a built page is served in the smallest form the browser reads', async () => {
  const clientDir = await mkdtemp(join(tmpdir(), 'gamerstack-'))
  after.push(() => rm(clientDir, { recursive: true }))
  await mkdir(join(clientDir, 'assets'))
  const code = 'export const word = "again and again"\n'.repeat(400)
  const page = `<title>Game</title>${'<p>again</p>'.repeat(200)}`
  await writeFile(join(clientDir, 'index.html'), page)
  await writeFile(join(clientDir, 'assets/a.js'), code)
  await writeFile(join(clientDir, 'assets/small.js'), 'x')
  await writeFile(join(clientDir, 'assets/a.png'), code)

  const sizes = await compressFiles(clientDir)
  expect(sizes.after).toBeLessThan(sizes.before / 5)
  const server = await serveGame(gamerstack({ rooms: { table } }), {
    port: 0,
    clientDir,
  })
  after.push(() => server.stop())
  const get = (path: string, accept: string) =>
    fetch(new URL(path, server.url), {
      headers: { 'accept-encoding': accept },
    })

  for (const [accept, encoding] of [
    ['gzip, deflate, br', 'br'],
    ['gzip', 'gzip'],
    ['identity', null],
  ] as const) {
    const script = await get('/assets/a.js', accept)
    expect(script.headers.get('content-encoding')).toBe(encoding)
    expect(script.headers.get('content-type')).toContain('text/javascript')
    expect(script.headers.get('cache-control')).toContain('immutable')
    expect(script.headers.get('vary')).toBe('accept-encoding')
    expect(await script.text()).toBe(code)
    const start = await get('/rooms/ABCDE', accept)
    expect(start.headers.get('content-encoding')).toBe(encoding)
    expect(start.headers.get('content-type')).toContain('text/html')
    expect(await start.text()).toBe(page)
  }
  // Too small to matter, or compressed already.
  for (const path of ['/assets/small.js', '/assets/a.png'])
    expect((await get(path, 'br')).headers.get('content-encoding')).toBeNull()
})
